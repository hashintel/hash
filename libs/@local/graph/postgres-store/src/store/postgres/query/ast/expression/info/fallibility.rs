use core::ops::ControlFlow;

use super::conversion::{
    has_dimensions, is_infallible_argument, is_infallible_cast, is_infallible_union,
};
use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, CatalogType, Expression, ExpressionKind, ExpressionType,
    Function, Parameter, PostgresType, QuantifiedExpression, QuantifiedOperand, QuantifiedOperator,
    SelectClause, UnaryExpression, UnaryOperator, VariadicExpression, VariadicOperator, Visitor,
    ast::visit,
};

/// Whether evaluating an [`Expression`] can raise an error.
///
/// Covers the expression and everything inside it, and is conservative:
/// [`Self::Infallible`] holds only when the syntax and the operand types rule an error out.
///
/// Assumes a well-formed statement. Plan-time errors such as a missing operator for the operand
/// types do not count.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionFallibility {
    /// Evaluation never raises an error.
    Infallible,
    /// Evaluation can raise an error.
    Fallible,
}

/// Reports whether evaluating the node of `kind` itself can raise an error.
///
/// Leaves functions and operators to the `visit_*` method of [`FallibilityVisitor`] that visits
/// them.
#[expect(
    clippy::match_same_arms,
    reason = "every arm states the grounds of its own answer"
)]
fn is_fallible(kind: &ExpressionKind) -> bool {
    match kind {
        // scalar subqueries error when returning more than one row; stop conservatively without
        // inspecting the query.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-SCALAR-SUBQUERIES
        ExpressionKind::Select(_) => true,

        // `EXISTS` always returns `TRUE` or `FALSE`; `FallibilityVisitor` descends into the
        // subquery to check its fallibility.
        // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-EXISTS
        ExpressionKind::Exists(_) => false,

        // window calls only error inside their function, arguments, or window definition, which
        // the walk visits.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
        ExpressionKind::Window(..) => false,

        ExpressionKind::Cast(inner, target) => !is_infallible_cast(inner, target),

        // columns and constants just read values the statement already has.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-EXPRESSIONS-COLUMN-REFS
        ExpressionKind::ColumnReference(_) | ExpressionKind::Constant(_) => false,

        // a parameter arrives as its declared type, but a `vector` dimension is checked
        // against the bound value.
        // - https://www.postgresql.org/docs/current/sql-prepare.html
        // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
        ExpressionKind::Parameter(Parameter { index: _, r#type }) => has_dimensions(r#type),

        // handled by `visit_function`, `visit_unary_expression`, `visit_binary_expression`, and
        // `visit_quantified_expression`.
        ExpressionKind::Function(_)
        | ExpressionKind::Unary(_)
        | ExpressionKind::Binary(_)
        | ExpressionKind::Quantified(_) => false,

        // `AND` and `OR` accept any combination of `TRUE`, `FALSE`, and `NULL`.
        // - https://www.postgresql.org/docs/current/functions-logical.html
        ExpressionKind::Variadic(VariadicExpression {
            op: VariadicOperator::And | VariadicOperator::Or,
            ..
        }) => false,

        // `CASE` evaluates to the first matching arm, `ELSE`, or `NULL`, converted to the
        // common type of its results.
        // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-CASE
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        ExpressionKind::CaseWhen {
            conditions,
            else_result,
        } => {
            let results = conditions
                .iter()
                .map(|(_, result)| result)
                .chain(else_result.as_deref());

            !is_infallible_union(results)
        }

        // parentheses and `COLLATE` just forward their operand's value.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
        ExpressionKind::Grouped(_) | ExpressionKind::Collate(..) => false,

        // row constructors accept any values and field access works on any row.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ROW-CONSTRUCTORS
        // - https://www.postgresql.org/docs/current/sql-expressions.html#FIELD-SELECTION
        ExpressionKind::Row(_) | ExpressionKind::FieldAccess { .. } => false,

        // out-of-bounds subscripts return `NULL`.
        // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
        ExpressionKind::ArrayElement { .. } => false,

        // out-of-bounds slices return an empty array, but a bound of another integer type is
        // converted to `int4`, which overflows.
        // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
        ExpressionKind::ArraySlice { lower, upper, .. } => {
            let is_int4 = |bound: &Expression| {
                bound.is_sql_unknown() || bound.info.r#type == ExpressionType::Int4
            };

            !(is_int4(lower) && is_int4(upper))
        }

        // transpile to `starts_with`, `right`, `length`, and `strpos`, which accept any string.
        // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
        ExpressionKind::StartsWith(..)
        | ExpressionKind::EndsWith(..)
        | ExpressionKind::ContainsSegment(..) => false,
    }
}

#[expect(
    clippy::match_same_arms,
    reason = "every arm states the grounds of its own answer"
)]
const fn is_fallible_unary(unary: &UnaryExpression) -> bool {
    match unary.op {
        // `-x` overflows on `i32::MIN` and `i64::MIN`.
        // - https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-INT
        UnaryOperator::Negate => true,

        // `NOT` accepts `TRUE`, `FALSE`, and `NULL`.
        // - https://www.postgresql.org/docs/current/functions-logical.html
        UnaryOperator::Not => false,

        // `IS NULL` and `IS NOT FALSE` return `TRUE` or `FALSE` for every value, including
        // `NULL`.
        // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
        UnaryOperator::IsNull | UnaryOperator::IsNotFalse => false,

        // `~` inverts all bits of an integer or bit string without changing its type.
        // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-OP-TABLE
        // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-OP-TABLE
        UnaryOperator::BitwiseNot => false,
    }
}

#[expect(
    clippy::match_same_arms,
    reason = "every arm states the grounds of its own answer"
)]
fn is_fallible_binary(binary: &BinaryExpression) -> bool {
    let is_integer = |operand: &Expression| operand.info.r#type.is_integer();
    // an array operator compares the elements of its operands.
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/arrayfuncs.c
    let compares_records = |operand: &Expression| {
        let r#type = &operand.info.r#type;

        r#type.is_row() || r#type.element().is_some_and(ExpressionType::is_row)
    };

    // Postgres converts each operand to the argument type of the resolved operator, such as
    // `numeric` to `float8` in `numeric = float8`, which overflows.
    // - https://www.postgresql.org/docs/current/typeconv-oper.html
    if let Some(operator) = binary.operator
        && !(is_infallible_argument(&binary.left, operator.left_argument)
            && is_infallible_argument(&binary.right, operator.right_argument))
    {
        return true;
    }

    match binary.op {
        // comparisons accept any two values of a comparable type, returning `NULL` if either is
        // `NULL`. operands of unknown type hide the conversion between them, and `record`
        // comparison errors on fields of dissimilar types.
        // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-OP-TABLE
        // - https://www.postgresql.org/docs/current/functions-comparisons.html#COMPOSITE-TYPE-COMPARISON
        BinaryOperator::Equal
        | BinaryOperator::NotEqual
        | BinaryOperator::Greater
        | BinaryOperator::GreaterOrEqual
        | BinaryOperator::Less
        | BinaryOperator::LessOrEqual => {
            binary.operator.is_none()
                || compares_records(&binary.left)
                || compares_records(&binary.right)
        }

        // `->` and `->>` return `NULL` instead of erroring on missing keys or indices.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
        BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText => false,

        // `||` accepts any pair of `text` or `jsonb` values, but errors on arrays of
        // incompatible dimensions; operands of unknown type are treated conservatively.
        // `vector || vector` errors on a result past 16,000 dimensions, which does not count.
        // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
        // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-SQL
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSONB-OP-TABLE
        // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-OPERATORS-TABLE
        BinaryOperator::Concatenate => {
            let is_array_or_unknown = |operand: &Expression| {
                matches!(
                    operand.info.r#type,
                    ExpressionType::Array(_)
                        | ExpressionType::Unknown
                        | ExpressionType::Untyped { .. }
                )
            };

            is_array_or_unknown(&binary.left) || is_array_or_unknown(&binary.right)
        }

        // `@>` and `&&` accept any two arrays, ranges, or `jsonb` values, and compare the elements
        // of arrays, where `record` comparison errors on fields of dissimilar types.
        // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-OPERATORS-TABLE
        // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-OPERATORS-TABLE
        // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-CONTAINMENT
        BinaryOperator::Contains | BinaryOperator::Overlap => {
            compares_records(&binary.left) || compares_records(&binary.right)
        }

        // `&` and `|` accept any two integers, but error on bit strings of mismatched length.
        // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-OP-TABLE
        // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-OP-TABLE
        BinaryOperator::BitwiseAnd | BinaryOperator::BitwiseOr => {
            !(is_integer(&binary.left) && is_integer(&binary.right))
        }

        // arithmetic can overflow, and division/modulo error on zero divisors.
        // - https://www.postgresql.org/docs/current/datatype-numeric.html
        BinaryOperator::Add
        | BinaryOperator::Subtract
        | BinaryOperator::Multiply
        | BinaryOperator::Divide
        | BinaryOperator::Modulo => true,

        // `~` errors on invalid regular expressions.
        // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
        BinaryOperator::RegexMatch => true,

        // pgvector's `<~>` errors on bit strings of mismatched length.
        // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/bitvec.c
        BinaryOperator::HammingDistance => true,
    }
}

#[expect(
    clippy::match_same_arms,
    reason = "every arm states the grounds of its own answer"
)]
fn is_fallible_quantified(quantified: &QuantifiedExpression) -> bool {
    let array = match &quantified.right {
        QuantifiedOperand::Array(array) => array,

        // a subquery is compared row by row, converting either side as a comparison does;
        // treated conservatively.
        // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
        QuantifiedOperand::Subquery(_) => return true,
    };

    // operands of unknown type hide the conversion between them.
    let Some(operator) = quantified.operator else {
        return true;
    };

    // Postgres converts the left operand to the left argument type of the resolved operator
    // and the array to an array of its right argument type.
    // - https://www.postgresql.org/docs/current/typeconv-oper.html
    let elements = CatalogType {
        scalar: operator.right_argument.scalar,
        array: true,
    };
    if !(is_infallible_argument(&quantified.left, operator.left_argument)
        && is_infallible_argument(array, elements))
    {
        return true;
    }

    match quantified.op {
        // comparisons accept any two values of a comparable type. `ANY` and `ALL` compare
        // against each element, returning `FALSE` or `TRUE` for an empty array and `NULL` for a
        // `NULL` array. `record` comparison errors on fields of dissimilar types.
        // - https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME
        // - https://www.postgresql.org/docs/current/functions-comparisons.html#COMPOSITE-TYPE-COMPARISON
        QuantifiedOperator::Equal
        | QuantifiedOperator::NotEqual
        | QuantifiedOperator::Greater
        | QuantifiedOperator::GreaterOrEqual
        | QuantifiedOperator::Less
        | QuantifiedOperator::LessOrEqual => {
            quantified.left.info.r#type.is_row()
                || array
                    .info
                    .r#type
                    .element()
                    .is_some_and(ExpressionType::is_row)
        }

        // `~` errors on invalid regular expressions.
        // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
        QuantifiedOperator::RegexMatch => true,

        // `@>` and `&&` are treated conservatively.
        QuantifiedOperator::Contains | QuantifiedOperator::Overlap => true,
    }
}

#[expect(
    clippy::match_same_arms,
    reason = "every arm states the grounds of its own answer"
)]
fn is_fallible_function(function: &Function) -> bool {
    match function {
        // `#>>`, `->>`, `->`, and `jsonb_extract_path` return `NULL` on missing keys, elements,
        // or paths.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
        Function::JsonExtractText(_)
        | Function::JsonExtractAsText(..)
        | Function::JsonExtract(..)
        | Function::JsonExtractPath(_) => false,

        // `jsonb_contains` (`@>`) and `jsonb_typeof` accept any `jsonb` values.
        // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-CONTAINMENT
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
        Function::JsonContains(..) | Function::JsonTypeof(_) => false,

        // `to_jsonb` and `jsonb_build_array` accept any SQL value.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
        Function::ToJson(_) | Function::JsonBuildArray(_) => false,

        // `COALESCE` returns its first non-null argument, or `NULL`, converted to the common
        // type of its arguments.
        // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-COALESCE-NVL-IFNULL
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        Function::Coalesce(primary, fallback) => !is_infallible_union([&**primary, &**fallback]),

        // `lower`/`upper` return `NULL` for empty or unbounded ranges; `_inc`/`_inf` accept any
        // range.
        // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-FUNCTIONS-TABLE
        Function::Lower(_)
        | Function::Upper(_)
        | Function::LowerInc(_)
        | Function::UpperInc(_)
        | Function::LowerInf(_)
        | Function::UpperInf(_) => false,

        // `floor` passes `NaN` and infinities through unchanged. rounding a negative `numeric`
        // down can add a digit and overflow, and an argument of unknown type may be `numeric`.
        // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
        // - https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-NUMERIC-DECIMAL
        Function::Floor(argument) => !argument.info.r#type.is_limited_precision(),

        // `trunc` passes `NaN` and infinities through unchanged and never overflows.
        // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
        Function::Trunc(_) => false,

        // `pg_input_is_valid` returns `FALSE` on invalid input for built-in types (soft
        // errors); pgvector's `vector` input function errors instead.
        // - https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-VALIDITY
        // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
        Function::PgInputIsValid(_, target) => {
            let mut element = target;
            while let PostgresType::Array(inner) = element {
                element = inner;
            }

            matches!(element, PostgresType::Vector { .. })
        }

        // `md5`, `btrim`, `char_length`, and `string_to_array` accept any string; `concat_ws`
        // accepts any types and skips `NULL`s.
        // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
        Function::Md5(_)
        | Function::Btrim(_)
        | Function::CharLength(_)
        | Function::ConcatWs { .. }
        | Function::StringToArray(..) => false,

        // `now()` takes no arguments and returns transaction start time.
        // - https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT
        Function::Now => false,

        // `ARRAY[...]` errors if nested arrays have mismatched dimensions or exceed six
        // dimensions; known non-array elements are safe. the trailing `::<type>[]` casts every
        // element.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ARRAY-CONSTRUCTORS
        // - https://github.com/postgres/postgres/blob/REL_18_1/src/include/c.h
        Function::ArrayLiteral {
            elements,
            element_type,
        } => {
            let is_scalar = |element: &Expression| {
                !matches!(
                    element.info.r#type,
                    ExpressionType::Array(_) | ExpressionType::Unknown
                )
            };

            let is_rectangular = match &**elements {
                [] => true,
                [element] => is_scalar(element),
                elements => {
                    !matches!(element_type, PostgresType::Array(_))
                        && elements
                            .iter()
                            .all(|element| is_scalar(element) && !element.is_sql_unknown())
                }
            };

            let casts_infallibly = elements
                .iter()
                .all(|element| is_infallible_cast(element, element_type));

            !(is_rectangular && casts_infallibly)
        }

        // `min`, `max`, `count`, and `jsonb_agg` accept any set of rows, including empty sets.
        // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
        Function::Min(_) | Function::Max(_) | Function::Count(_) | Function::JsonAgg(_) => false,

        // `array_agg` errors on arrays of mismatched dimensions; `jsonb_object_agg` errors on
        // `NULL` keys.
        // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
        Function::ArrayAgg { .. } | Function::JsonObjectAgg { .. } => true,

        // `row_number()` takes no arguments and numbers each row in its partition.
        // - https://www.postgresql.org/docs/current/functions-window.html#FUNCTIONS-WINDOW-TABLE
        Function::RowNumber => false,

        // `unnest` accepts any array, returning zero rows for an empty array or `NULL`.
        // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
        Function::Unnest(_) => false,

        // `jsonb_array_elements` and `jsonb_array_elements_text` error on non-arrays;
        // `jsonb_each` errors on non-objects.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
        Function::JsonArrayElements(_)
        | Function::JsonArrayElementsText(_)
        | Function::JsonEach(_) => true,

        // `jsonb_set` errors on JSON scalars or `NULL` path elements.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
        Function::JsonSet { .. } => true,

        // `jsonb_build_object` errors on `NULL`, array, composite, or JSON keys.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
        Function::JsonBuildObject(_) => true,

        // `json_scalar` is not known to error, but treated conservatively.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
        Function::JsonScalar(_) => true,

        // `jsonb_path_query_*` error on strict-mode failures because silent mode is not
        // enabled.
        // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-SQLJSON-STRICT-AND-LAX-MODES
        Function::JsonPathQueryFirst(..) | Function::JsonPathQueryArray(..) => true,

        // transpiles to `(extract(epoch from <expr>) * 1000)::int8`, which errors on infinite
        // timestamps.
        // - https://www.postgresql.org/docs/current/datatype-datetime.html#DATATYPE-DATETIME-SPECIAL-VALUES
        Function::ExtractEpochMs(_) => true,

        // `array_positions` errors on multi-dimensional arrays.
        // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
        Function::ArrayPositions(..) => true,

        // `ln` errors on zero and negative inputs.
        // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
        Function::Ln(_) => true,

        // `substring(<string> FROM <pattern>)` with a `text` pattern errors on invalid regexes;
        // integer starts are treated conservatively.
        // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
        Function::Substring { .. } => true,

        // `regexp_replace` errors on invalid regular expressions.
        // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
        Function::RegexpReplace { .. } => true,

        // pgvector's `subvector` errors on out-of-range slices and `l2_normalize` can overflow;
        // `binary_quantize` is treated conservatively.
        // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
        Function::BinaryQuantize(_) | Function::L2Normalize(_) | Function::Subvector { .. } => true,
    }
}

/// Visitor that breaks on the first node or operand that can raise an error.
///
/// Stops at every operand instead of walking into it. It does walk the statement of a subquery,
/// whose clauses carry no fallibility of their own, down to the expressions inside.
struct FallibilityVisitor;

impl FallibilityVisitor {
    const fn check(is_fallible: bool) -> ControlFlow<()> {
        if is_fallible {
            ControlFlow::Break(())
        } else {
            ControlFlow::Continue(())
        }
    }
}

impl<'ast> Visitor<'ast> for FallibilityVisitor {
    type Result = ControlFlow<()>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        // we do not descend further here, on purpose, otherwise we would defeat the point of us
        // tracking the fallibility of an expression.
        match expression.info.fallible {
            ExpressionFallibility::Infallible => ControlFlow::Continue(()),
            ExpressionFallibility::Fallible => ControlFlow::Break(()),
        }
    }

    fn visit_select_clause(&mut self, select_clause: &'ast SelectClause) -> Self::Result {
        // a set operation converts the columns of both sides to a common type; treated
        // conservatively.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        Self::check(matches!(select_clause, SelectClause::SetOperation { .. }))?;

        visit::r#ref::walk_select_clause(self, select_clause)
    }

    fn visit_unary_expression(&mut self, unary: &'ast UnaryExpression) -> Self::Result {
        Self::check(is_fallible_unary(unary))?;

        visit::r#ref::walk_unary_expression(self, unary)
    }

    fn visit_binary_expression(&mut self, binary: &'ast BinaryExpression) -> Self::Result {
        Self::check(is_fallible_binary(binary))?;

        visit::r#ref::walk_binary_expression(self, binary)
    }

    fn visit_quantified_expression(
        &mut self,
        quantified: &'ast QuantifiedExpression,
    ) -> Self::Result {
        Self::check(is_fallible_quantified(quantified))?;

        visit::r#ref::walk_quantified_expression(self, quantified)
    }

    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        Self::check(is_fallible_function(function))?;

        visit::r#ref::walk_function(self, function)
    }
}

impl ExpressionFallibility {
    /// Fallibility of an expression of `kind`, joined with the fallibility of its operands.
    pub(crate) fn of(kind: &ExpressionKind) -> Self {
        if is_fallible(kind) {
            return Self::Fallible;
        }

        match visit::r#ref::walk_expression_kind(&mut FallibilityVisitor, kind) {
            ControlFlow::Continue(()) => Self::Infallible,
            ControlFlow::Break(()) => Self::Fallible,
        }
    }
}
