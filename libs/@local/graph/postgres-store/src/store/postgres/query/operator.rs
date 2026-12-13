//! Offline lookup table for Postgres binary operator resolution.
//!
//! Postgres selects an operator's backing function from both operand types and implicitly coerces
//! operands or assigns types to untyped literals and parameters. This module embeds the precomputed
//! resolution table (`operator.bin`) for every accepted combination of [`OperatorName`] and typed
//! or untyped [`CatalogType`] operands. [`Operator::resolve`] looks up a pair in that table.
//!
//! The `operator` integration test checks `operator.bin` against a live Postgres database and
//! regenerates it when run with `BLESS=1`.
//!
//! # File layout
//!
//! `operator.bin` begins with header lists of length-prefixed UTF-8 strings (`u8` entry count, each
//! entry a `u8` byte length followed by its UTF-8 bytes), followed by packed 8-byte rows:
//!
//! | Header list | Entries                                                  |
//! | ----------- | -------------------------------------------------------- |
//! | operators   | [`OperatorName::as_str`] for each variant                |
//! | types       | [`ScalarType::name`] for each variant                    |
//! | functions   | sorted `pg_proc.proname` strings referenced by rows      |
//!
//! Rows follow in lexicographic `(name, left, right)` order for binary search:
//!
//! | Byte | [`Operator`] field | Encoding                                            |
//! | ---- | ------------------ | --------------------------------------------------- |
//! | 0    | `name`             | index into the `operators` list                     |
//! | 1    | `left`             | `0` for `None`, or `1 + type_code` for `Some(type)` |
//! | 2    | `right`            | `0` for `None`, or `1 + type_code` for `Some(type)` |
//! | 3    | `function`         | index into the `functions` list                     |
//! | 4    | `result`           | `type_code` (`2 * scalar_index + is_array`)         |
//! | 5    | `left_argument`    | `type_code`                                         |
//! | 6    | `right_argument`   | `type_code`                                         |
//! | 7    | `volatility`       | `0` immutable, `1` stable, `2` volatile             |
//!
//! Compile-time evaluation checks the `operators` and `types` headers against [`OperatorName`] and
//! [`ScalarType`] in variant order and fails the build if either enum drifts from `operator.bin`.
//! An empty `operator.bin` decodes as an empty table: after changing either enum, truncate
//! `operator.bin` to let the crate compile, then regenerate it by running the `operator` test with
//! `BLESS=1`.

use core::{
    array,
    fmt::{self, Formatter},
    mem,
};

use crate::store::postgres::query::{ExpressionVolatility, Transpile};

/// Binary SQL operator tracked in the resolution table.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
#[expect(
    clippy::doc_paragraphs_missing_punctuation,
    reason = "The documentation is only the transpiled symbols"
)]
#[repr(u8)]
pub enum OperatorName {
    /// `<lhs> = <rhs>`
    Equal,
    /// `<lhs> <> <rhs>`
    NotEqual,
    /// `<lhs> > <rhs>`
    Greater,
    /// `<lhs> >= <rhs>`
    GreaterOrEqual,
    /// `<lhs> < <rhs>`
    Less,
    /// `<lhs> <= <rhs>`
    LessOrEqual,
    /// `<lhs> ~ <rhs>`
    RegexMatch,
    /// `<lhs> + <rhs>`
    Add,
    /// `<lhs> - <rhs>`
    Subtract,
    /// `<lhs> * <rhs>`
    Multiply,
    /// `<lhs> / <rhs>`
    Divide,
    /// `<lhs> % <rhs>`
    Modulo,
    /// `<lhs> & <rhs>`
    BitwiseAnd,
    /// `<lhs> | <rhs>`
    BitwiseOr,
    /// `<lhs> -> <rhs>`
    JsonAccess,
    /// `<lhs> ->> <rhs>`
    JsonAccessAsText,
    /// `<lhs> @> <rhs>`
    Contains,
    /// `<lhs> && <rhs>`
    Overlap,
    /// `<lhs> <~> <rhs>`
    HammingDistance,
    /// `<lhs> || <rhs>`
    Concatenate,
}

impl OperatorName {
    /// All variants in declaration order, matching the `operators` header in `operator.bin`.
    #[expect(
        unsafe_code,
        clippy::cast_possible_truncation,
        reason = "an enum has no safe conversion from its discriminant, and a `repr(u8)` enum has \
                  at most 256 variants"
    )]
    // SAFETY: `Self` is a fieldless `repr(u8)` enum with no explicit discriminants, giving it the
    // layout of `u8` and contiguous discriminants `0..variant_count`. `index` ranges over those
    // same values. Therefore every transmuted byte is a valid `Self` discriminant.
    pub const ALL: [Self; mem::variant_count::<Self>()] =
        array::from_fn(const |index| unsafe { mem::transmute::<u8, Self>(index as u8) });
    const NAMES: [&str; mem::variant_count::<Self>()] =
        array::from_fn(const |index| Self::ALL[index].as_str());

    /// SQL operator symbol.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Equal => "=",
            Self::NotEqual => "<>",
            Self::Greater => ">",
            Self::GreaterOrEqual => ">=",
            Self::Less => "<",
            Self::LessOrEqual => "<=",
            Self::RegexMatch => "~",
            Self::Add => "+",
            Self::Subtract => "-",
            Self::Multiply => "*",
            Self::Divide => "/",
            Self::Modulo => "%",
            Self::BitwiseAnd => "&",
            Self::BitwiseOr => "|",
            Self::JsonAccess => "->",
            Self::JsonAccessAsText => "->>",
            Self::Contains => "@>",
            Self::Overlap => "&&",
            Self::HammingDistance => "<~>",
            Self::Concatenate => "||",
        }
    }
}

/// Non-array Postgres type identified by its `pg_type.typname`.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
#[repr(u8)]
pub enum ScalarType {
    Bool,
    Int4,
    Int8,
    Float8,
    Numeric,
    Text,
    Uuid,
    TimestampTz,
    TstzRange,
    JsonB,
    JsonPath,
    Vector,
    Bit,
    EntityEdgeKind,
    EdgeDirection,
    PrincipalType,
    PolicyEffect,
    Continuation,
    // absent from `PostgresType`, included because operators on the types above can coerce
    // operands to them or return them (such as `timestamptz - timestamptz -> interval`).
    VarBit,
    Interval,
    Record,
    // absent from `PostgresType`, included because `->` returns `json` rather than `jsonb` for
    // it.
    Json,
}

impl ScalarType {
    /// All variants in declaration order, matching the `types` header in `operator.bin`.
    #[expect(
        unsafe_code,
        clippy::cast_possible_truncation,
        reason = "an enum has no safe conversion from its discriminant, and a `repr(u8)` enum has \
                  at most 256 variants"
    )]
    // SAFETY: `Self` is a fieldless `repr(u8)` enum with no explicit discriminants, giving it the
    // layout of `u8` and contiguous discriminants `0..variant_count`. `index` ranges over those
    // same values. Therefore every transmuted byte is a valid `Self` discriminant.
    pub const ALL: [Self; mem::variant_count::<Self>()] =
        array::from_fn(const |index| unsafe { mem::transmute::<u8, Self>(index as u8) });
    const NAMES: [&str; mem::variant_count::<Self>()] =
        array::from_fn(const |index| Self::ALL[index].name());

    /// This type's `pg_type.typname`.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Bool => "bool",
            Self::Int4 => "int4",
            Self::Int8 => "int8",
            Self::Float8 => "float8",
            Self::Numeric => "numeric",
            Self::Text => "text",
            Self::Uuid => "uuid",
            Self::TimestampTz => "timestamptz",
            Self::TstzRange => "tstzrange",
            Self::JsonB => "jsonb",
            Self::JsonPath => "jsonpath",
            Self::Vector => "vector",
            Self::Bit => "bit",
            Self::EntityEdgeKind => "entity_edge_kind",
            Self::EdgeDirection => "edge_direction",
            Self::PrincipalType => "principal_type",
            Self::PolicyEffect => "policy_effect",
            Self::Continuation => "continuation",
            Self::VarBit => "varbit",
            Self::Interval => "interval",
            Self::Record => "record",
            Self::Json => "json",
        }
    }
}

/// Operand or result type at `pg_type` granularity.
///
/// Postgres resolves operators from each operand's `pg_type` entry alone. Type modifiers such as
/// the dimension in `vector(3)` are erased, and all array dimensions of an element type share one
/// array entry (`int4[]` and `int4[][]` both have `array: true`).
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct CatalogType {
    /// Base element type.
    pub scalar: ScalarType,
    /// Whether this is the array entry (`scalar[]`) rather than [`Self::scalar`] itself.
    pub array: bool,
}

impl CatalogType {
    const fn code(self) -> u8 {
        2 * self.scalar as u8 + self.array as u8
    }

    const fn from_code(code: u8) -> Self {
        Self {
            scalar: ScalarType::ALL[(code >> 1) as usize],
            array: code & 1 == 1,
        }
    }

    const fn operand_from_code(code: u8) -> Option<Self> {
        match code {
            0 => None,
            code => Some(Self::from_code(code - 1)),
        }
    }
}

impl Transpile for CatalogType {
    fn transpile(&self, fmt: &mut Formatter) -> fmt::Result {
        fmt.write_str(self.scalar.name())?;

        if self.array {
            fmt.write_str("[]")?;
        }

        Ok(())
    }
}

/// Resolved Postgres signature for a binary operator on one pair of operands.
#[derive(Debug, PartialEq, Eq)]
pub struct Operator {
    /// Operator symbol.
    pub name: OperatorName,
    /// Input type of the left operand, or `None` for an untyped operand.
    ///
    /// Untyped operands cover uncast `NULL`s, string literals, and parameters (`$n`).
    pub left: Option<CatalogType>,
    /// Input type of the right operand, or `None` for an untyped operand.
    pub right: Option<CatalogType>,
    /// `pg_proc.proname` of the backing function.
    pub function: &'static str,
    /// Result type of the operator expression.
    pub result: CatalogType,
    /// Type of the left operand after implicit coercion or untyped-literal inference.
    ///
    /// Differs from [`Self::left`] when Postgres inserts an implicit conversion or assigns a type
    /// to an untyped operand.
    pub left_argument: CatalogType,
    /// Type of the right operand after implicit coercion or untyped-literal inference.
    pub right_argument: CatalogType,
    /// `pg_proc.provolatile` of the backing function.
    pub volatility: ExpressionVolatility,
}

const SOURCE: &[u8] = include_bytes!("operator.bin");

/// Reads one `u8`-length-prefixed UTF-8 string from the front of `source`.
const fn split_name(source: &'static [u8]) -> (&'static str, &'static [u8]) {
    let &[length, ref rest @ ..] = source else {
        panic!("`operator.bin` ends inside a list of names")
    };
    let (name, rest) = rest.split_at(length as usize);

    match str::from_utf8(name) {
        Ok(name) => (name, rest),
        Err(_) => panic!("`operator.bin` has a name that is not UTF-8"),
    }
}

/// Consumes a `u8`-counted name list from `source`, asserting that it matches `names` in order.
const fn skip_names<const LEN: usize>(source: &'static [u8], names: &[&str; LEN]) -> &'static [u8] {
    const STALE: &str = "`operator.bin` does not match `OperatorName` or `ScalarType`: truncate \
                         it and run the `operator` test with `BLESS=1`";

    let &[count, ref rest @ ..] = source else {
        panic!("`operator.bin` ends before a list of names")
    };
    assert!(count as usize == LEN, "{}", STALE);

    let mut rest = rest;
    let mut index = 0;

    while index < LEN {
        let (name, tail) = split_name(rest);
        assert!(name == names[index], "{}", STALE);

        rest = tail;
        index += 1;
    }

    rest
}

// remaining bytes of `operator.bin` starting at the `functions` header list.
const FUNCTION_SOURCE: &[u8] = match SOURCE {
    // special-case an empty file as zero functions and zero rows so `BLESS=1` can compile and run.
    [] => &[0],
    source => skip_names(skip_names(source, &OperatorName::NAMES), &ScalarType::NAMES),
};

const ROW_LEN: usize = 8;

const fn volatility_from_code(code: u8) -> ExpressionVolatility {
    match code {
        0 => ExpressionVolatility::Immutable,
        1 => ExpressionVolatility::Stable,
        2 => ExpressionVolatility::Volatile,
        _ => panic!("`operator.bin` has a volatility that is not `0`, `1` or `2`"),
    }
}

/// Decoded `functions` header list paired with the raw 8-byte operator rows.
const FUNCTIONS: ([&str; FUNCTION_SOURCE[0] as usize], &[[u8; ROW_LEN]]) = {
    // the leading byte gave the array length in the type signature above.
    let Some((_, mut rest)) = FUNCTION_SOURCE.split_first() else {
        unreachable!()
    };

    let functions = array::from_fn(const |_| {
        let (function, tail) = split_name(rest);
        rest = tail;

        function
    });

    let (rows, []) = rest.as_chunks() else {
        panic!("`operator.bin` ends inside a row")
    };

    (functions, rows)
};

static OPERATORS: [Operator; FUNCTIONS.1.len()] = {
    let (functions, rows) = FUNCTIONS;

    array::from_fn(const |index| {
        let [
            name,
            left,
            right,
            function,
            result,
            left_argument,
            right_argument,
            volatility,
        ] = rows[index];

        Operator {
            name: OperatorName::ALL[name as usize],
            left: CatalogType::operand_from_code(left),
            right: CatalogType::operand_from_code(right),
            function: functions[function as usize],
            result: CatalogType::from_code(result),
            left_argument: CatalogType::from_code(left_argument),
            right_argument: CatalogType::from_code(right_argument),
            volatility: volatility_from_code(volatility),
        }
    })
};

/// Result type shared by every row of each [`OperatorName`], or `None` where its rows disagree.
const COMMON_RESULTS: [Option<CatalogType>; mem::variant_count::<OperatorName>()] = {
    let rows = FUNCTIONS.1;

    let mut results = [None; mem::variant_count::<OperatorName>()];
    let mut index = 0;

    while index < rows.len() {
        let [name, _, _, _, result, _, _, _] = rows[index];
        let common = &mut results[name as usize];

        // rows are sorted by name: the first row of a name follows a row of another name.
        *common = if index == 0 || rows[index - 1][0] != name {
            Some(CatalogType::from_code(result))
        } else {
            match *common {
                Some(r#type) if r#type.code() == result => Some(r#type),
                Some(_) | None => None,
            }
        };

        index += 1;
    }

    results
};

/// Computes the lexicographic sort key for `(name, left, right)` in `OPERATORS`.
const fn key(name: OperatorName, left: Option<CatalogType>, right: Option<CatalogType>) -> usize {
    const OPERANDS: usize = 1 + 2 * mem::variant_count::<ScalarType>();

    const fn operand(operand: Option<CatalogType>) -> usize {
        match operand {
            None => 0,
            Some(r#type) => 1 + r#type.code() as usize,
        }
    }

    (name as usize * OPERANDS + operand(left)) * OPERANDS + operand(right)
}

impl Operator {
    /// Looks up how Postgres resolves `<left> <name> <right>`.
    ///
    /// Pass `None` for `left` or `right` when that operand has no static type (an uncast `NULL`,
    /// string literal, or parameter). Returns `None` when Postgres rejects the combination.
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::{
    ///     CatalogType, Operator, OperatorName, ScalarType,
    /// };
    ///
    /// const fn scalar(scalar: ScalarType) -> CatalogType {
    ///     CatalogType {
    ///         scalar,
    ///         array: false,
    ///     }
    /// }
    ///
    /// let numeric = scalar(ScalarType::Numeric);
    /// let float8 = scalar(ScalarType::Float8);
    ///
    /// // `numeric = float8` converts the left operand and compares as `float8`.
    /// let equal =
    ///     Operator::resolve(OperatorName::Equal, Some(numeric), Some(float8)).expect("resolves");
    /// assert_eq!(equal.function, "float8eq");
    /// assert_eq!(equal.left_argument, float8);
    ///
    /// // in `jsonb -> $1`, Postgres types the untyped `$1` parameter as a `text` key.
    /// let jsonb = scalar(ScalarType::JsonB);
    /// let access = Operator::resolve(OperatorName::JsonAccess, Some(jsonb), None).expect("resolves");
    /// assert_eq!(access.function, "jsonb_object_field");
    /// assert_eq!(access.left_argument, jsonb);
    /// assert_eq!(access.right_argument, scalar(ScalarType::Text));
    ///
    /// let bool = scalar(ScalarType::Bool);
    /// assert_eq!(
    ///     Operator::resolve(OperatorName::Equal, Some(bool), Some(numeric)),
    ///     None
    /// );
    /// ```
    #[must_use]
    pub fn resolve(
        name: OperatorName,
        left: Option<CatalogType>,
        right: Option<CatalogType>,
    ) -> Option<&'static Self> {
        let key = key(name, left, right);

        let index = OPERATORS
            .binary_search_by_key(&key, |operator| {
                self::key(operator.name, operator.left, operator.right)
            })
            .ok()?;

        OPERATORS.get(index)
    }

    /// Single result type shared by all overloads of `name`, if every overload agrees.
    ///
    /// Returns `None` when the result type depends on the operands, as for [`OperatorName::Add`].
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::{
    ///     CatalogType, Operator, OperatorName, ScalarType,
    /// };
    ///
    /// assert_eq!(
    ///     Operator::common_result(OperatorName::Contains),
    ///     Some(CatalogType {
    ///         scalar: ScalarType::Bool,
    ///         array: false,
    ///     })
    /// );
    /// assert_eq!(Operator::common_result(OperatorName::Add), None);
    /// ```
    #[must_use]
    pub const fn common_result(name: OperatorName) -> Option<CatalogType> {
        COMMON_RESULTS[name as usize]
    }
}
