use super::{ExpressionType, output_column};
use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, Constant, Expression, ExpressionKind, Function, Nullability,
    Operator, PostgresType, QuantifiedExpression, QuantifiedOperand, SelectStatement,
    UnaryExpression, UnaryOperator, VariadicExpression, VariadicOperator,
};

/// Static nullability tracked for an [`Expression`].
///
/// Extends column [`Nullability`] with [`Self::Null`] for expressions known to evaluate to `NULL`
/// on every row. [`Self::Nullable`] is the conservative default when neither guarantee holds.
///
/// The variants form a join-semilattice under [`Self::join`] with [`Self::Nullable`] at the top and
/// [`Self::NonNull`] and [`Self::Null`] incomparable below it.
///
/// [`Expression`]: super::Expression
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionNullability {
    /// The expression never evaluates to `NULL`.
    NonNull,
    /// The expression may evaluate to `NULL`.
    Nullable,
    /// The expression always evaluates to `NULL`.
    Null,
}

impl ExpressionNullability {
    /// Downgrades `NonNull` to `Nullable` for operations that can return `NULL` on non-null inputs.
    const fn missing(self) -> Self {
        match self {
            Self::Null => Self::Null,
            Self::NonNull | Self::Nullable => Self::Nullable,
        }
    }

    pub(crate) const fn of_constant(constant: &Constant) -> Self {
        match constant {
            Constant::Null => Self::Null,
            // `'null'::jsonb` is a JSON value and not SQL `NULL`.
            // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-TYPE-MAPPING-TABLE
            Constant::Boolean(_)
            | Constant::U32(_)
            | Constant::U128(_)
            | Constant::I128(_)
            | Constant::Text(_)
            | Constant::JsonNull => Self::NonNull,
        }
    }

    pub(crate) fn of_unary(UnaryExpression { op, expr }: &UnaryExpression) -> Self {
        match op {
            // `IS NULL` and `IS NOT FALSE` yield `TRUE` or `FALSE` for every operand, including
            // `NULL`.
            // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse => Self::NonNull,
            // `NOT NULL` is `NULL`, and `-` and `~` are strict.
            // - https://www.postgresql.org/docs/current/functions-logical.html
            // - https://www.postgresql.org/docs/current/catalog-pg-proc.html
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            UnaryOperator::Not | UnaryOperator::Negate | UnaryOperator::BitwiseNot => {
                expr.info.nullability
            }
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
        // every operator function is strict (`proisstrict`), except the three array forms of `||`.
        // - https://www.postgresql.org/docs/current/catalog-pg-proc.html
        // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
        let strict = left.info.nullability.propagate(right.info.nullability);

        match op {
            // a row constructor compared with another one or with a subquery is also `NULL` when a
            // `NULL` field leaves it undecided. composite values and arrays compare a `NULL` field
            // or element as a value.
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#ROW-WISE-COMPARISON
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-SINGLE-ROW-COMP
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#COMPOSITE-TYPE-COMPARISON
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/arrayfuncs.c
            BinaryOperator::Equal
            | BinaryOperator::NotEqual
            | BinaryOperator::Greater
            | BinaryOperator::GreaterOrEqual
            | BinaryOperator::Less
            | BinaryOperator::LessOrEqual => {
                if strict != Self::Null
                    && (matches!(left.info.r#type, ExpressionType::Row(_))
                        || matches!(right.info.r#type, ExpressionType::Row(_)))
                {
                    Self::Nullable
                } else {
                    strict
                }
            }
            // missing key yields `NULL`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText => strict.missing(),
            BinaryOperator::Concatenate => match operator {
                // `array_cat` ignores a `NULL` array operand, yielding `NULL` only when both
                // operands are `NULL`.
                // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-OPERATORS-TABLE
                Some(Operator {
                    function: "array_cat",
                    ..
                }) => left.info.nullability.coalesce(right.info.nullability),
                // a `NULL` array counts as empty and a `NULL` element is stored in the array.
                // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/array_userfuncs.c
                Some(Operator {
                    function: "array_append" | "array_prepend",
                    ..
                }) => Self::NonNull,
                // every other form of `||` yields `NULL` when either operand is `NULL`.
                Some(_) => strict,
                // no form of `||` produces `NULL` when both operands are non-null.
                None => match strict {
                    Self::NonNull => Self::NonNull,
                    Self::Nullable | Self::Null => Self::Nullable,
                },
            },
            BinaryOperator::RegexMatch
            | BinaryOperator::Contains
            | BinaryOperator::Overlap
            | BinaryOperator::Add
            | BinaryOperator::Subtract
            | BinaryOperator::Multiply
            | BinaryOperator::Divide
            | BinaryOperator::Modulo
            | BinaryOperator::BitwiseAnd
            | BinaryOperator::BitwiseOr
            | BinaryOperator::HammingDistance => strict,
        }
    }

    pub(crate) fn of_quantified(
        QuantifiedExpression {
            op: _,
            quantifier: _,
            left: _,
            right,
            operator: _,
        }: &QuantifiedExpression,
    ) -> Self {
        match right {
            // a `NULL` array yields `NULL`.
            QuantifiedOperand::Array(array) if array.info.nullability == Self::Null => Self::Null,
            // a comparison that is `NULL` yields `NULL` unless another one decides the result.
            // without an element or a row `ANY` yields `FALSE` and `ALL` yields `TRUE`, even when
            // the left operand is `NULL`.
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
            QuantifiedOperand::Array(_) | QuantifiedOperand::Subquery(_) => Self::Nullable,
        }
    }

    pub(crate) fn of_variadic(VariadicExpression { op, exprs }: &VariadicExpression) -> Self {
        match op {
            // a `NULL` operand yields `NULL` unless another operand decides the result.
            // - https://www.postgresql.org/docs/current/functions-logical.html
            VariadicOperator::And | VariadicOperator::Or => exprs
                .iter()
                .map(|expression| expression.info.nullability)
                .reduce(Self::join)
                .unwrap_or(
                    // without operands `AND` transpiles to `TRUE` and `OR` to `FALSE`.
                    Self::NonNull,
                ),
        }
    }

    pub(crate) fn of_case(
        conditions: &[(Expression, Expression)],
        else_result: Option<&Expression>,
    ) -> Self {
        conditions
            .iter()
            .map(|(_, result)| result)
            .chain(else_result)
            .map(|result| result.info.nullability)
            .chain(
                // without `ELSE` the expression is `NULL` when no condition holds.
                // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-CASE
                else_result.is_none().then_some(Self::Null),
            )
            .reduce(Self::join)
            .unwrap_or(Self::Null)
    }

    pub(crate) const fn of_cast(inner: &Expression, target: &PostgresType) -> Self {
        // casting a `jsonb` value (or an unknown value that might be `jsonb`) to a scalar type
        // turns JSON `null` into SQL `NULL`.
        // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/jsonb.c
        if matches!(
            inner.info.r#type,
            ExpressionType::JsonB | ExpressionType::Unknown
        ) && matches!(
            target,
            PostgresType::Bool
                | PostgresType::Int4
                | PostgresType::Int8
                | PostgresType::Float8
                | PostgresType::Numeric
        ) {
            inner.info.nullability.missing()
        } else {
            inner.info.nullability
        }
    }

    #[expect(
        clippy::match_same_arms,
        reason = "the arms with a comment state the grounds of their own answer"
    )]
    pub(crate) fn of_function(function: &Function) -> Self {
        match function {
            // `NULL` only if every argument is `NULL`.
            // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-COALESCE-NVL-IFNULL
            Function::Coalesce(primary, fallback) => {
                primary.info.nullability.coalesce(fallback.info.nullability)
            }

            // a `NULL` argument becomes JSON `null` or a `NULL` element of the result.
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/jsonb.c
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ARRAY-CONSTRUCTORS
            Function::JsonBuildArray(_)
            | Function::JsonBuildObject(_)
            | Function::ArrayLiteral { .. } => Self::NonNull,
            // `count` yields `0` without input rows, and `row_number` and `now` take no argument.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            // - https://www.postgresql.org/docs/current/functions-window.html#FUNCTIONS-WINDOW-TABLE
            // - https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT
            Function::Count(_) | Function::RowNumber | Function::Now => Self::NonNull,

            // strict (`proisstrict`), and each yields a value for every non-null argument.
            // - https://www.postgresql.org/docs/current/catalog-pg-proc.html
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            Function::ToJson(argument)
            | Function::JsonTypeof(argument)
            | Function::Md5(argument)
            | Function::Btrim(argument)
            | Function::PgInputIsValid(argument, _)
            | Function::LowerInc(argument)
            | Function::UpperInc(argument)
            | Function::LowerInf(argument)
            | Function::UpperInf(argument)
            | Function::CharLength(argument)
            | Function::Floor(argument)
            | Function::Trunc(argument) => argument.info.nullability,
            // strict in both arguments.
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            Function::JsonContains(json, value) => {
                json.info.nullability.propagate(value.info.nullability)
            }
            // strict in both arguments, and a path without a match yields `[]`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            Function::JsonPathQueryArray(target, path) => {
                target.info.nullability.propagate(path.info.nullability)
            }
            // strict in every argument, and a path with a missing earlier step yields the target
            // unchanged.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            Function::JsonSet {
                target,
                path,
                value,
            } => target
                .info
                .nullability
                .propagate(path.info.nullability)
                .propagate(value.info.nullability),
            // strict in every argument, and a pattern without a match yields the string unchanged.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            Function::RegexpReplace {
                string,
                pattern,
                replacement,
            } => string
                .info
                .nullability
                .propagate(pattern.info.nullability)
                .propagate(replacement.info.nullability),
            // `JSON_SCALAR` yields `NULL` for a `NULL` argument alone.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::JsonScalar(argument) => argument.info.nullability,
            // strict, and zero and negative arguments raise.
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/float.c
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/numeric.c
            Function::Ln(argument) => argument.info.nullability,
            // pgvector declares each `STRICT`. a zero vector normalizes to itself, and `subvector`
            // raises when it selects no component.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/sql/vector.sql
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
            Function::BinaryQuantize(vector)
            | Function::L2Normalize(vector)
            | Function::Subvector {
                vector,
                start: _,
                count: _,
            } => vector.info.nullability,
            // a `NULL` separator yields `NULL`, and `NULL` arguments are skipped.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            Function::ConcatWs {
                separator,
                expressions: _,
            } => separator.info.nullability,
            // `NULL` only if the array is `NULL`. a `NULL` value is searched for, and no match
            // yields `{}`.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            Function::ArrayPositions(array, _) => array.info.nullability,
            // a `NULL` delimiter splits the string into individual characters rather than
            // returning `NULL`.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTION-STRING-TO-ARRAY
            Function::StringToArray(string, _) => string.info.nullability,
            // strict, and an infinite timestamp raises in the `int8` cast.
            // - https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-EXTRACT
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            Function::ExtractEpochMs(argument) => argument.info.nullability,
            // an empty range and an unbounded side both yield `NULL`.
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-FUNCTIONS-TABLE
            Function::Lower(range) | Function::Upper(range) => range.info.nullability.missing(),

            // every aggregate except `count` yields `NULL` without input rows.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            Function::Min(_)
            | Function::Max(_)
            | Function::JsonAgg(_)
            | Function::JsonObjectAgg { .. }
            | Function::ArrayAgg { .. } => Self::Nullable,
            // a missing key, index, or path yields `NULL`, and the text forms turn JSON `null` into
            // `NULL`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/jsonfuncs.c
            Function::JsonExtract(..)
            | Function::JsonExtractPath(_)
            | Function::JsonExtractText(_)
            | Function::JsonExtractAsText(..)
            | Function::JsonPathQueryFirst(..) => Self::Nullable,
            // `substring(<string> FROM <pattern>)` yields `NULL` without a match.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-SUBSTRING
            Function::Substring { .. } => Self::Nullable,
            // yield one row per element, and a `NULL` element or JSON `null` yields `NULL`.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/jsonfuncs.c
            Function::Unnest(_) | Function::JsonArrayElementsText(_) => Self::Nullable,

            // yield one row per element or pair, never `NULL`. in a select list beside a
            // set-returning function that yields more rows, Postgres fills the missing rows with
            // `NULL`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            // - https://www.postgresql.org/docs/current/xfunc-sql.html#XFUNC-SQL-FUNCTIONS-RETURNING-SET
            Function::JsonArrayElements(_) | Function::JsonEach(_) => Self::Nullable,
        }
    }

    /// Nullability of `statement` as a scalar subquery.
    pub(crate) fn of_scalar_subquery(statement: &SelectStatement) -> Self {
        // a subquery returning no rows yields `NULL`.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-SCALAR-SUBQUERIES
        output_column(statement).map_or(Self::Nullable, |column| column.info.nullability.missing())
    }

    /// Nullability of an expression of `kind`, read from its operands.
    ///
    /// A column reference and a parameter hold no nullability and yield [`Self::Nullable`].
    #[expect(
        clippy::match_same_arms,
        reason = "the arms with a comment state the grounds of their own answer"
    )]
    pub(crate) fn of(kind: &ExpressionKind) -> Self {
        match kind {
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
            ExpressionKind::Grouped(inner) | ExpressionKind::Collate(inner, _) => {
                inner.info.nullability
            }
            ExpressionKind::Cast(inner, target) => Self::of_cast(inner, target),
            ExpressionKind::ColumnReference(_) | ExpressionKind::Parameter(_) => Self::Nullable,
            // an aggregate yields over an empty frame what it yields without input rows.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            ExpressionKind::Window(function, _) => function.info.nullability,
            // a subscript outside the array bounds yields `NULL`.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArrayElement { .. } => Self::Nullable,
            // a slice is `NULL` only if the array or a bound is `NULL`, and one outside the array
            // bounds is the empty array.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArraySlice { expr, lower, upper } => expr
                .info
                .nullability
                .propagate(lower.info.nullability)
                .propagate(upper.info.nullability),
            // `IS NULL` holds for a row whose fields are all `NULL`.
            // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
            ExpressionKind::Row(_) => Self::Nullable,
            // `EXISTS` yields `TRUE` or `FALSE` for every subquery.
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-EXISTS
            ExpressionKind::Exists(_) => Self::NonNull,
            // transpile to `starts_with`, `right`, `length`, `strpos`, `=`, and `>`, which are all
            // strict.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/catalog/pg_proc.dat
            ExpressionKind::StartsWith(left, right)
            | ExpressionKind::EndsWith(left, right)
            | ExpressionKind::ContainsSegment(left, right) => {
                left.info.nullability.propagate(right.info.nullability)
            }
            // a field of a non-null row can be `NULL`.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#FIELD-SELECTION
            ExpressionKind::FieldAccess { expr, field: _ } => expr.info.nullability.missing(),
            ExpressionKind::Select(statement) => Self::of_scalar_subquery(statement),
        }
    }

    /// Nullability of a strict operation (`NULL` if either operand is `NULL`).
    #[inline]
    #[must_use]
    pub const fn propagate(self, other: Self) -> Self {
        match (self, other) {
            (Self::Null, _) | (_, Self::Null) => Self::Null,
            (Self::Nullable, _) | (_, Self::Nullable) => Self::Nullable,
            (Self::NonNull, Self::NonNull) => Self::NonNull,
        }
    }

    /// Nullability of `COALESCE(<self>, <fallback>)`.
    #[inline]
    #[must_use]
    pub const fn coalesce(self, fallback: Self) -> Self {
        match (self, fallback) {
            (Self::NonNull, _) | (_, Self::NonNull) => Self::NonNull,
            (Self::Null, Self::Null) => Self::Null,
            (Self::Nullable | Self::Null, Self::Nullable) | (Self::Nullable, Self::Null) => {
                Self::Nullable
            }
        }
    }

    /// Least upper bound of `self` and `other`.
    ///
    /// Applies to expressions that pick one operand (such as `CASE`) as well as `AND` and `OR`,
    /// where `NULL AND FALSE` is `FALSE` while `NULL AND TRUE` is `NULL`.
    #[inline]
    #[must_use]
    pub const fn join(self, other: Self) -> Self {
        match (self, other) {
            (Self::NonNull, Self::NonNull) => Self::NonNull,
            (Self::Null, Self::Null) => Self::Null,
            (Self::NonNull | Self::Nullable | Self::Null, _) => Self::Nullable,
        }
    }

    /// Greatest lower bound of `self` and `other`, or `self` if they conflict.
    ///
    /// Combines two nullability facts about the same expression. [`Self::NonNull`] and
    /// [`Self::Null`] have no common lower bound. In that case `self` is kept.
    #[inline]
    #[must_use]
    pub const fn meet(self, other: Self) -> Self {
        match (self, other) {
            (Self::Nullable, other) => other,
            (Self::NonNull | Self::Null, _) => self,
        }
    }

    /// Returns `true` if the expression can evaluate to `NULL`.
    #[inline]
    #[must_use]
    pub const fn is_nullable(self) -> bool {
        matches!(self, Self::Nullable | Self::Null)
    }
}

impl From<Nullability> for ExpressionNullability {
    #[inline]
    fn from(nullability: Nullability) -> Self {
        match nullability {
            Nullability::NonNull => Self::NonNull,
            Nullability::Nullable => Self::Nullable,
        }
    }
}
