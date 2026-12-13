use core::num::NonZero;

use super::Operand;
use crate::store::postgres::query::{
    BinaryExpression, CatalogType, Collation, Constant, Expression, Operator, OperatorName,
    PostgresType, QuantifiedExpression, QuantifiedOperand, QuantifiedOperator, ScalarType,
    UnaryExpression, UnaryOperator, VariadicExpression, VariadicOperator,
};

// branch free version lowers to vectorized SIMD comparisons here
const fn is_uuid(bytes: &[u8]) -> bool {
    let bytes: &[u8; 36] = match bytes.as_array() {
        Some(bytes) => bytes,
        None => return false,
    };

    let mut ok = true;
    let mut index = 0;

    while index < 36 {
        let char = bytes[index];
        let hex = (char.wrapping_sub(b'0') < 10) | (char.wrapping_sub(b'a') < 6);

        ok &= if matches!(index, 8 | 13 | 18 | 23) {
            char == b'-'
        } else {
            hex
        };

        index += 1;
    }

    ok
}

/// Known canonical format of a `text` value.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum TextFormat {
    /// Canonical lowercase hyphenated UUID as formatted by Postgres.
    ///
    /// Contains 32 lowercase hexadecimal digits in groups of 8, 4, 4, 4, and 12 separated by
    /// hyphens. A `uuid` cast to `text` always has this format, and casting such text back to
    /// `uuid` cannot fail.
    Uuid,
}

impl TextFormat {
    /// Classifies `value` into a known [`TextFormat`], or `None` if none matches.
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::TextFormat;
    ///
    /// assert_eq!(
    ///     TextFormat::classify("550e8400-e29b-41d4-a716-446655440000"),
    ///     Some(TextFormat::Uuid)
    /// );
    /// assert_eq!(
    ///     TextFormat::classify("550E8400-E29B-41D4-A716-446655440000"),
    ///     None
    /// );
    /// assert_eq!(
    ///     TextFormat::classify("550e8400e29b41d4a716446655440000"),
    ///     None
    /// );
    /// ```
    #[must_use]
    pub const fn classify(value: &str) -> Option<Self> {
        let bytes = value.as_bytes();

        if is_uuid(bytes) {
            return Some(Self::Uuid);
        }

        None
    }
}

/// Static SQL type tracked for an [`Expression`].
///
/// Extends [`PostgresType`] with types that cannot be written directly in a SQL cast or column
/// definition: [`Self::Unknown`], [`Self::Untyped`], [`Self::Row`], the optional [`TextFormat`]
/// and [`Collation`] on [`Self::Text`], and a [`Self::Bit`] without a width. Every other variant
/// matches the [`PostgresType`] variant of the same name.
///
/// [`Expression`]: super::Expression
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExpressionType {
    /// Type could not be determined statically from the expression or its operands.
    Unknown,
    /// Uncast `NULL` literal.
    ///
    /// Postgres infers a concrete type from the surrounding operator or clause. This differs from
    /// [`Self::Unknown`], where the expression has a concrete SQL type that the AST does not track.
    Untyped,
    Array(Box<Self>),
    Bool,
    Int4,
    Int8,
    Float8,
    Numeric,
    Text {
        /// Canonical format guaranteed for every non-null value, if known.
        format: Option<TextFormat>,
        /// Collation stated by a `COLLATE` clause on the expression or one of its operands.
        ///
        /// `None` leaves the choice to the implicit collation of the columns involved, or to the
        /// database default.
        collation: Option<Collation>,
    },
    Uuid,
    TimestampTz,
    TstzRange,
    JsonB,
    JsonPath,
    Vector {
        dimensions: Option<usize>,
    },
    Bit {
        /// Number of bits, if known.
        ///
        /// A `bit(n)` column or cast has a width. An operator or function result has none, and
        /// neither does the common type of `bit` values of different widths.
        width: Option<NonZero<u32>>,
    },
    EntityEdgeKind,
    EdgeDirection,
    PrincipalType,
    PolicyEffect,
    Continuation,
    /// Anonymous composite row (`ROW(...)`) with field types in positional order.
    Row(Box<[Self]>),
}

impl ExpressionType {
    /// Text without a known format or stated collation.
    pub const TEXT: Self = Self::Text {
        format: None,
        collation: None,
    };

    pub(crate) fn of_integer(int: i128) -> Self {
        if i32::try_from(int).is_ok() {
            Self::Int4
        } else if i64::try_from(int).is_ok() {
            Self::Int8
        } else {
            Self::Numeric
        }
    }

    pub(crate) fn of_constant(constant: &Constant) -> Self {
        match constant {
            Constant::Null => {
                return ExpressionType::Untyped;
            }
            Constant::Boolean(_) => ExpressionType::Bool,
            &Constant::U32(value) => Self::of_integer(i128::from(value)),
            &Constant::U128(value) => i128::try_from(value).map_or(Self::Numeric, Self::of_integer),
            &Constant::I128(value) => Self::of_integer(value),
            &Constant::Text(value) => ExpressionType::Text {
                format: TextFormat::classify(value.as_str()),
                collation: None,
            },
            Constant::JsonNull => ExpressionType::JsonB,
        }
    }

    pub(crate) fn of_unary(UnaryExpression { op, expr }: &UnaryExpression) -> Self {
        match op {
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse => Self::Bool,
            UnaryOperator::Not => Self::Bool,
            UnaryOperator::Negate | UnaryOperator::BitwiseNot => expr.info.r#type.clone(),
        }
    }

    pub(crate) fn of_binary(
        BinaryExpression {
            op,
            left,
            right,
            operator,
        }: &BinaryExpression,
    ) -> Self {
        operator
            .map(|operator| operator.result)
            .or_else(|| Operator::common_result(op.name()))
            .map_or(Self::Unknown, Self::from)
            .apply_collation([&left.info.r#type, &right.info.r#type])
    }

    pub(crate) const fn of_quantified(
        QuantifiedExpression {
            op,
            quantifier: _,
            left: _,
            right: _,
            operator: _,
        }: &QuantifiedExpression,
    ) -> Self {
        match op {
            _ => Self::Bool,
        }
    }

    pub(crate) fn of_variadic(VariadicExpression { op, exprs }: &VariadicExpression) -> Self {
        // this match statement may seem silly, but makes sure that we create a compilation error if
        // the enum changes
        match op {
            VariadicOperator::And | VariadicOperator::Or => {
                match &**exprs {
                    // without operands `AND` transpiles to `TRUE` and `OR` to `FALSE`.
                    [] => Self::Bool,
                    [operand] => operand.info.r#type.clone(),
                    _ => Self::Bool,
                }
            }
        }
    }

    pub(crate) fn of_case(
        conditions: &[(Expression, Expression)],
        else_result: Option<&Expression>,
    ) -> Self {
        let results = conditions
            .iter()
            .map(|(_, result)| result)
            .chain(else_result);

        let mut results = results.into_iter().peekable();

        if results.peek().is_none() {
            return Self::Unknown;
        }

        results
            .filter(|result| !result.is_sql_unknown())
            .map(|result| result.info.r#type.clone())
            .reduce(|left, right| left.join(&right))
            .unwrap_or(Self::TEXT)
    }

    // a collation stated on an argument carries over to a collatable result.
    // - https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS
    pub(crate) fn apply_collation(self, arguments: impl IntoIterator<Item: AsRef<Self>>) -> Self {
        if let Some(r#type) = arguments.into_iter().next()
            && let Some(collation) = r#type.as_ref().collation()
        {
            self.with_collation(collation)
        } else {
            self
        }
    }

    /// Wraps `element` in [`Self::Array`], flattening nested array types.
    ///
    /// Postgres array types do not encode dimensionality (`int4[][]` is identical to `int4[]`).
    /// Passing an existing [`Self::Array`] returns it unchanged.
    #[inline]
    #[must_use]
    pub fn array(element: Self) -> Self {
        if matches!(element, Self::Array(_)) {
            element
        } else {
            Self::Array(Box::new(element))
        }
    }

    /// Innermost element type of this [`Self::Array`], or `None` for any other type.
    ///
    /// Postgres array types do not encode dimensionality (`int4[][]` is identical to `int4[]`).
    #[inline]
    #[must_use]
    pub const fn element(&self) -> Option<&Self> {
        let Self::Array(element) = self else {
            return None;
        };

        let mut element: &Self = element;

        while let Self::Array(inner) = element {
            element = inner;
        }

        Some(element)
    }

    /// Reports whether this type is a [`Self::Row`] or [`Self::Continuation`].
    #[inline]
    #[must_use]
    pub const fn is_row(&self) -> bool {
        matches!(self, Self::Row(_) | Self::Continuation)
    }

    /// Reports whether this type is `int4` or `int8`.
    #[inline]
    #[must_use]
    pub const fn is_integer(&self) -> bool {
        matches!(self, Self::Int4 | Self::Int8)
    }

    /// Reports whether this type is a fixed-width number (`int4`, `int8`, or `float8`).
    #[inline]
    #[must_use]
    pub const fn is_limited_precision(&self) -> bool {
        // TODO: better anme
        matches!(self, Self::Int4 | Self::Int8 | Self::Float8)
    }

    /// Reports whether this type is `int4`, `int8`, `float8`, or `numeric`.
    #[inline]
    #[must_use]
    pub const fn is_numeric(&self) -> bool {
        matches!(self, Self::Int4 | Self::Int8 | Self::Float8 | Self::Numeric)
    }

    /// Reports whether this type is [`Self::Row`], [`Self::Continuation`], or [`Self::Array`].
    ///
    /// Comparing two non-null values of these types can still yield `NULL` when their inner fields
    /// or elements contain `NULL`.
    #[inline]
    #[must_use]
    pub const fn is_composite(&self) -> bool {
        matches!(self, Self::Row(_) | Self::Continuation | Self::Array(_))
    }

    /// Reports whether this type contains no [`Self::Unknown`].
    #[inline]
    #[must_use]
    pub fn is_known(&self) -> bool {
        match self {
            Self::Unknown => false,
            Self::Array(element) => element.is_known(),
            Self::Row(fields) => fields.iter().all(Self::is_known),
            Self::Untyped
            | Self::Bool
            | Self::Int4
            | Self::Int8
            | Self::Float8
            | Self::Numeric
            | Self::Text { .. }
            | Self::Uuid
            | Self::TimestampTz
            | Self::TstzRange
            | Self::JsonB
            | Self::JsonPath
            | Self::Vector { .. }
            | Self::Bit { .. }
            | Self::EntityEdgeKind
            | Self::EdgeDirection
            | Self::PrincipalType
            | Self::PolicyEffect
            | Self::Continuation => true,
        }
    }

    /// [`Collation`] stated for this type, looking through [`Self::Array`].
    #[inline]
    #[must_use]
    pub const fn collation(&self) -> Option<Collation> {
        let mut element = self;

        while let Self::Array(inner) = element {
            element = inner;
        }

        match element {
            &Self::Text { collation, .. } => collation,
            Self::Unknown
            | Self::Untyped
            | Self::Array(_)
            | Self::Bool
            | Self::Int4
            | Self::Int8
            | Self::Float8
            | Self::Numeric
            | Self::Uuid
            | Self::TimestampTz
            | Self::TstzRange
            | Self::JsonB
            | Self::JsonPath
            | Self::Vector { .. }
            | Self::Bit { .. }
            | Self::EntityEdgeKind
            | Self::EdgeDirection
            | Self::PrincipalType
            | Self::PolicyEffect
            | Self::Continuation
            | Self::Row(_) => None,
        }
    }

    /// Attaches `collation` to this type, looking through [`Self::Array`].
    ///
    /// Leaves a type that is not collatable unchanged.
    #[inline]
    #[must_use]
    pub fn with_collation(self, collation: Collation) -> Self {
        match self {
            Self::Array(element) => Self::Array(Box::new(element.with_collation(collation))),
            Self::Text {
                format,
                collation: _,
            } => Self::Text {
                format,
                collation: Some(collation),
            },
            Self::Unknown
            | Self::Untyped
            | Self::Bool
            | Self::Int4
            | Self::Int8
            | Self::Float8
            | Self::Numeric
            | Self::Uuid
            | Self::TimestampTz
            | Self::TstzRange
            | Self::JsonB
            | Self::JsonPath
            | Self::Vector { .. }
            | Self::Bit { .. }
            | Self::EntityEdgeKind
            | Self::EdgeDirection
            | Self::PrincipalType
            | Self::PolicyEffect
            | Self::Continuation
            | Self::Row(_) => self,
        }
    }

    /// Computes the least upper bound of `self` and `other`.
    ///
    /// Matches the common type Postgres chooses for `CASE` branches or arithmetic operands. Types
    /// form a join-semilattice with [`Self::Unknown`] at the top: formatted text sits below
    /// unformatted text, text without a stated collation below text with one, `bit` of a known
    /// width below `bit` without one, numeric types ascend `int4 < int8 < numeric < float8`, and
    /// arrays join by their element types. Any other pair of distinct types joins to
    /// [`Self::Unknown`].
    #[inline]
    #[must_use]
    pub fn join(&self, other: &Self) -> Self {
        if self == other {
            return self.clone();
        }

        match (self, other) {
            (
                &Self::Text { format, collation },
                &Self::Text {
                    format: other_format,
                    collation: other_collation,
                },
            ) => {
                // a stated collation applies to the result, and Postgres rejects two different
                // ones.
                // - https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS
                let collation = match (collation, other_collation) {
                    (Some(collation), Some(other)) if collation != other => return Self::Unknown,
                    (collation, other) => collation.or(other),
                };

                Self::Text {
                    // differing formats drop to unformatted `text`.
                    format: if format == other_format { format } else { None },
                    collation,
                }
            }
            // numeric types widen rightward in this order: int4 -> int8 -> numeric -> float8.
            // - https://www.postgresql.org/docs/current/typeconv-union-case.html
            (Self::Float8, numeric) | (numeric, Self::Float8) if numeric.is_numeric() => {
                Self::Float8
            }
            (Self::Numeric, numeric) | (numeric, Self::Numeric) if numeric.is_numeric() => {
                Self::Numeric
            }
            (Self::Int8, numeric) | (numeric, Self::Int8) if numeric.is_numeric() => Self::Int8,
            // `self == other` already ruled out matching widths; drop to `bit` without a width.
            (Self::Bit { width: _ }, Self::Bit { width: _ }) => Self::Bit { width: None },
            // arrays convert element by element, sharing a common type when their elements do.
            // - https://www.postgresql.org/docs/current/typeconv-union-case.html
            (Self::Array(element), Self::Array(other)) => {
                let element = element.join(other);

                if element == Self::Unknown {
                    Self::Unknown
                } else {
                    Self::array(element)
                }
            }
            _ => Self::Unknown,
        }
    }

    /// Corresponding [`PostgresType`], discarding any [`TextFormat`] or [`Collation`].
    ///
    /// Yields `None` for [`Self::Unknown`], [`Self::Untyped`], [`Self::Row`], [`Self::Bit`]
    /// without a width, and arrays whose element type has no [`PostgresType`].
    #[inline]
    #[must_use]
    pub fn to_postgres_type(&self) -> Option<PostgresType> {
        Some(match *self {
            Self::Unknown | Self::Untyped | Self::Row(_) => return None,
            Self::Array(ref element) => PostgresType::Array(Box::new(element.to_postgres_type()?)),
            Self::Bool => PostgresType::Bool,
            Self::Int4 => PostgresType::Int4,
            Self::Int8 => PostgresType::Int8,
            Self::Float8 => PostgresType::Float8,
            Self::Numeric => PostgresType::Numeric,
            Self::Text { .. } => PostgresType::Text,
            Self::Uuid => PostgresType::Uuid,
            Self::TimestampTz => PostgresType::TimestampTz,
            Self::TstzRange => PostgresType::TstzRange,
            Self::JsonB => PostgresType::JsonB,
            Self::JsonPath => PostgresType::JsonPath,
            Self::Vector { dimensions } => PostgresType::Vector { dimensions },
            Self::Bit { width } => PostgresType::Bit { width: width? },
            Self::EntityEdgeKind => PostgresType::EntityEdgeKind,
            Self::EdgeDirection => PostgresType::EdgeDirection,
            Self::PrincipalType => PostgresType::PrincipalType,
            Self::PolicyEffect => PostgresType::PolicyEffect,
            Self::Continuation => PostgresType::Continuation,
        })
    }

    /// Corresponding [`CatalogType`].
    ///
    /// Maps [`Self::Row`] to [`ScalarType::Record`] and discards any [`TextFormat`], [`Collation`],
    /// vector dimensions, bit width, and row field types. Yields `None` for [`Self::Unknown`],
    /// [`Self::Untyped`], and arrays of either.
    #[inline]
    #[must_use]
    pub fn to_catalog_type(&self) -> Option<CatalogType> {
        let mut scalar = self;
        let mut array = false;

        // Postgres array types erase dimensionality: nested `Array` wrappers map to the array entry
        // of the innermost element type.
        while let Self::Array(element) = scalar {
            scalar = element;
            array = true;
        }

        let scalar = match *scalar {
            Self::Unknown | Self::Untyped | Self::Array(_) => return None,
            Self::Bool => ScalarType::Bool,
            Self::Int4 => ScalarType::Int4,
            Self::Int8 => ScalarType::Int8,
            Self::Float8 => ScalarType::Float8,
            Self::Numeric => ScalarType::Numeric,
            Self::Text { .. } => ScalarType::Text,
            Self::Uuid => ScalarType::Uuid,
            Self::TimestampTz => ScalarType::TimestampTz,
            Self::TstzRange => ScalarType::TstzRange,
            Self::JsonB => ScalarType::JsonB,
            Self::JsonPath => ScalarType::JsonPath,
            Self::Vector { .. } => ScalarType::Vector,
            Self::Bit { .. } => ScalarType::Bit,
            Self::EntityEdgeKind => ScalarType::EntityEdgeKind,
            Self::EdgeDirection => ScalarType::EdgeDirection,
            Self::PrincipalType => ScalarType::PrincipalType,
            Self::PolicyEffect => ScalarType::PolicyEffect,
            Self::Continuation => ScalarType::Continuation,
            Self::Row(_) => ScalarType::Record,
        };

        Some(CatalogType { scalar, array })
    }

    // `None` means `Unknown` (abort lookup).
    fn to_operand(&self) -> Option<Operand> {
        if matches!(self, Self::Untyped) {
            Some(Operand::Untyped)
        } else {
            self.to_catalog_type().map(Operand::Typed)
        }
    }

    /// Looks up how Postgres resolves `<left> <name> <right>` for operands of these types.
    ///
    /// Returns `None` when either operand is [`Self::Unknown`] or Postgres rejects the combination.
    #[must_use]
    pub fn resolve_operator(
        name: OperatorName,
        left: &Self,
        right: &Self,
    ) -> Option<&'static Operator> {
        Operator::resolve(
            name,
            left.to_operand()?.catalog_type(),
            right.to_operand()?.catalog_type(),
        )
    }
}

impl From<CatalogType> for ExpressionType {
    #[inline]
    fn from(CatalogType { scalar, array }: CatalogType) -> Self {
        let scalar = match scalar {
            ScalarType::Bool => Self::Bool,
            ScalarType::Int4 => Self::Int4,
            ScalarType::Int8 => Self::Int8,
            ScalarType::Float8 => Self::Float8,
            ScalarType::Numeric => Self::Numeric,
            ScalarType::Text => Self::TEXT,
            ScalarType::Uuid => Self::Uuid,
            ScalarType::TimestampTz => Self::TimestampTz,
            ScalarType::TstzRange => Self::TstzRange,
            ScalarType::JsonB => Self::JsonB,
            ScalarType::JsonPath => Self::JsonPath,
            ScalarType::Vector => Self::Vector { dimensions: None },
            ScalarType::Bit => Self::Bit { width: None },
            ScalarType::EntityEdgeKind => Self::EntityEdgeKind,
            ScalarType::EdgeDirection => Self::EdgeDirection,
            ScalarType::PrincipalType => Self::PrincipalType,
            ScalarType::PolicyEffect => Self::PolicyEffect,
            ScalarType::Continuation => Self::Continuation,
            // `ExpressionType` has no variant for `varbit`, `interval`, or `json`, and `record`
            // carries no field types.
            ScalarType::VarBit | ScalarType::Interval | ScalarType::Record | ScalarType::Json => {
                return Self::Unknown;
            }
        };

        if array { Self::array(scalar) } else { scalar }
    }
}

impl From<&PostgresType> for ExpressionType {
    #[inline]
    fn from(postgres_type: &PostgresType) -> Self {
        match *postgres_type {
            PostgresType::Array(ref element) => Self::array(Self::from(&**element)),
            PostgresType::Bool => Self::Bool,
            PostgresType::Int4 => Self::Int4,
            PostgresType::Int8 => Self::Int8,
            PostgresType::Float8 => Self::Float8,
            PostgresType::Numeric => Self::Numeric,
            PostgresType::Text => Self::TEXT,
            PostgresType::Uuid => Self::Uuid,
            PostgresType::TimestampTz => Self::TimestampTz,
            PostgresType::TstzRange => Self::TstzRange,
            PostgresType::JsonB => Self::JsonB,
            PostgresType::JsonPath => Self::JsonPath,
            PostgresType::Vector { dimensions } => Self::Vector { dimensions },
            PostgresType::Bit { width } => Self::Bit { width: Some(width) },
            PostgresType::EntityEdgeKind => Self::EntityEdgeKind,
            PostgresType::EdgeDirection => Self::EdgeDirection,
            PostgresType::PrincipalType => Self::PrincipalType,
            PostgresType::PolicyEffect => Self::PolicyEffect,
            PostgresType::Continuation => Self::Continuation,
        }
    }
}

impl AsRef<Self> for ExpressionType {
    #[inline]
    fn as_ref(&self) -> &Self {
        self
    }
}
