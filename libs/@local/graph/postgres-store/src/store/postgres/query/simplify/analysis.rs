//! Expression analyses that decide which rewrites are sound.

use core::ops::ControlFlow;

use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, CatalogType, ColumnReference, Constant, Expression,
    ExpressionKind, ExpressionNullability, ExpressionType, FromItem, Function, FunctionKind,
    Parameter, PostgresType, QuantifiedExpression, QuantifiedOperand, ScalarType, SelectClause,
    SelectStatement, TableSample, TextLiteral, UnaryExpression, UnaryOperator, VariadicExpression,
    VariadicOperator, Visitor, Volatility, ast::expression::derive::result_type, visit,
};

const JSON_NULL_TEXT: TextLiteral = TextLiteral::new("null").expect("should not contain NUL");

/// Reports whether casting any `source` value to `target` cannot raise an error.
fn is_infallible_conversion(source: &ExpressionType, target: &PostgresType) -> bool {
    // every type can cast to `text` (falling back to its output function).
    // - https://www.postgresql.org/docs/current/sql-createcast.html#SQL-CREATECAST-NOTES
    let is_text_target = *target == PostgresType::Text;
    // casting to the operand's own type is a no-op.
    // - https://www.postgresql.org/docs/current/sql-createcast.html#SQL-CREATECAST-NOTES
    let is_own_type = source.to_postgres_type().as_ref() == Some(target);
    // integers fit every wider numeric type, `float8` fits `numeric` (which holds `NaN` and both
    // infinities), and `bool` <-> `int4` converts every value.
    // - https://www.postgresql.org/docs/current/datatype-numeric.html
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/int.c
    let is_total_conversion = matches!(
        (source, target),
        (
            ExpressionType::Int4,
            PostgresType::Int8 | PostgresType::Float8 | PostgresType::Numeric | PostgresType::Bool
        ) | (
            ExpressionType::Int8,
            PostgresType::Float8 | PostgresType::Numeric
        ) | (ExpressionType::Float8, PostgresType::Numeric)
            | (ExpressionType::Bool, PostgresType::Int4)
    );
    // array casts convert element by element, keeping dimensions and `NULL` elements.
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_coerce.c
    let is_elementwise = matches!(
        (source, target),
        (ExpressionType::Array(source), PostgresType::Array(target))
            if is_infallible_conversion(source, target)
    );

    // any of those always succeeds.
    is_text_target || is_own_type || is_total_conversion || is_elementwise
}

const fn has_dimensions(mut target: &PostgresType) -> bool {
    while let PostgresType::Array(element) = target {
        target = element;
    }

    matches!(
        target,
        PostgresType::Vector {
            dimensions: Some(_)
        }
    )
}

/// Reports whether casting `operand` to `target` is guaranteed not to raise an error.
fn is_infallible_cast(operand: &Expression, target: &PostgresType) -> bool {
    // `NULL` casts always yield `NULL`.
    // - ISO/IEC 9075:1992, 6.10 <cast specification>, General Rule 2 a
    let is_null = operand.is_null_constant();

    is_null || is_infallible_conversion(&operand.info.r#type, target)
}

/// Reports whether passing `operand` to an operator that takes `argument` cannot raise an error.
fn is_infallible_argument(operand: &Expression, argument: CatalogType) -> bool {
    let r#type = &operand.info.r#type;

    // an untyped `NULL` takes the argument type.
    // - https://www.postgresql.org/docs/current/typeconv-oper.html
    let is_untyped = operand.is_sql_unknown();

    // the type is passed as-is if it matches the argument type.
    let is_argument_type = r#type.to_catalog_type() == Some(argument);

    // a composite value is passed as `record` unchanged.
    // - https://www.postgresql.org/docs/current/datatype-pseudo.html
    let is_record = argument.scalar == ScalarType::Record
        && !argument.array
        && matches!(
            r#type,
            ExpressionType::Row(_) | ExpressionType::Continuation
        );

    // Postgres converts every other operand to the argument type first.
    // - https://www.postgresql.org/docs/current/typeconv-oper.html
    let converts = ExpressionType::from(argument)
        .to_postgres_type()
        .is_some_and(|target| is_infallible_conversion(r#type, &target));

    is_untyped || is_argument_type || is_record || converts
}

/// Reports whether converting every branch to their common type cannot raise an error.
///
/// `CASE` and `COALESCE` convert each result to the type [`result_type`] resolves.
fn is_infallible_union<'branch>(
    branches: impl IntoIterator<Item = &'branch Expression, IntoIter: Clone>,
) -> bool {
    let mut typed = branches
        .into_iter()
        .filter(|branch| !branch.is_sql_unknown());

    // a single typed branch decides the type and is not converted.
    if typed.clone().nth(1).is_none() {
        return true;
    }

    let common = result_type(typed.clone());

    // branches of unknown type hide the conversion between them.
    if common == ExpressionType::Unknown {
        return false;
    }

    typed.all(|branch| {
        branch.info.r#type == common
            || common
                .to_postgres_type()
                .is_some_and(|target| is_infallible_conversion(&branch.info.r#type, &target))
    })
}

/// Visitor that stops at the first node whose evaluation can raise an error.
///
/// Assumes the statement is well-formed. Plan-time errors such as missing operators for operand
/// types are outside this check.
struct QueryTotalityVisitor;

impl<'ast> Visitor<'ast> for QueryTotalityVisitor {
    type Result = ControlFlow<()>;

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        match &expression.kind {
            // scalar subqueries error when returning more than one row; stop conservatively without
            // inspecting the query.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-SCALAR-SUBQUERIES
            ExpressionKind::Select(_) => return ControlFlow::Break(()),

            // `EXISTS` always returns `TRUE` or `FALSE`; the walk still checks the inner subquery.
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-EXISTS
            ExpressionKind::Exists(_) => {}

            // window calls only error inside their function, arguments, or window definition, which
            // the walk visits.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            ExpressionKind::Window(..) => {}

            ExpressionKind::Cast(inner, target) => {
                if !is_infallible_cast(inner, target) {
                    return ControlFlow::Break(());
                }
            }

            // columns and constants just read values the statement already has.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-EXPRESSIONS-COLUMN-REFS
            ExpressionKind::ColumnReference(_) | ExpressionKind::Constant(_) => {}

            // a parameter arrives as its declared type, but a `vector` dimension is checked
            // against the bound value.
            // - https://www.postgresql.org/docs/current/sql-prepare.html
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
            ExpressionKind::Parameter(Parameter { index: _, r#type }) => {
                if has_dimensions(r#type) {
                    return ControlFlow::Break(());
                }
            }

            // handled by `visit_function`, `visit_unary_expression`, `visit_binary_expression`, and
            // `visit_quantified_expression`.
            ExpressionKind::Function(_)
            | ExpressionKind::Unary(_)
            | ExpressionKind::Binary(_)
            | ExpressionKind::Quantified(_) => {}

            // `AND` and `OR` accept any combination of `TRUE`, `FALSE`, and `NULL`.
            // - https://www.postgresql.org/docs/current/functions-logical.html
            ExpressionKind::Variadic(VariadicExpression {
                op: VariadicOperator::And | VariadicOperator::Or,
                ..
            }) => {}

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

                if !is_infallible_union(results) {
                    return ControlFlow::Break(());
                }
            }

            // parentheses and `COLLATE` just forward their operand's value.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
            ExpressionKind::Grouped(_) | ExpressionKind::Collate(..) => {}

            // row constructors accept any values and field access works on any row.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ROW-CONSTRUCTORS
            // - https://www.postgresql.org/docs/current/sql-expressions.html#FIELD-SELECTION
            ExpressionKind::Row(_) | ExpressionKind::FieldAccess { .. } => {}

            // out-of-bounds subscripts return `NULL`.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArrayElement { .. } => {}

            // out-of-bounds slices return an empty array, but a bound of another integer type is
            // converted to `int4`, which overflows.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArraySlice { lower, upper, .. } => {
                let is_int4 = |bound: &Expression| {
                    bound.is_sql_unknown() || bound.info.r#type == ExpressionType::Int4
                };

                if !(is_int4(lower) && is_int4(upper)) {
                    return ControlFlow::Break(());
                }
            }

            // transpile to `starts_with`, `right`, `length`, and `strpos`, which accept any string.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => {}
        }

        visit::r#ref::walk_expression(self, expression)
    }

    fn visit_select_clause(&mut self, select_clause: &'ast SelectClause) -> Self::Result {
        // a set operation converts the columns of both sides to a common type; treated
        // conservatively.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        if matches!(select_clause, SelectClause::SetOperation { .. }) {
            return ControlFlow::Break(());
        }

        visit::r#ref::walk_select_clause(self, select_clause)
    }

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_unary_expression(&mut self, unary: &'ast UnaryExpression) -> Self::Result {
        match unary.op {
            // `-x` overflows on `i32::MIN` and `i64::MIN`.
            // - https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-INT
            UnaryOperator::Negate => return ControlFlow::Break(()),

            // `NOT` accepts `TRUE`, `FALSE`, and `NULL`.
            // - https://www.postgresql.org/docs/current/functions-logical.html
            UnaryOperator::Not => {}

            // `IS NULL` and `IS NOT FALSE` return `TRUE` or `FALSE` for every value, including
            // `NULL`.
            // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse => {}

            // `~` inverts all bits of an integer or bit string without changing its type.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-OP-TABLE
            UnaryOperator::BitwiseNot => {}
        }

        visit::r#ref::walk_unary_expression(self, unary)
    }

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_binary_expression(&mut self, binary: &'ast BinaryExpression) -> Self::Result {
        let is_integer = |operand: &Expression| operand.info.r#type.is_integer();
        let is_row = |operand: &Expression| operand.info.r#type.is_row();

        // Postgres converts each operand to the argument type of the resolved operator, such as
        // `numeric` to `float8` in `numeric = float8`, which overflows.
        // - https://www.postgresql.org/docs/current/typeconv-oper.html
        if let Some(operator) = binary.operator
            && !(is_infallible_argument(&binary.left, operator.left_argument)
                && is_infallible_argument(&binary.right, operator.right_argument))
        {
            return ControlFlow::Break(());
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
                if binary.operator.is_none() || is_row(&binary.left) || is_row(&binary.right) {
                    return ControlFlow::Break(());
                }
            }

            // `->` and `->>` return `NULL` instead of erroring on missing keys or indices.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText => {}

            // `||` accepts any pair of `text` or `jsonb` values, but errors on arrays of
            // incompatible dimensions; operands of unknown type are treated conservatively.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-SQL
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSONB-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-OPERATORS-TABLE
            BinaryOperator::Concatenate => {
                let is_array_or_unknown = |operand: &Expression| {
                    matches!(
                        operand.info.r#type,
                        ExpressionType::Array(_)
                            | ExpressionType::Unknown
                            | ExpressionType::Untyped
                    )
                };

                if is_array_or_unknown(&binary.left) || is_array_or_unknown(&binary.right) {
                    return ControlFlow::Break(());
                }
            }

            // `@>` and `&&` accept any two arrays, ranges, or `jsonb` values.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-OPERATORS-TABLE
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-OPERATORS-TABLE
            // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-CONTAINMENT
            BinaryOperator::Contains | BinaryOperator::Overlap => {}

            // `&` and `|` accept any two integers, but error on bit strings of mismatched length.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-OP-TABLE
            BinaryOperator::BitwiseAnd | BinaryOperator::BitwiseOr => {
                if !(is_integer(&binary.left) && is_integer(&binary.right)) {
                    return ControlFlow::Break(());
                }
            }

            // arithmetic can overflow, and division/modulo error on zero divisors.
            // - https://www.postgresql.org/docs/current/datatype-numeric.html
            BinaryOperator::Add
            | BinaryOperator::Subtract
            | BinaryOperator::Multiply
            | BinaryOperator::Divide
            | BinaryOperator::Modulo => return ControlFlow::Break(()),

            // `~` errors on invalid regular expressions.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            BinaryOperator::RegexMatch => return ControlFlow::Break(()),

            // pgvector's `<~>` errors on bit strings of mismatched length.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/bitvec.c
            BinaryOperator::HammingDistance => return ControlFlow::Break(()),
        }

        visit::r#ref::walk_binary_expression(self, binary)
    }

    fn visit_quantified_expression(
        &mut self,
        quantified: &'ast QuantifiedExpression,
    ) -> Self::Result {
        let array = match &quantified.right {
            QuantifiedOperand::Array(array) => array,

            // a subquery is compared row by row, converting either side as a comparison does;
            // treated conservatively.
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
            QuantifiedOperand::Subquery(_) => return ControlFlow::Break(()),
        };

        // operands of unknown type hide the conversion between them.
        let Some(operator) = quantified.operator else {
            return ControlFlow::Break(());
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
            return ControlFlow::Break(());
        }

        match quantified.op {
            // comparisons accept any two values of a comparable type. `ANY` and `ALL` compare
            // against each element, returning `FALSE` or `TRUE` for an empty array and `NULL` for a
            // `NULL` array. `record` comparison errors on fields of dissimilar types.
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#COMPOSITE-TYPE-COMPARISON
            BinaryOperator::Equal
            | BinaryOperator::NotEqual
            | BinaryOperator::Greater
            | BinaryOperator::GreaterOrEqual
            | BinaryOperator::Less
            | BinaryOperator::LessOrEqual => {
                if quantified.left.info.r#type.is_row()
                    || array
                        .info
                        .r#type
                        .element()
                        .is_some_and(ExpressionType::is_row)
                {
                    return ControlFlow::Break(());
                }
            }

            // every other operator is treated conservatively.
            BinaryOperator::RegexMatch
            | BinaryOperator::Add
            | BinaryOperator::Subtract
            | BinaryOperator::Multiply
            | BinaryOperator::Divide
            | BinaryOperator::Modulo
            | BinaryOperator::BitwiseAnd
            | BinaryOperator::BitwiseOr
            | BinaryOperator::JsonAccess
            | BinaryOperator::JsonAccessAsText
            | BinaryOperator::Concatenate
            | BinaryOperator::Contains
            | BinaryOperator::Overlap
            | BinaryOperator::HammingDistance => return ControlFlow::Break(()),
        }

        visit::r#ref::walk_quantified_expression(self, quantified)
    }

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        match function {
            // `#>>`, `->>`, `->`, and `jsonb_extract_path` return `NULL` on missing keys, elements,
            // or paths.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            Function::JsonExtractText(_)
            | Function::JsonExtractAsText(..)
            | Function::JsonExtract(..)
            | Function::JsonExtractPath(_) => {}

            // `jsonb_contains` (`@>`) and `jsonb_typeof` accept any `jsonb` values.
            // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-CONTAINMENT
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonContains(..) | Function::JsonTypeof(_) => {}

            // `to_jsonb` and `jsonb_build_array` accept any SQL value.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::ToJson(_) | Function::JsonBuildArray(_) => {}

            // `COALESCE` returns its first non-null argument, or `NULL`, converted to the common
            // type of its arguments.
            // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-COALESCE-NVL-IFNULL
            // - https://www.postgresql.org/docs/current/typeconv-union-case.html
            Function::Coalesce(primary, fallback) => {
                if !is_infallible_union([&**primary, &**fallback]) {
                    return ControlFlow::Break(());
                }
            }

            // `lower`/`upper` return `NULL` for empty or unbounded ranges; `_inc`/`_inf` accept any
            // range.
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-FUNCTIONS-TABLE
            Function::Lower(_)
            | Function::Upper(_)
            | Function::LowerInc(_)
            | Function::UpperInc(_)
            | Function::LowerInf(_)
            | Function::UpperInf(_) => {}

            // `floor` passes `NaN` and infinities through unchanged. rounding a negative `numeric`
            // down can add a digit and overflow, and an argument of unknown type may be `numeric`.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
            // - https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-NUMERIC-DECIMAL
            Function::Floor(argument) => {
                if !argument.info.r#type.is_limited_precision() {
                    return ControlFlow::Break(());
                }
            }

            // `trunc` passes `NaN` and infinities through unchanged and never overflows.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
            Function::Trunc(_) => {}

            // `pg_input_is_valid` returns `FALSE` on invalid input for built-in types (soft
            // errors); pgvector's `vector` input function errors instead.
            // - https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-VALIDITY
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
            Function::PgInputIsValid(_, target) => {
                let mut element = target;
                while let PostgresType::Array(inner) = element {
                    element = inner;
                }

                if matches!(element, PostgresType::Vector { .. }) {
                    return ControlFlow::Break(());
                }
            }

            // `md5`, `btrim`, `char_length`, and `string_to_array` accept any string; `concat_ws`
            // accepts any types and skips `NULL`s.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            Function::Md5(_)
            | Function::Btrim(_)
            | Function::CharLength(_)
            | Function::ConcatWs { .. }
            | Function::StringToArray(..) => {}

            // `now()` takes no arguments and returns transaction start time.
            // - https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT
            Function::Now => {}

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

                if !(is_rectangular && casts_infallibly) {
                    return ControlFlow::Break(());
                }
            }

            // `min`, `max`, `count`, and `jsonb_agg` accept any set of rows, including empty sets.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            Function::Min(_) | Function::Max(_) | Function::Count(_) | Function::JsonAgg(_) => {}

            // `array_agg` errors on arrays of mismatched dimensions; `jsonb_object_agg` errors on
            // `NULL` keys.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            Function::ArrayAgg { .. } | Function::JsonObjectAgg { .. } => {
                return ControlFlow::Break(());
            }

            // `row_number()` takes no arguments and numbers each row in its partition.
            // - https://www.postgresql.org/docs/current/functions-window.html#FUNCTIONS-WINDOW-TABLE
            Function::RowNumber => {}

            // `unnest` accepts any array, returning zero rows for an empty array or `NULL`.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            Function::Unnest(_) => {}

            // `jsonb_array_elements` and `jsonb_array_elements_text` error on non-arrays;
            // `jsonb_each` errors on non-objects.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonArrayElements(_)
            | Function::JsonArrayElementsText(_)
            | Function::JsonEach(_) => return ControlFlow::Break(()),

            // `jsonb_set` errors on JSON scalars or `NULL` path elements.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonSet { .. } => return ControlFlow::Break(()),

            // `jsonb_build_object` errors on `NULL`, array, composite, or JSON keys.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::JsonBuildObject(_) => return ControlFlow::Break(()),

            // `json_scalar` is not known to error, but treated conservatively.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::JsonScalar(_) => return ControlFlow::Break(()),

            // `jsonb_path_query_*` error on strict-mode failures because silent mode is not
            // enabled.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-SQLJSON-STRICT-AND-LAX-MODES
            Function::JsonPathQueryFirst(..) | Function::JsonPathQueryArray(..) => {
                return ControlFlow::Break(());
            }

            // transpiles to `(extract(epoch from <expr>) * 1000)::int8`, which errors on infinite
            // timestamps.
            // - https://www.postgresql.org/docs/current/datatype-datetime.html#DATATYPE-DATETIME-SPECIAL-VALUES
            Function::ExtractEpochMs(_) => return ControlFlow::Break(()),

            // `array_positions` errors on multi-dimensional arrays.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            Function::ArrayPositions(..) => return ControlFlow::Break(()),

            // `ln` errors on zero and negative inputs.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
            Function::Ln(_) => return ControlFlow::Break(()),

            // `substring(<string> FROM <pattern>)` with a `text` pattern errors on invalid regexes;
            // integer starts are treated conservatively.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            Function::Substring { .. } => return ControlFlow::Break(()),

            // `regexp_replace` errors on invalid regular expressions.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            Function::RegexpReplace { .. } => return ControlFlow::Break(()),

            // pgvector's `subvector` errors on out-of-range slices and `l2_normalize` can overflow;
            // `binary_quantize` is treated conservatively.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
            Function::BinaryQuantize(_) | Function::L2Normalize(_) | Function::Subvector { .. } => {
                return ControlFlow::Break(());
            }
        }

        visit::r#ref::walk_function(self, function)
    }
}

/// Visitor that stops at the first column reference.
struct ColumnReferenceVisitor;

impl<'ast> Visitor<'ast> for ColumnReferenceVisitor {
    type Result = ControlFlow<()>;

    fn visit_column_reference<'id>(&mut self, _: &'ast ColumnReference<'id>) -> Self::Result {
        ControlFlow::Break(())
    }
}

/// Visitor that stops at the first aggregate or set-returning function in the enclosing query.
struct QueryCardinalityVisitor {
    subquery_depth: usize,
}

impl<'ast> Visitor<'ast> for QueryCardinalityVisitor {
    type Result = ControlFlow<()>;

    fn visit_select_statement(&mut self, select: &'ast SelectStatement) -> Self::Result {
        self.subquery_depth += 1;
        let result = visit::r#ref::walk_select_statement(self, select);
        self.subquery_depth -= 1;

        result
    }

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        match function.kind() {
            // aggregates collapse rows per group and set-returning functions expand rows; dropping
            // either changes row count. an aggregate called as a window function, such as `count(*)
            // OVER ()`, keeps the row count and is treated conservatively.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
            // - https://www.postgresql.org/docs/current/xfunc-sql.html#XFUNC-SQL-FUNCTIONS-RETURNING-SET
            FunctionKind::Aggregate | FunctionKind::SetReturning if self.subquery_depth == 0 => {
                return ControlFlow::Break(());
            }

            // an aggregate in a subquery whose arguments contain only outer columns belongs to the
            // nearest of those outer queries, which can be the enclosing query. columns are not
            // resolved to their query; any aggregate over a column is treated conservatively.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
            FunctionKind::Aggregate => {
                if ColumnReferenceVisitor.visit_function(function).is_break() {
                    return ControlFlow::Break(());
                }
            }

            // set-returning functions inside a subquery only affect the subquery's own row count.
            // - https://www.postgresql.org/docs/current/xfunc-sql.html#XFUNC-SQL-FUNCTIONS-RETURNING-SET
            FunctionKind::SetReturning => {}

            // scalar and window functions produce one value per row without changing row count.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            FunctionKind::Scalar | FunctionKind::Window => {}
        }

        visit::r#ref::walk_function(self, function)
    }
}

/// Visitor that stops at the first node that can evaluate to different values within one row.
struct QueryDeterministicVisitor;

impl<'ast> Visitor<'ast> for QueryDeterministicVisitor {
    type Result = ControlFlow<()>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        match &expression.kind {
            // a subquery with `LIMIT` and no `ORDER BY` can return different rows across
            // evaluations; treated conservatively.
            // - https://www.postgresql.org/docs/current/queries-limit.html
            ExpressionKind::Select(_)
            | ExpressionKind::Quantified(QuantifiedExpression {
                right: QuantifiedOperand::Subquery(_),
                ..
            }) => {
                return ControlFlow::Break(());
            }

            // none of these operators, casts, or syntax forms are `VOLATILE`; the walk checks
            // sub-expressions and `visit_function` checks calls.
            // - https://www.postgresql.org/docs/current/xfunc-volatility.html
            ExpressionKind::Exists(_)
            | ExpressionKind::Window(_, _)
            | ExpressionKind::Cast(_, _)
            | ExpressionKind::ColumnReference(_)
            | ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_)
            | ExpressionKind::Function(_)
            | ExpressionKind::Unary(_)
            | ExpressionKind::Binary(_)
            | ExpressionKind::Quantified(QuantifiedExpression {
                right: QuantifiedOperand::Array(_),
                ..
            })
            | ExpressionKind::Variadic(_)
            | ExpressionKind::CaseWhen { .. }
            | ExpressionKind::Grouped(_)
            | ExpressionKind::Collate(..)
            | ExpressionKind::FieldAccess { .. }
            | ExpressionKind::ArrayElement { .. }
            | ExpressionKind::ArraySlice { .. }
            | ExpressionKind::Row(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => {}
        }

        visit::r#ref::walk_expression(self, expression)
    }

    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        match function.volatility() {
            // `IMMUTABLE` and `STABLE` functions return the same result for the same arguments
            // within a statement.
            // - https://www.postgresql.org/docs/current/xfunc-volatility.html
            Volatility::Immutable | Volatility::Stable => {}

            Volatility::Volatile => return ControlFlow::Break(()),
        }

        visit::r#ref::walk_function(self, function)
    }

    fn visit_from_item<'id>(&mut self, from_item: &'ast FromItem<'id>) -> Self::Result {
        // `TABLESAMPLE` without `REPEATABLE` draws a new random sample for every scan of the table.
        // - https://www.postgresql.org/docs/current/sql-select.html#SQL-FROM
        if matches!(
            from_item,
            FromItem::Table {
                tablesample: Some(TableSample {
                    repeatable_seed: None,
                    ..
                }),
                ..
            }
        ) {
            return ControlFlow::Break(());
        }

        visit::r#ref::walk_from_item(self, from_item)
    }
}

/// Reports whether evaluating `expression` is guaranteed not to raise an error.
///
/// Conservative: returns `false` for scalar subqueries and for any operator, function, or cast not
/// known to accept all values of its operand types.
pub(super) fn is_total(expression: &Expression) -> bool {
    QueryTotalityVisitor
        .visit_expression(expression)
        .is_continue()
}

/// Reports whether `expression` holds an aggregate or set-returning function of its query.
pub(super) fn affects_cardinality(expression: &Expression) -> bool {
    QueryCardinalityVisitor { subquery_depth: 0 }
        .visit_expression(expression)
        .is_break()
}

/// Reports whether a rewrite may drop `expression` without changing errors or row count.
///
/// Holds when [`is_total`] is true and [`affects_cardinality`] is false.
pub(super) fn is_removable(expression: &Expression) -> bool {
    is_total(expression) && !affects_cardinality(expression)
}

/// Reports whether `expression` is removable and evaluates to `NULL` on every row.
pub(super) fn is_removable_null(expression: &Expression) -> bool {
    expression.is_null_constant()
        || (expression.info.nullability == ExpressionNullability::Null && is_removable(expression))
}

/// Reports whether repeated evaluation of `expression` within a row yields the same value.
///
/// Returns `false` for [`Volatility::Volatile`] functions, scalar subqueries, and `TABLESAMPLE`
/// without `REPEATABLE`.
pub(super) fn is_deterministic(expression: &Expression) -> bool {
    QueryDeterministicVisitor
        .visit_expression(expression)
        .is_continue()
}

/// Reports whether one operand is `NOT` applied to the other.
pub(super) fn are_complementary(first: &Expression, second: &Expression) -> bool {
    let negates = |candidate: &Expression, operand: &Expression| {
        matches!(
            &candidate.ungrouped().kind,
            ExpressionKind::Unary(UnaryExpression {
                op: UnaryOperator::Not,
                expr,
            }) if expr.ungrouped() == operand.ungrouped()
        )
    };

    negates(first, second) || negates(second, first)
}

/// Reports whether `expression` is the JSON `null` literal.
pub(super) fn is_json_null_literal(expression: &Expression) -> bool {
    expression.as_constant() == Some(&Constant::JsonNull)
        || matches!(
            &expression.ungrouped().kind,
            ExpressionKind::Cast(inner, PostgresType::JsonB)
                if inner.as_constant() == Some(&Constant::Text(JSON_NULL_TEXT))
        )
}
