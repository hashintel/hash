use super::{Operand, output_column};
use crate::store::postgres::query::{
    BinaryExpression, BitWidth, CatalogType, Collation, Constant, Expression, ExpressionKind,
    Function, Operator, OperatorName, Parameter, PostgresType, QuantifiedExpression,
    QuantifiedOperator, ScalarType, SelectStatement, UnaryExpression, UnaryOperator,
    VariadicExpression, VariadicOperator,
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
    ///
    /// Implementations may assume that the value is a non-composite type.
    Unknown,
    /// Uncast `NULL` literal.
    ///
    /// Postgres infers a concrete type from the surrounding operator or clause. This differs from
    /// [`Self::Unknown`], where the expression has a concrete SQL type that the AST does not track.
    Untyped {
        /// Collation stated by a `COLLATE` clause on the literal.
        ///
        /// Applies once Postgres infers a collatable type.
        collation: Option<Collation>,
    },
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
        width: Option<BitWidth>,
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
        // an integer constant is `int4` if it fits, otherwise `int8` if it fits, otherwise
        // `numeric`.
        // - https://www.postgresql.org/docs/current/sql-syntax-lexical.html#SQL-SYNTAX-CONSTANTS-NUMERIC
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
            Constant::Null => Self::Untyped { collation: None },
            Constant::Boolean(_) => Self::Bool,
            &Constant::U32(value) => Self::of_integer(i128::from(value)),
            &Constant::U128(value) => i128::try_from(value).map_or(Self::Numeric, Self::of_integer),
            &Constant::I128(value) => Self::of_integer(value),
            // transpiles as `'<value>'::text`. without the cast a string constant is `unknown`.
            // - https://www.postgresql.org/docs/current/datatype-pseudo.html
            &Constant::Text(value) => Self::Text {
                format: TextFormat::classify(value.as_str()),
                collation: None,
            },
            Constant::JsonNull => Self::JsonB,
        }
    }

    pub(crate) fn of_unary(UnaryExpression { op, expr }: &UnaryExpression) -> Self {
        match op {
            // `IS NULL`, `IS NOT FALSE`, and `NOT` yield `bool`.
            // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
            // - https://www.postgresql.org/docs/current/functions-logical.html
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse | UnaryOperator::Not => Self::Bool,
            // `-` and `~` return the type of their operand.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-OP-TABLE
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
        // if the operator could not be resolved, fall back to its common result type when every
        // overload returns the same type.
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
        // this match statement may seem silly, but makes sure that we create a compilation error if
        // the enum changes
        match op {
            // the operator of `ANY` and `ALL` must yield `bool`, and so does the expression.
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
            QuantifiedOperator::Equal
            | QuantifiedOperator::NotEqual
            | QuantifiedOperator::Greater
            | QuantifiedOperator::GreaterOrEqual
            | QuantifiedOperator::Less
            | QuantifiedOperator::LessOrEqual
            | QuantifiedOperator::RegexMatch
            | QuantifiedOperator::Contains
            | QuantifiedOperator::Overlap => Self::Bool,
        }
    }

    pub(crate) fn of_variadic(VariadicExpression { op, exprs }: &VariadicExpression) -> Self {
        // this match statement may seem silly, but makes sure that we create a compilation error if
        // the enum changes
        match op {
            VariadicOperator::And | VariadicOperator::Or => {
                match &**exprs {
                    // a single operand transpiles to `(<operand>)` with no operator and keeps its
                    // own type.
                    [operand] => operand.info.r#type.clone(),
                    // without operands `AND` transpiles to `TRUE` and `OR` to `FALSE`.
                    [] | [_, _, ..] => Self::Bool,
                }
            }
        }
    }

    /// Resolves the common type across `CASE` branches or `COALESCE` arguments.
    ///
    /// Arguments for which [`Expression::is_sql_unknown`] holds adopt the type of the remaining
    /// branches, or default to `text` when every branch is unknown. Remaining branches combine via
    /// [`Self::join`].
    pub(crate) fn of_branches<'expression>(
        branches: impl IntoIterator<Item = &'expression Expression>,
    ) -> Self {
        let mut branches = branches.into_iter().peekable();

        if branches.peek().is_none() {
            return Self::Unknown;
        }

        let mut common = None::<Self>;
        let mut untyped = Self::TEXT;

        // Postgres ignores inputs of type `unknown`, and resolves to `text` when every input is
        // one. a collation stated on one still applies to a collatable result.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        // - https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS
        for branch in branches {
            let r#type = &branch.info.r#type;

            if branch.is_sql_unknown() {
                untyped = untyped.apply_collation([r#type]);
            } else {
                common = Some(common.map_or_else(|| r#type.clone(), |common| common.join(r#type)));
            }
        }

        common.unwrap_or(Self::TEXT).apply_collation([untyped])
    }

    pub(crate) fn of_case(
        conditions: &[(Expression, Expression)],
        else_result: Option<&Expression>,
    ) -> Self {
        Self::of_branches(
            conditions
                .iter()
                .map(|(_, result)| result)
                .chain(else_result),
        )
    }

    pub(crate) fn of_cast(inner: &Expression, target: &PostgresType) -> Self {
        let this = match (Self::from(target), &inner.info.r#type) {
            // `uuid` output is always in the standard form.
            // - https://www.postgresql.org/docs/current/datatype-uuid.html
            (Self::Text { .. }, &Self::Uuid) => Self::Text {
                format: Some(TextFormat::Uuid),
                collation: None,
            },
            (Self::Text { .. }, &Self::Text { format, .. }) => Self::Text {
                format,
                collation: None,
            },
            (r#type, _) => r#type,
        };

        this.apply_collation([&inner.info.r#type])
    }

    #[expect(
        clippy::too_many_lines,
        reason = "Pattern match for all Function variants"
    )]
    pub(crate) fn of_function(function: &Function) -> Self {
        match function {
            // `COALESCE` resolves the common type of its arguments the way `CASE` does.
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_expr.c
            Function::Coalesce(primary, fallback) => Self::of_branches([&**primary, &**fallback]),

            // the `jsonb` form of each function returns `jsonb`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            Function::JsonBuildArray(_)
            | Function::JsonBuildObject(_)
            | Function::ToJson(_)
            | Function::JsonAgg(_)
            | Function::JsonExtractPath(_)
            | Function::JsonSet { .. }
            | Function::JsonPathQueryFirst(..)
            | Function::JsonPathQueryArray(..)
            | Function::JsonObjectAgg { .. }
            | Function::JsonArrayElements(_) => Self::JsonB,
            // transpiles as `ARRAY[...]::<element_type>[]`.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ARRAY-CONSTRUCTORS
            Function::ArrayLiteral {
                elements,
                element_type,
            } => Self::array(Self::from(element_type))
                .apply_collation(elements.iter().map(|element| &element.info.r#type)),
            // `count` and `row_number` return `bigint`, and `ExtractEpochMs` transpiles with a cast
            // to `int8`.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            // - https://www.postgresql.org/docs/current/functions-window.html#FUNCTIONS-WINDOW-TABLE
            Function::Count(_) | Function::RowNumber | Function::ExtractEpochMs(_) => Self::Int8,
            // `now` returns `timestamp with time zone`.
            // - https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-TABLE
            Function::Now => Self::TimestampTz,
            // `jsonb_typeof`, `md5`, and `btrim` return `text`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-SQL
            Function::JsonTypeof(argument)
            | Function::Md5(argument)
            | Function::Btrim(argument) => Self::TEXT.apply_collation([&argument.info.r#type]),
            // `pg_input_is_valid`, the range bound predicates, and `jsonb_contains` return
            // `boolean`.
            // - https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-VALIDITY-TABLE
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-FUNCTIONS-TABLE
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSONB-OP-TABLE
            Function::PgInputIsValid(..)
            | Function::LowerInc(_)
            | Function::UpperInc(_)
            | Function::LowerInf(_)
            | Function::UpperInf(_)
            | Function::JsonContains(..) => Self::Bool,
            // `char_length` returns `integer`.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-SQL
            Function::CharLength(_) => Self::Int4,
            // each function takes `float8` and `numeric`, and Postgres converts every other
            // argument to one of the two.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
            Function::Floor(argument) | Function::Trunc(argument) | Function::Ln(argument) => {
                if matches!(argument.info.r#type, Self::Float8 | Self::Numeric) {
                    argument.info.r#type.clone()
                } else {
                    Self::Unknown
                }
            }
            // `string_to_array` returns `text[]`.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTION-STRING-TO-ARRAY
            Function::StringToArray(string, delimiter) => Self::array(Self::TEXT)
                .apply_collation([&string.info.r#type, &delimiter.info.r#type]),
            // `min` and `max` return the type of their input, and resolve an untyped input as
            // `text`.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            // - https://www.postgresql.org/docs/current/typeconv-func.html
            Function::Min(argument) | Function::Max(argument) => {
                if argument.is_sql_unknown() {
                    Self::TEXT.apply_collation([&argument.info.r#type])
                } else {
                    argument.info.r#type.clone()
                }
            }
            Function::JsonExtract(target, _) => {
                // `->` returns `json` rather than `jsonb` for a `json` target (which we currently
                // don't support)
                // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
                match target.info.r#type {
                    Self::JsonB => Self::JsonB,
                    Self::Unknown
                    | Self::Untyped { .. }
                    | Self::Array(_)
                    | Self::Bool
                    | Self::Int4
                    | Self::Int8
                    | Self::Float8
                    | Self::Numeric
                    | Self::Text { .. }
                    | Self::Uuid
                    | Self::TimestampTz
                    | Self::TstzRange
                    | Self::JsonPath
                    | Self::Vector { .. }
                    | Self::Bit { .. }
                    | Self::EntityEdgeKind
                    | Self::EdgeDirection
                    | Self::PrincipalType
                    | Self::PolicyEffect
                    | Self::Continuation
                    | Self::Row(_) => Self::Unknown,
                }
            }
            // `#>>`, `->>`, and `jsonb_array_elements_text` return `text`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonExtractText(_)
            | Function::JsonExtractAsText(..)
            | Function::JsonArrayElementsText(_) => Self::TEXT,
            // `concat_ws` and `regexp_replace` return `text`.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            Function::ConcatWs {
                separator,
                expressions,
            } => Self::TEXT.apply_collation(
                core::iter::once(&**separator)
                    .chain(expressions)
                    .map(|expression| &expression.info.r#type),
            ),
            Function::RegexpReplace {
                string,
                pattern,
                replacement,
            } => Self::TEXT.apply_collation([
                &string.info.r#type,
                &pattern.info.r#type,
                &replacement.info.r#type,
            ]),
            // `substring` returns the input's type for `bit` and `bytea`, not `text`.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-SQL
            // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-TABLE
            // - https://www.postgresql.org/docs/current/functions-binarystring.html#FUNCTIONS-BINARYSTRING-SQL
            Function::Substring { string, start } => {
                if matches!(string.info.r#type, Self::Text { .. }) {
                    Self::TEXT.apply_collation([&string.info.r#type, &start.info.r#type])
                } else {
                    Self::Unknown
                }
            }
            // `lower` and `upper` return the element type of a range.
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-FUNCTIONS-TABLE
            Function::Lower(range) | Function::Upper(range) => {
                // a match may seem silly here, but makes sure that if a new type is added we
                // revisit this
                match range.info.r#type {
                    Self::TstzRange => Self::TimestampTz,
                    Self::Unknown
                    | Self::Untyped { .. }
                    | Self::Array(_)
                    | Self::Bool
                    | Self::Int4
                    | Self::Int8
                    | Self::Float8
                    | Self::Numeric
                    | Self::Text { .. }
                    | Self::Uuid
                    | Self::TimestampTz
                    | Self::JsonB
                    | Self::JsonPath
                    | Self::Vector { .. }
                    | Self::Bit { .. }
                    | Self::EntityEdgeKind
                    | Self::EdgeDirection
                    | Self::PrincipalType
                    | Self::PolicyEffect
                    | Self::Continuation
                    | Self::Row(_) => Self::Unknown,
                }
            }
            // `array_positions` returns `integer[]`.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            Function::ArrayPositions(..) => Self::array(Self::Int4),
            // `unnest` yields the elements of its array. several arrays yield one column each.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            Function::Unnest(arrays) => match &**arrays {
                [array] => array
                    .info
                    .r#type
                    .element()
                    .map_or(Self::Unknown, Self::clone),
                [] | [_, _, ..] => Self::Unknown,
            },
            // `array_agg` returns the array type of its input, and an array input keeps its type.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            Function::ArrayAgg {
                expression,
                order_by: _,
            } => match expression.info.r#type {
                // Postgres cannot choose between the two forms for an untyped `NULL`.
                Self::Unknown | Self::Untyped { .. } => Self::Unknown,
                Self::Array(_)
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
                | Self::Continuation
                | Self::Row(_) => Self::array(expression.info.r#type.clone()),
            },
            // `binary_quantize` returns `bit`.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/sql/vector.sql
            Function::BinaryQuantize(_) => Self::Bit { width: None },
            // `l2_normalize` returns the type of its argument.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/sql/vector.sql
            Function::L2Normalize(vector) => vector.info.r#type.clone(),
            // `subvector` returns up to `count` components of a `vector`, and also takes `halfvec`.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/sql/vector.sql
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
            Function::Subvector {
                vector,
                start: _,
                count: _,
            } => {
                if matches!(vector.info.r#type, Self::Vector { .. }) {
                    Self::Vector { dimensions: None }
                } else {
                    Self::Unknown
                }
            }
            // `ExpressionType` has no variant for `json`, which `JSON_SCALAR` returns, or for the
            // `key` and `value` columns of `jsonb_each`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonScalar(_) | Function::JsonEach(_) => Self::Unknown,
        }
    }

    /// Type of the single output column of `statement`.
    ///
    /// Yields [`Self::Unknown`] for a set operation, a `*` projection, or any other number of
    /// output columns.
    pub(crate) fn of_output_column(statement: &SelectStatement) -> Self {
        match output_column(statement).map(|column| &column.info.r#type) {
            // Postgres resolves an untyped output column to `text`.
            // - https://www.postgresql.org/docs/current/typeconv-select.html
            Some(r#type @ Self::Untyped { .. }) => Self::TEXT.apply_collation([r#type]),
            Some(r#type) => r#type.clone(),
            None => Self::Unknown,
        }
    }

    /// Type of an expression of `kind`, read from the types of its operands.
    ///
    /// A column reference holds no type and yields [`Self::Unknown`].
    pub(crate) fn of(kind: &ExpressionKind) -> Self {
        match kind {
            ExpressionKind::ColumnReference(_) => Self::Unknown,
            ExpressionKind::Parameter(Parameter { index: _, r#type }) => Self::from(r#type),
            ExpressionKind::Constant(constant) => Self::of_constant(constant),
            ExpressionKind::Function(function) => Self::of_function(function),
            ExpressionKind::Unary(unary) => Self::of_unary(unary),
            ExpressionKind::Binary(binary) => Self::of_binary(binary),
            ExpressionKind::Quantified(quantified) => Self::of_quantified(quantified),
            ExpressionKind::Variadic(variadic) => Self::of_variadic(variadic),
            ExpressionKind::CaseWhen {
                conditions,
                else_result,
            } => Self::of_case(conditions, else_result.as_deref()),
            // parentheses forward their operand, and a window call returns what its function
            // returns.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            ExpressionKind::Grouped(inner) | ExpressionKind::Window(inner, _) => {
                inner.info.r#type.clone()
            }
            &ExpressionKind::Collate(ref inner, collation) => {
                inner.info.r#type.clone().with_collation(collation)
            }
            ExpressionKind::Cast(inner, target) => Self::of_cast(inner, target),
            // a subscript yields the element type, whatever the number of dimensions.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArrayElement { expr, index: _ } => expr
                .info
                .r#type
                .element()
                .map_or(Self::Unknown, Self::clone),
            // a slice of an array has the type of the array.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArraySlice {
                expr,
                lower: _,
                upper: _,
            } => {
                if matches!(expr.info.r#type, Self::Array(_)) {
                    expr.info.r#type.clone()
                } else {
                    Self::Unknown
                }
            }
            // a row constructor builds an anonymous composite value of its fields.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ROW-CONSTRUCTORS
            ExpressionKind::Row(fields) => Self::Row(
                fields
                    .iter()
                    .map(|field| field.info.r#type.clone())
                    .collect(),
            ),
            // `EXISTS` yields `bool`, and the others transpile to `starts_with`, `=`, and `>`.
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-EXISTS
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            ExpressionKind::Exists(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => Self::Bool,
            ExpressionKind::FieldAccess { expr, field } => {
                // `continuation` is `(filter bool, block int4, locals int4[], values jsonb[])`.
                match (&expr.info.r#type, field.as_str()) {
                    (Self::Continuation, "filter") => Self::Bool,
                    (Self::Continuation, "block") => Self::Int4,
                    (Self::Continuation, "locals") => Self::array(Self::Int4),
                    (Self::Continuation, "values") => Self::array(Self::JsonB),
                    _ => Self::Unknown,
                }
            }
            ExpressionKind::Select(statement) => Self::of_output_column(statement),
        }
    }

    // a collation stated on an argument carries over to a collatable result.
    // - https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS
    pub(crate) fn apply_collation(self, arguments: impl IntoIterator<Item: AsRef<Self>>) -> Self {
        let collation = arguments
            .into_iter()
            .find_map(|argument| argument.as_ref().collation());

        match collation {
            Some(collation) => self.with_collation(collation),
            None => self,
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

    /// Reports whether this type takes a [`Collation`], looking through [`Self::Array`].
    #[inline]
    #[must_use]
    pub const fn is_collatable(&self) -> bool {
        let mut element = self;

        while let Self::Array(inner) = element {
            element = inner;
        }

        matches!(element, Self::Text { .. })
    }

    /// Reports whether this type contains no [`Self::Unknown`].
    #[inline]
    #[must_use]
    pub fn is_known(&self) -> bool {
        match self {
            Self::Unknown => false,
            Self::Array(element) => element.is_known(),
            Self::Row(fields) => fields.iter().all(Self::is_known),
            Self::Untyped { .. }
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
            &Self::Untyped { collation } | &Self::Text { collation, .. } => collation,
            Self::Unknown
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
            Self::Untyped { collation: _ } => Self::Untyped {
                collation: Some(collation),
            },
            Self::Unknown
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
            Self::Unknown | Self::Untyped { .. } | Self::Row(_) => return None,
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
            Self::Unknown | Self::Untyped { .. } | Self::Array(_) => return None,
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
        if matches!(self, Self::Untyped { .. }) {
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
