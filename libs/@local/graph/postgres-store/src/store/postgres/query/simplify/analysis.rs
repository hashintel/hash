//! The properties of an [`Expression`] that decide whether a rewrite applies to it.

use core::ops::ControlFlow;

use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, Constant, Expression, ExpressionKind, ExpressionNullability,
    ExpressionType, Function, PostgresType, TextLiteral, UnaryExpression, UnaryOperator, Visitor,
    Volatility, visit,
};

const JSON_NULL_TEXT: TextLiteral = TextLiteral::new("null").expect("should not contain NUL");

/// Visitor that stops at the first node whose evaluation can raise an error.
///
/// The statement is assumed to be well-formed. An error that Postgres reports before it evaluates
/// a row, such as an operator that does not exist for the types of its operands, is not an
/// evaluation error.
struct QueryTotalityVisitor;

impl<'ast> Visitor<'ast> for QueryTotalityVisitor {
    type Result = ControlFlow<()>;

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        match &expression.kind {
            // a scalar subquery raises when it returns more than one row. the visitor also stops
            // here without looking into the statement, which is conservative.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-SCALAR-SUBQUERIES
            ExpressionKind::Select(_) => return ControlFlow::Break(()),

            // `EXISTS` is `TRUE` or `FALSE` for every subquery, and the walk checks the statement
            // inside it.
            // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-EXISTS
            ExpressionKind::Exists(_) => {}

            // a window call raises only where its function, its arguments or its window definition
            // do, and the walk checks those.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            ExpressionKind::Window(..) => {}

            ExpressionKind::Cast(inner, target) => {
                // a cast of `NULL`, which is `NULL`
                // - ISO/IEC 9075:1992, 6.10 <cast specification>, General Rule 2 a
                let is_null = inner.is_null_constant();
                // ... or a cast to `text`, which every type has: a type without a cast function of
                // its own is converted by its output function
                // - https://www.postgresql.org/docs/current/sql-createcast.html#SQL-CREATECAST-NOTES
                let is_text_target = *target == PostgresType::Text;
                // ... or a cast to the operand's own type, which has no value to convert
                // - https://www.postgresql.org/docs/current/sql-createcast.html#SQL-CREATECAST-NOTES
                let is_own_type = inner.info.r#type.to_postgres_type().as_ref() == Some(target);
                // ... will always succeed
                let infallible = is_null || is_text_target || is_own_type;

                if !infallible {
                    return ControlFlow::Break(());
                }
            }

            // a column, a parameter and a constant are values the statement already holds.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-EXPRESSIONS-COLUMN-REFS
            ExpressionKind::ColumnReference(_)
            | ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_) => {}

            // the walk reaches `visit_function`, `visit_unary_expression` and
            // `visit_binary_expression`, which decide these.
            ExpressionKind::Function(_) | ExpressionKind::Unary(_) | ExpressionKind::Binary(_) => {}

            // `AND` and `OR` are defined for every combination of `TRUE`, `FALSE` and `NULL`. `||`
            // is defined for every pair of `text` and every pair of `jsonb` values.
            // - https://www.postgresql.org/docs/current/functions-logical.html
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-SQL
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSONB-OP-TABLE
            ExpressionKind::Variadic(_) => {}

            // `CASE` is the result of the first condition that holds, the `ELSE` result, or `NULL`.
            // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-CASE
            ExpressionKind::CaseWhen { .. } => {}

            // parentheses and `COLLATE` evaluate to the value of their operand.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
            ExpressionKind::Grouped(_) | ExpressionKind::Collate(..) => {}

            // a row is built from any values, and a field is selected from any row.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ROW-CONSTRUCTORS
            // - https://www.postgresql.org/docs/current/sql-expressions.html#FIELD-SELECTION
            ExpressionKind::Row(_) | ExpressionKind::FieldAccess { .. } => {}

            // a subscript outside of the array bounds is `NULL`, and a slice outside of them is the
            // empty array.
            // - https://www.postgresql.org/docs/current/arrays.html#ARRAYS-ACCESSING
            ExpressionKind::ArrayElement { .. } | ExpressionKind::ArraySlice { .. } => {}

            // these transpile to `starts_with`, `right`, `length` and `strpos`, which are defined
            // for every string.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => {}
        }

        visit::r#ref::walk_expression(self, expression)
    }

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_unary_expression(&mut self, unary: &'ast UnaryExpression) -> Self::Result {
        match unary.op {
            // `-x` raises for the least value of `int4` and of `int8`, whose negation is outside of
            // the type's range.
            // - https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-INT
            UnaryOperator::Negate => return ControlFlow::Break(()),

            // `NOT` is defined for `TRUE`, `FALSE` and `NULL`.
            // - https://www.postgresql.org/docs/current/functions-logical.html
            UnaryOperator::Not => {}

            // `IS NULL` and `IS NOT FALSE` are `TRUE` or `FALSE` for every value, `NULL` included.
            // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-PRED-TABLE
            UnaryOperator::IsNull | UnaryOperator::IsNotFalse => {}

            // `~` inverts every bit of an integer or of a bit string, and the result is a value of
            // the same type.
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

        match binary.op {
            // a comparison is defined for every two values of a comparable type, and is `NULL` when
            // an operand is.
            // - https://www.postgresql.org/docs/current/functions-comparison.html#FUNCTIONS-COMPARISON-OP-TABLE
            BinaryOperator::Equal
            | BinaryOperator::NotEqual
            | BinaryOperator::Greater
            | BinaryOperator::GreaterOrEqual
            | BinaryOperator::Less
            | BinaryOperator::LessOrEqual => {}

            // `= ANY` compares the left operand with each element. the result for an empty array is
            // `FALSE`, and for a `NULL` array it is `NULL`.
            // - https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME
            BinaryOperator::In => {}

            // `->` and `->>` return `NULL` rather than failing where the JSON value has no such key
            // or element.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText => {}

            // `jsonb - text` raises for a JSON scalar, and `jsonb - integer` for every value that
            // is no JSON array.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSONB-OP-TABLE
            BinaryOperator::JsonDelete => return ControlFlow::Break(()),

            // `@>` and `&&` are defined for every two arrays, every two ranges and every two
            // `jsonb` values.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-OPERATORS-TABLE
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-OPERATORS-TABLE
            // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-CONTAINMENT
            BinaryOperator::ArrayContains | BinaryOperator::Overlap => {}

            // `&` and `|` are defined for every two integers. they also take bit strings, and raise
            // when the lengths of those differ.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-OP-TABLE
            // - https://www.postgresql.org/docs/current/functions-bitstring.html#FUNCTIONS-BIT-STRING-OP-TABLE
            BinaryOperator::BitwiseAnd | BinaryOperator::BitwiseOr => {
                if !(is_integer(&binary.left) && is_integer(&binary.right)) {
                    return ControlFlow::Break(());
                }
            }

            // arithmetic raises when the result is outside of the range of its type, and division
            // and modulo raise for a zero divisor.
            // - https://www.postgresql.org/docs/current/datatype-numeric.html
            BinaryOperator::Add
            | BinaryOperator::Subtract
            | BinaryOperator::Multiply
            | BinaryOperator::Divide
            | BinaryOperator::Modulo => return ControlFlow::Break(()),

            // `~` raises for a pattern that is no valid regular expression.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            BinaryOperator::RegexMatch => return ControlFlow::Break(()),

            // this transpiles to `<lhs> @> <rhs>::TIMESTAMPTZ`, and the cast raises for an operand
            // that is no valid timestamp.
            // - https://www.postgresql.org/docs/current/datatype-datetime.html#DATATYPE-DATETIME-INPUT
            BinaryOperator::TimeIntervalContainsTimestamp => return ControlFlow::Break(()),

            // pgvector's `<~>` raises for bit strings of different lengths.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/bitvec.c
            BinaryOperator::HammingDistance => return ControlFlow::Break(()),
        }

        visit::r#ref::walk_binary_expression(self, binary)
    }

    #[expect(
        clippy::match_same_arms,
        reason = "every arm states the grounds of its own answer"
    )]
    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        match function {
            // `#>>`, `->>`, `->` and `jsonb_extract_path` return `NULL` rather than failing where
            // the JSON value has no such key, element or path.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-OP-TABLE
            Function::JsonExtractText(_)
            | Function::JsonExtractAsText(..)
            | Function::JsonExtract(..)
            | Function::JsonExtractPath(_) => {}

            // `jsonb_contains` is the function behind `@>`, which is defined for every two `jsonb`
            // values. `jsonb_typeof` names the type of every `jsonb` value.
            // - https://www.postgresql.org/docs/current/datatype-json.html#JSON-CONTAINMENT
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonContains(..) | Function::JsonTypeof(_) => {}

            // `to_jsonb` converts any SQL value: a scalar that is neither a number nor a boolean
            // becomes the JSON string of its text representation. `jsonb_build_array` converts each
            // argument the same way.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::ToJson(_) | Function::JsonBuildArray(_) => {}

            // `COALESCE` returns its first argument that is not `NULL`, or `NULL`.
            // - https://www.postgresql.org/docs/current/functions-conditional.html#FUNCTIONS-COALESCE-NVL-IFNULL
            Function::Coalesce(..) => {}

            // `lower` and `upper` return `NULL` for a range that is empty or has no such bound, and
            // the `_inc` and `_inf` tests answer for every range.
            // - https://www.postgresql.org/docs/current/functions-range.html#RANGE-FUNCTIONS-TABLE
            Function::Lower(_)
            | Function::Upper(_)
            | Function::LowerInc(_)
            | Function::UpperInc(_)
            | Function::LowerInf(_)
            | Function::UpperInf(_) => {}

            // `floor` and `trunc` return `NaN` and the infinities unchanged, and the result for
            // every other value is within the range of the argument's type.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
            Function::Floor(_) | Function::Trunc(_) => {}

            // `pg_input_is_valid` returns `FALSE` rather than raising for a type whose input
            // function reports invalid input as a soft error, which the input functions of the
            // built-in types do.
            // - https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-VALIDITY
            Function::PgInputIsValid(..) => {}

            // `md5`, `btrim`, `char_length` and `string_to_array` are defined for every string.
            // `concat_ws` takes arguments of any type and ignores the ones that are `NULL`.
            // - https://www.postgresql.org/docs/current/functions-string.html#FUNCTIONS-STRING-OTHER
            Function::Md5(_)
            | Function::Btrim(_)
            | Function::CharLength(_)
            | Function::ConcatWs { .. }
            | Function::StringToArray(..) => {}

            // `now()` takes no argument and returns the start time of the transaction.
            // - https://www.postgresql.org/docs/current/functions-datetime.html#FUNCTIONS-DATETIME-CURRENT
            Function::Now => {}

            // `ARRAY[...]` raises when its elements are arrays of different dimensions. a single
            // element has no other to differ from, and elements of a known type that is no array
            // have no dimensions.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-ARRAY-CONSTRUCTORS
            Function::ArrayLiteral {
                elements,
                element_type,
            } => {
                let is_rectangular = elements.len() <= 1
                    || (!matches!(element_type, PostgresType::Array(_))
                        && elements.iter().all(|element| {
                            !matches!(
                                element.info.r#type,
                                ExpressionType::Array(_) | ExpressionType::Unknown
                            )
                        }));

                if !is_rectangular {
                    return ControlFlow::Break(());
                }
            }

            // removing an aggregate changes how many rows its query returns, which is why `min`,
            // `max`, `count` and `jsonb_agg` are here although none of them is known to raise.
            // `array_agg` raises for arrays of different dimensions, and `jsonb_object_agg` for a
            // key that is `NULL`.
            // - https://www.postgresql.org/docs/current/functions-aggregate.html#FUNCTIONS-AGGREGATE-TABLE
            Function::Min(_)
            | Function::Max(_)
            | Function::Count(_)
            | Function::JsonAgg(_)
            | Function::ArrayAgg { .. }
            | Function::JsonObjectAgg { .. } => return ControlFlow::Break(()),

            // `row_number` takes no argument and numbers every row of its partition.
            // - https://www.postgresql.org/docs/current/functions-window.html#FUNCTIONS-WINDOW-TABLE
            Function::RowNumber => {}

            // removing a set-returning function changes how many rows its query returns. the
            // `jsonb` ones also raise, `jsonb_array_elements` and `jsonb_array_elements_text` for a
            // value that is no JSON array and `jsonb_each` for one that is no JSON object.
            // - https://www.postgresql.org/docs/current/xfunc-sql.html#XFUNC-SQL-FUNCTIONS-RETURNING-SET
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::Unnest(_)
            | Function::JsonArrayElements(_)
            | Function::JsonArrayElementsText(_)
            | Function::JsonEach(_) => return ControlFlow::Break(()),

            // `jsonb_set` raises, among others, for a target that is a JSON scalar and for a path
            // element that is `NULL`.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-PROCESSING-TABLE
            Function::JsonSet { .. } => return ControlFlow::Break(()),

            // `jsonb_build_object` raises for a key that is `NULL`, an array, a composite or a JSON
            // value.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::JsonBuildObject(_) => return ControlFlow::Break(()),

            // `json_scalar` is not known to raise, and the answer for it is conservative.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-JSON-CREATION-TABLE
            Function::JsonScalar(_) => return ControlFlow::Break(()),

            // the path functions raise for every error their path does not suppress, such as a
            // missing key in strict mode or a division by zero. the `silent` argument that
            // suppresses those is not passed.
            // - https://www.postgresql.org/docs/current/functions-json.html#FUNCTIONS-SQLJSON-STRICT-AND-LAX-MODES
            Function::JsonPathQueryFirst(..) | Function::JsonPathQueryArray(..) => {
                return ControlFlow::Break(());
            }

            // this transpiles to `(extract(epoch from <expr>) * 1000)::int8`, and the cast raises
            // for an infinite timestamp.
            // - https://www.postgresql.org/docs/current/datatype-datetime.html#DATATYPE-DATETIME-SPECIAL-VALUES
            Function::ExtractEpochMs(_) => return ControlFlow::Break(()),

            // `array_positions` raises for an array of more than one dimension.
            // - https://www.postgresql.org/docs/current/functions-array.html#ARRAY-FUNCTIONS-TABLE
            Function::ArrayPositions(..) => return ControlFlow::Break(()),

            // `ln` raises for zero and for a negative number.
            // - https://www.postgresql.org/docs/current/functions-math.html#FUNCTIONS-MATH-FUNC-TABLE
            Function::Ln(_) => return ControlFlow::Break(()),

            // `substring(<string> FROM <start>)` with a `text` start matches a regular expression,
            // and raises for an invalid one. with an integer start it is not known to raise, and
            // the answer for it is conservative.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            Function::Substring { .. } => return ControlFlow::Break(()),

            // `regexp_replace` raises for a pattern that is no valid regular expression.
            // - https://www.postgresql.org/docs/current/functions-matching.html#FUNCTIONS-POSIX-REGEXP
            Function::RegexpReplace { .. } => return ControlFlow::Break(()),

            // pgvector's `subvector` raises when the requested range holds no component of the
            // vector, and `l2_normalize` when a component of the result overflows.
            // `binary_quantize` is not known to raise, and the answer for it is conservative.
            // - https://github.com/pgvector/pgvector/blob/v0.8.1/src/vector.c
            Function::BinaryQuantize(_) | Function::L2Normalize(_) | Function::Subvector { .. } => {
                return ControlFlow::Break(());
            }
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
            // where no `ORDER BY` decides which row a `LIMIT` keeps, a scalar subquery can return
            // another row each time it is executed. the visitor does not look for a `LIMIT`, which
            // is conservative.
            // - https://www.postgresql.org/docs/current/queries-limit.html
            ExpressionKind::Select(_) => return ControlFlow::Break(()),

            // none of the operators, casts and syntax forms here is `VOLATILE`. the walk checks the
            // operands, the statement inside an `EXISTS` and the definition of a window, and
            // `visit_function` checks the functions.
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
            // an `IMMUTABLE` or a `STABLE` function returns the same result for the same arguments
            // for all rows of one statement, and Postgres itself may turn several calls of one into
            // a single call.
            // - https://www.postgresql.org/docs/current/xfunc-volatility.html
            Volatility::Immutable | Volatility::Stable => {}

            Volatility::Volatile => return ControlFlow::Break(()),
        }

        visit::r#ref::walk_function(self, function)
    }
}

/// Returns `expression` without its outer [`ExpressionKind::Grouped`] and
/// [`ExpressionKind::Collate`] wrappers.
const fn decolate(mut expression: &Expression) -> &Expression {
    while let ExpressionKind::Grouped(inner) | ExpressionKind::Collate(inner, _) = &expression.kind
    {
        expression = inner;
    }

    expression
}

/// Reports whether `expression` is total, which is to say that evaluating it raises an error for no
/// row.
///
/// The answer is conservative. It is `false` for a scalar subquery, an aggregate, a set-returning
/// function, and every operator, function and cast that is not known to accept all values of its
/// operand types.
pub(super) fn is_total(expression: &Expression) -> bool {
    QueryTotalityVisitor
        .visit_expression(expression)
        .is_continue()
}

/// Reports whether `expression` is total and evaluates to `NULL` for every row.
pub(super) fn is_total_null(expression: &Expression) -> bool {
    expression.is_null_constant()
        || (expression.info.nullability == ExpressionNullability::Null && is_total(expression))
}

/// Reports whether every occurrence of `expression` in a row evaluates to the same value.
///
/// The answer is `false` for a [`Volatile`](Volatility::Volatile) function and for a scalar subquery.
pub(super) fn is_deterministic(expression: &Expression) -> bool {
    QueryDeterministicVisitor
        .visit_expression(expression)
        .is_continue()
}

/// Reports whether one of `first` and `second` is `NOT` applied to the other.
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

/// Reports whether a cast of `expression` has to stay in the statement.
///
/// The cast of a parameter or of a `NULL` literal is what tells Postgres their type, also where
/// [`Expression::info`] already states that type.
pub(super) const fn requires_explicit_cast(expression: &Expression) -> bool {
    matches!(
        decolate(expression).kind,
        ExpressionKind::Parameter(_) | ExpressionKind::Constant(Constant::Null)
    )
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
