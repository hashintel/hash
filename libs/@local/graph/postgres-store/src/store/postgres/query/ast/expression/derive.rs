use super::{
    BinaryExpression, BinaryOperator, Constant, Expression, ExpressionInfo, ExpressionKind,
    ExpressionNullability, ExpressionType, Function, PostgresType, QuantifiedExpression,
    QuantifiedOperand, TextFormat, UnaryExpression, UnaryOperator, VariadicExpression,
    VariadicOperator,
};
use crate::store::postgres::query::{Operator, SelectClause, SelectExpression, SelectStatement};

// Postgres types an integer literal as the first of `int4`, `int8`, or `numeric` that fits.
fn integer(value: i128) -> ExpressionType {
    if i32::try_from(value).is_ok() {
        ExpressionType::Int4
    } else if i64::try_from(value).is_ok() {
        ExpressionType::Int8
    } else {
        ExpressionType::Numeric
    }
}

fn constant(constant: &Constant) -> ExpressionInfo {
    let r#type = match *constant {
        Constant::Null => {
            return ExpressionInfo::new(ExpressionType::Untyped, ExpressionNullability::Null);
        }
        Constant::Boolean(_) => ExpressionType::Bool,
        Constant::U32(value) => integer(i128::from(value)),
        Constant::U128(value) => i128::try_from(value).map_or(ExpressionType::Numeric, integer),
        Constant::I128(value) => integer(value),
        Constant::Text(value) => ExpressionType::Text {
            format: TextFormat::classify(value.as_str()),
            collation: None,
        },
        Constant::JsonNull => ExpressionType::JsonB,
    };

    ExpressionInfo::new(r#type, ExpressionNullability::NonNull)
}

// a collation stated on an argument carries over to a collatable result.
// - https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS
fn collated<'expression>(
    r#type: ExpressionType,
    arguments: impl IntoIterator<Item = &'expression Expression>,
) -> ExpressionType {
    let collation = arguments
        .into_iter()
        .find_map(|argument| argument.info.r#type.collation());

    match collation {
        Some(collation) => r#type.with_collation(collation),
        None => r#type,
    }
}

fn unary(UnaryExpression { op, expr }: &UnaryExpression) -> ExpressionInfo {
    match op {
        UnaryOperator::IsNull | UnaryOperator::IsNotFalse => {
            ExpressionInfo::new(ExpressionType::Bool, ExpressionNullability::NonNull)
        }
        UnaryOperator::Not => ExpressionInfo::new(ExpressionType::Bool, expr.info.nullability),
        UnaryOperator::Negate | UnaryOperator::BitwiseNot => expr.info.clone(),
    }
}

/// Downgrades `NonNull` to `Nullable` for operations that can return `NULL` on non-null inputs.
const fn missing(strict: ExpressionNullability) -> ExpressionNullability {
    match strict {
        ExpressionNullability::Null => ExpressionNullability::Null,
        ExpressionNullability::NonNull | ExpressionNullability::Nullable => {
            ExpressionNullability::Nullable
        }
    }
}

fn binary(
    BinaryExpression {
        op,
        left,
        right,
        operator,
    }: &BinaryExpression,
) -> ExpressionInfo {
    let strict = left.info.nullability.propagate(right.info.nullability);

    let nullability = match op {
        BinaryOperator::Equal
        | BinaryOperator::NotEqual
        | BinaryOperator::Greater
        | BinaryOperator::GreaterOrEqual
        | BinaryOperator::Less
        | BinaryOperator::LessOrEqual => {
            if strict != ExpressionNullability::Null
                && (left.info.r#type.is_composite() || right.info.r#type.is_composite())
            {
                ExpressionNullability::Nullable
            } else {
                strict
            }
        }
        // missing key yields `NULL`.
        BinaryOperator::JsonAccess | BinaryOperator::JsonAccessAsText => missing(strict),
        BinaryOperator::Concatenate => match operator {
            // `array_cat` ignores a `NULL` array operand, yielding `NULL` only when both operands
            // are `NULL`.
            Some(Operator {
                function: "array_cat",
                ..
            }) => left.info.nullability.coalesce(right.info.nullability),
            // a `NULL` array counts as empty and a `NULL` element is stored in the array.
            Some(Operator {
                function: "array_append" | "array_prepend",
                ..
            }) => ExpressionNullability::NonNull,
            // every other form of `||` yields `NULL` when either operand is `NULL`.
            Some(_) => strict,
            // no form of `||` produces `NULL` when both operands are non-null.
            None => match strict {
                ExpressionNullability::NonNull => ExpressionNullability::NonNull,
                ExpressionNullability::Nullable | ExpressionNullability::Null => {
                    ExpressionNullability::Nullable
                }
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
    };

    // if the operator could not be resolved, fall back to its common result type when every
    // overload returns the same type.
    let r#type = operator
        .map(|operator| operator.result)
        .or_else(|| Operator::common_result(op.name()))
        .map_or(ExpressionType::Unknown, ExpressionType::from);

    ExpressionInfo::new(collated(r#type, [&**left, &**right]), nullability)
}

fn quantified(
    QuantifiedExpression {
        op: _,
        quantifier: _,
        left: _,
        right,
        operator: _,
    }: &QuantifiedExpression,
) -> ExpressionInfo {
    let nullability = match right {
        // a `NULL` array yields `NULL`.
        QuantifiedOperand::Array(array)
            if array.info.nullability == ExpressionNullability::Null =>
        {
            ExpressionNullability::Null
        }
        // a comparison that is `NULL` yields `NULL` unless another one decides the result. without
        // an element or a row `ANY` yields `FALSE` and `ALL` yields `TRUE`, even when the left
        // operand is `NULL`.
        // - https://www.postgresql.org/docs/current/functions-comparisons.html#FUNCTIONS-COMPARISONS-ANY-SOME
        // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
        QuantifiedOperand::Array(_) | QuantifiedOperand::Subquery(_) => {
            ExpressionNullability::Nullable
        }
    };

    // Postgres rejects an operator that does not yield `bool`.
    ExpressionInfo::new(ExpressionType::Bool, nullability)
}

fn variadic(VariadicExpression { op, exprs }: &VariadicExpression) -> ExpressionInfo {
    match op {
        // a single operand transpiles to `(<operand>)` with no operator and keeps its own type.
        VariadicOperator::And | VariadicOperator::Or if let [operand] = &**exprs => {
            operand.info.clone()
        }
        // without operands `AND` transpiles to `TRUE` and `OR` to `FALSE`.
        VariadicOperator::And | VariadicOperator::Or => {
            let nullability = exprs
                .iter()
                .map(|expression| expression.info.nullability)
                .reduce(ExpressionNullability::join)
                .unwrap_or(ExpressionNullability::NonNull);

            ExpressionInfo::new(ExpressionType::Bool, nullability)
        }
    }
}

/// Resolves the common type across `CASE` branches or `COALESCE` arguments.
///
/// Arguments for which [`Expression::is_sql_unknown`] holds adopt the type of the remaining
/// branches, or default to `text` when every branch is unknown. Remaining branches combine via
/// [`ExpressionType::join`].
pub(crate) fn result_type<'expression>(
    results: impl IntoIterator<Item = &'expression Expression>,
) -> ExpressionType {
    let mut results = results.into_iter().peekable();

    if results.peek().is_none() {
        return ExpressionType::Unknown;
    }

    results
        .filter(|result| !result.is_sql_unknown())
        .map(|result| result.info.r#type.clone())
        .reduce(|left, right| left.join(&right))
        .unwrap_or(ExpressionType::TEXT)
}

fn case_when(
    conditions: &[(Expression, Expression)],
    else_result: Option<&Expression>,
) -> ExpressionInfo {
    let results = conditions
        .iter()
        .map(|(_, result)| result)
        .chain(else_result);

    let r#type = result_type(results.clone());

    let nullability = results
        .map(|result| result.info.nullability)
        .chain(
            // without `ELSE` the expression is `NULL` when no condition holds.
            else_result.is_none().then_some(ExpressionNullability::Null),
        )
        .reduce(ExpressionNullability::join)
        .unwrap_or(ExpressionNullability::Null);

    ExpressionInfo::new(r#type, nullability)
}

#[expect(
    clippy::too_many_lines,
    reason = "Pattern match for all Function variants"
)]
fn function(function: &Function) -> ExpressionInfo {
    match function {
        Function::Coalesce(primary, fallback) => ExpressionInfo::new(
            result_type([&**primary, &**fallback]),
            primary.info.nullability.coalesce(fallback.info.nullability),
        ),

        Function::JsonBuildArray(_) | Function::JsonBuildObject(_) => {
            ExpressionInfo::new(ExpressionType::JsonB, ExpressionNullability::NonNull)
        }
        Function::ArrayLiteral {
            elements,
            element_type,
        } => ExpressionInfo::new(
            collated(
                ExpressionType::array(ExpressionType::from(element_type)),
                elements,
            ),
            ExpressionNullability::NonNull,
        ),
        Function::Count(_) | Function::RowNumber => {
            ExpressionInfo::new(ExpressionType::Int8, ExpressionNullability::NonNull)
        }
        Function::Now => {
            ExpressionInfo::new(ExpressionType::TimestampTz, ExpressionNullability::NonNull)
        }

        Function::ToJson(argument) => {
            ExpressionInfo::new(ExpressionType::JsonB, argument.info.nullability)
        }
        Function::JsonTypeof(argument) | Function::Md5(argument) | Function::Btrim(argument) => {
            ExpressionInfo::new(
                collated(ExpressionType::TEXT, [&**argument]),
                argument.info.nullability,
            )
        }
        Function::PgInputIsValid(argument, _)
        | Function::LowerInc(argument)
        | Function::UpperInc(argument)
        | Function::LowerInf(argument)
        | Function::UpperInf(argument) => {
            ExpressionInfo::new(ExpressionType::Bool, argument.info.nullability)
        }
        Function::CharLength(argument) => {
            ExpressionInfo::new(ExpressionType::Int4, argument.info.nullability)
        }
        // both functions take `float8` and `numeric`, and Postgres converts every other argument
        // to one of the two.
        Function::Floor(argument) | Function::Trunc(argument) => {
            let r#type = if matches!(
                argument.info.r#type,
                ExpressionType::Float8 | ExpressionType::Numeric
            ) {
                argument.info.r#type.clone()
            } else {
                ExpressionType::Unknown
            };

            ExpressionInfo::new(r#type, argument.info.nullability)
        }
        Function::JsonContains(json, value) => ExpressionInfo::new(
            ExpressionType::Bool,
            json.info.nullability.propagate(value.info.nullability),
        ),
        // a `NULL` delimiter splits the string into individual characters rather than returning
        // `NULL`.
        Function::StringToArray(string, delimiter) => ExpressionInfo::new(
            collated(
                ExpressionType::Array(Box::new(ExpressionType::TEXT)),
                [&**string, &**delimiter],
            ),
            string.info.nullability,
        ),

        Function::Min(argument) | Function::Max(argument) => ExpressionInfo::new(
            argument.info.r#type.clone(),
            ExpressionNullability::Nullable,
        ),

        Function::JsonExtract(target, _) => {
            // `->` returns `json` rather than `jsonb` for a `json` target (which we currently don't
            // support)
            let r#type = match target.info.r#type {
                ExpressionType::JsonB => ExpressionType::JsonB,
                ExpressionType::Unknown
                | ExpressionType::Untyped
                | ExpressionType::Array(_)
                | ExpressionType::Bool
                | ExpressionType::Int4
                | ExpressionType::Int8
                | ExpressionType::Float8
                | ExpressionType::Numeric
                | ExpressionType::Text { .. }
                | ExpressionType::Uuid
                | ExpressionType::TimestampTz
                | ExpressionType::TstzRange
                | ExpressionType::JsonPath
                | ExpressionType::Vector { .. }
                | ExpressionType::Bit { .. }
                | ExpressionType::EntityEdgeKind
                | ExpressionType::EdgeDirection
                | ExpressionType::PrincipalType
                | ExpressionType::PolicyEffect
                | ExpressionType::Continuation
                | ExpressionType::Row(_) => ExpressionType::Unknown,
            };

            ExpressionInfo::new(r#type, ExpressionNullability::Nullable)
        }
        Function::JsonAgg(_)
        | Function::JsonExtractPath(_)
        | Function::JsonSet { .. }
        | Function::JsonPathQueryFirst(..)
        | Function::JsonPathQueryArray(..)
        | Function::JsonObjectAgg { .. } => {
            ExpressionInfo::new(ExpressionType::JsonB, ExpressionNullability::Nullable)
        }
        Function::JsonExtractText(_) | Function::JsonExtractAsText(..) => {
            ExpressionInfo::new(ExpressionType::TEXT, ExpressionNullability::Nullable)
        }
        Function::ConcatWs {
            separator,
            expressions,
        } => ExpressionInfo::new(
            collated(
                ExpressionType::TEXT,
                core::iter::once(&**separator).chain(expressions),
            ),
            ExpressionNullability::Nullable,
        ),
        Function::RegexpReplace {
            string,
            pattern,
            replacement,
        } => ExpressionInfo::new(
            collated(
                ExpressionType::TEXT,
                [&**string, &**pattern, &**replacement],
            ),
            ExpressionNullability::Nullable,
        ),
        // `substring` returns the input's type for `bit` and `bytea`, not `text`.
        Function::Substring { string, start } => {
            let r#type = if matches!(string.info.r#type, ExpressionType::Text { .. }) {
                collated(ExpressionType::TEXT, [&**string, &**start])
            } else {
                ExpressionType::Unknown
            };

            ExpressionInfo::new(r#type, ExpressionNullability::Nullable)
        }
        // strict, and an infinite timestamp raises in the `int8` cast.
        Function::ExtractEpochMs(argument) => {
            ExpressionInfo::new(ExpressionType::Int8, argument.info.nullability)
        }
        // an empty range and an unbounded side both yield `NULL`.
        Function::Lower(range) | Function::Upper(range) => {
            // a match may seem silly here, but makes sure that if a new type is added we revisit
            // this
            let r#type = match range.info.r#type {
                ExpressionType::TstzRange => ExpressionType::TimestampTz,
                ExpressionType::Unknown
                | ExpressionType::Untyped
                | ExpressionType::Array(_)
                | ExpressionType::Bool
                | ExpressionType::Int4
                | ExpressionType::Int8
                | ExpressionType::Float8
                | ExpressionType::Numeric
                | ExpressionType::Text { .. }
                | ExpressionType::Uuid
                | ExpressionType::TimestampTz
                | ExpressionType::JsonB
                | ExpressionType::JsonPath
                | ExpressionType::Vector { .. }
                | ExpressionType::Bit { .. }
                | ExpressionType::EntityEdgeKind
                | ExpressionType::EdgeDirection
                | ExpressionType::PrincipalType
                | ExpressionType::PolicyEffect
                | ExpressionType::Continuation
                | ExpressionType::Row(_) => ExpressionType::Unknown,
            };

            ExpressionInfo::new(r#type, missing(range.info.nullability))
        }
        Function::JsonScalar(_)
        | Function::BinaryQuantize(_)
        | Function::Unnest(_)
        | Function::ArrayPositions(..)
        | Function::ArrayAgg { .. }
        | Function::JsonArrayElements(_)
        | Function::JsonArrayElementsText(_)
        | Function::Ln(_)
        | Function::JsonEach(_)
        | Function::L2Normalize(_)
        | Function::Subvector { .. } => ExpressionInfo::UNKNOWN,
    }
}

/// Derives [`ExpressionInfo`] for the single output column of `statement`.
///
/// Yields `None` for a set operation, a `*` projection, or any other number of output columns.
pub(super) fn output_column(statement: &SelectStatement) -> Option<ExpressionInfo> {
    let SelectClause::Simple(select) = &statement.select_clause else {
        return None;
    };

    let [SelectExpression::Expression { expression, .. }] = &*select.selects else {
        return None;
    };

    // Postgres resolves an untyped output column to `text`.
    // - https://www.postgresql.org/docs/current/typeconv-select.html
    let r#type = if expression.info.r#type == ExpressionType::Untyped {
        ExpressionType::TEXT
    } else {
        expression.info.r#type.clone()
    };

    Some(ExpressionInfo::new(r#type, expression.info.nullability))
}

fn scalar_subquery(statement: &SelectStatement) -> ExpressionInfo {
    let Some(ExpressionInfo {
        r#type,
        nullability,
    }) = output_column(statement)
    else {
        return ExpressionInfo::UNKNOWN;
    };

    // a subquery returning no rows yields `NULL`.
    // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-SCALAR-SUBQUERIES
    ExpressionInfo::new(r#type, missing(nullability))
}

fn cast(inner: &Expression, target: &PostgresType) -> ExpressionInfo {
    let r#type = match (ExpressionType::from(target), &inner.info.r#type) {
        (ExpressionType::Text { .. }, &ExpressionType::Uuid) => ExpressionType::Text {
            format: Some(TextFormat::Uuid),
            collation: None,
        },
        (ExpressionType::Text { .. }, &ExpressionType::Text { format, .. }) => {
            ExpressionType::Text {
                format,
                collation: None,
            }
        }
        (r#type, _) => r#type,
    };

    let r#type = collated(r#type, [inner]);

    // casting a `jsonb` value (or an unknown value that might be `jsonb`) to a scalar type turns
    // JSON `null` into SQL `NULL`.
    let nullability = if matches!(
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
        missing(inner.info.nullability)
    } else {
        inner.info.nullability
    };

    ExpressionInfo::new(r#type, nullability)
}

/// Derives [`ExpressionInfo`] for `kind` from its operands' info.
///
/// Returns `None` for column references and parameters because their type and nullability come from
/// the caller at construction time.
pub(super) fn derive(kind: &ExpressionKind) -> Option<ExpressionInfo> {
    let derived = match kind {
        ExpressionKind::ColumnReference(_) | ExpressionKind::Parameter(_) => return None,
        ExpressionKind::Constant(value) => constant(value),
        ExpressionKind::Function(call) => function(call),
        ExpressionKind::Unary(expression) => unary(expression),
        ExpressionKind::Binary(expression) => binary(expression),
        ExpressionKind::Quantified(expression) => quantified(expression),
        ExpressionKind::Variadic(expression) => variadic(expression),
        ExpressionKind::CaseWhen {
            conditions,
            else_result,
        } => case_when(conditions, else_result.as_deref()),

        ExpressionKind::Grouped(inner) => inner.info.clone(),
        &ExpressionKind::Collate(ref inner, collation) => ExpressionInfo::new(
            inner.info.r#type.clone().with_collation(collation),
            inner.info.nullability,
        ),
        ExpressionKind::Cast(inner, target) => cast(inner, target),
        ExpressionKind::Window(function, _) => ExpressionInfo::new(
            function.info.r#type.clone(),
            ExpressionNullability::Nullable,
        ),

        ExpressionKind::ArrayElement { expr, .. } => {
            let r#type = expr
                .info
                .r#type
                .element()
                .map_or(ExpressionType::Unknown, ExpressionType::clone);

            ExpressionInfo::new(r#type, ExpressionNullability::Nullable)
        }
        ExpressionKind::ArraySlice { expr, .. } => {
            let r#type = if matches!(expr.info.r#type, ExpressionType::Array(_)) {
                expr.info.r#type.clone()
            } else {
                ExpressionType::Unknown
            };

            ExpressionInfo::new(r#type, ExpressionNullability::Nullable)
        }
        ExpressionKind::Row(fields) => ExpressionInfo::new(
            ExpressionType::Row(
                fields
                    .iter()
                    .map(|field| field.info.r#type.clone())
                    .collect(),
            ),
            ExpressionNullability::Nullable,
        ),
        ExpressionKind::Exists(_) => {
            ExpressionInfo::new(ExpressionType::Bool, ExpressionNullability::NonNull)
        }
        ExpressionKind::StartsWith(left, right)
        | ExpressionKind::EndsWith(left, right)
        | ExpressionKind::ContainsSegment(left, right) => ExpressionInfo::new(
            ExpressionType::Bool,
            left.info.nullability.propagate(right.info.nullability),
        ),
        ExpressionKind::FieldAccess { expr, field } => {
            // `continuation` is `(filter bool, block int4, locals int4[], values jsonb[])`.
            let r#type = match (&expr.info.r#type, field.as_str()) {
                (ExpressionType::Continuation, "filter") => ExpressionType::Bool,
                (ExpressionType::Continuation, "block") => ExpressionType::Int4,
                (ExpressionType::Continuation, "locals") => {
                    ExpressionType::array(ExpressionType::Int4)
                }
                (ExpressionType::Continuation, "values") => {
                    ExpressionType::array(ExpressionType::JsonB)
                }
                _ => ExpressionType::Unknown,
            };

            ExpressionInfo::new(r#type, missing(expr.info.nullability))
        }
        ExpressionKind::Select(statement) => scalar_subquery(statement),
    };

    Some(derived)
}

#[cfg(test)]
mod tests {
    use core::num::NonZero;

    use crate::store::postgres::query::{
        BinaryExpression, BinaryOperator, Collation, ColumnName, ColumnReference, Constant,
        Expression, ExpressionInfo, ExpressionKind, ExpressionNullability, ExpressionType, Fold,
        Function, Identifier, ParameterIndex, PostgresType, QuantifiedExpression, Quantifier,
        SelectExpression, SelectStatement, SimpleSelect, TextFormat, TextLiteral, Transpile as _,
    };

    const UUID: TextLiteral =
        TextLiteral::new("550e8400-e29b-41d4-a716-446655440000").expect("should not contain NUL");
    const ENTITY: TextLiteral = TextLiteral::new("entity").expect("should not contain NUL");

    fn operand(r#type: ExpressionType, nullability: ExpressionNullability) -> Expression {
        Expression {
            kind: ExpressionKind::ColumnReference(ColumnReference {
                correlation: None,
                name: ColumnName::from(Identifier::from("operand")),
            }),
            info: ExpressionInfo::new(r#type, nullability),
        }
    }

    fn untyped() -> Expression {
        operand(ExpressionType::Untyped, ExpressionNullability::Nullable)
    }

    fn non_null(r#type: ExpressionType) -> Expression {
        operand(r#type, ExpressionNullability::NonNull)
    }

    fn null() -> Expression {
        Expression::from(Constant::Null)
    }

    fn operator_function(expression: &Expression) -> Option<&'static str> {
        let (ExpressionKind::Binary(BinaryExpression { operator, .. })
        | ExpressionKind::Quantified(QuantifiedExpression { operator, .. })) = &expression.kind
        else {
            unreachable!("the builders under test build a binary or quantified expression")
        };

        operator.map(|operator| operator.function)
    }

    #[track_caller]
    fn assert_info(
        expression: &Expression,
        r#type: ExpressionType,
        nullability: ExpressionNullability,
    ) {
        assert_eq!(expression.info, ExpressionInfo::new(r#type, nullability));
    }

    #[test]
    fn constant_integer_width() {
        for (value, r#type) in [
            (i128::from(i32::MIN), ExpressionType::Int4),
            (i128::from(i32::MAX) + 1, ExpressionType::Int8),
            (i128::from(i64::MIN), ExpressionType::Int8),
            (i128::from(i64::MAX) + 1, ExpressionType::Numeric),
        ] {
            assert_info(
                &Expression::from(Constant::I128(value)),
                r#type,
                ExpressionNullability::NonNull,
            );
        }

        assert_info(
            &Expression::from(Constant::U128(u128::MAX)),
            ExpressionType::Numeric,
            ExpressionNullability::NonNull,
        );
    }

    #[test]
    fn constant_null() {
        assert_info(
            &null(),
            ExpressionType::Untyped,
            ExpressionNullability::Null,
        );
        assert_info(
            &null().cast(PostgresType::Uuid),
            ExpressionType::Uuid,
            ExpressionNullability::Null,
        );
        assert_info(
            &Expression::from(Constant::JsonNull),
            ExpressionType::JsonB,
            ExpressionNullability::NonNull,
        );
    }

    #[test]
    fn text_uuid_format() {
        let uuid_text = ExpressionType::Text {
            format: Some(TextFormat::Uuid),
            collation: None,
        };

        assert_eq!(
            Expression::from(Constant::Text(UUID)).info.r#type,
            uuid_text
        );
        assert_eq!(
            Expression::from(Constant::Text(ENTITY)).info.r#type,
            ExpressionType::TEXT
        );

        let printed = non_null(ExpressionType::Uuid).cast(PostgresType::Text);
        assert_eq!(printed.info.r#type, uuid_text);
        assert_eq!(
            printed
                .clone()
                .collate(Collation::C)
                .cast(PostgresType::Text)
                .info
                .r#type,
            uuid_text.with_collation(Collation::C)
        );
        assert_eq!(
            printed.clone().concatenate(printed).info.r#type,
            ExpressionType::TEXT
        );
        assert_eq!(
            non_null(ExpressionType::Int4)
                .cast(PostgresType::Text)
                .info
                .r#type,
            ExpressionType::TEXT
        );
    }

    #[test]
    fn comparison_nullability() {
        let non_null_text = || non_null(ExpressionType::TEXT);

        assert_info(
            &non_null_text().equal(non_null_text()),
            ExpressionType::Bool,
            ExpressionNullability::NonNull,
        );
        assert_info(
            &non_null_text().equal(untyped()),
            ExpressionType::Bool,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &non_null_text().less(null()),
            ExpressionType::Bool,
            ExpressionNullability::Null,
        );
    }

    #[test]
    fn comparison_composite() {
        let array = || non_null(ExpressionType::Array(Box::new(ExpressionType::Int4)));

        assert_eq!(
            array().equal(array()).info.nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            Expression::new(ExpressionKind::Row(vec![non_null(ExpressionType::Int4)]))
                .not_equal(non_null(ExpressionType::Continuation))
                .info
                .nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            array().equal(null()).info.nullability,
            ExpressionNullability::Null
        );
    }

    #[test]
    fn in_null_operand() {
        let array = || non_null(ExpressionType::Array(Box::new(ExpressionType::Int4)));

        assert_eq!(
            non_null(ExpressionType::Int4)
                .r#in(array())
                .info
                .nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            null().r#in(array()).info.nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            non_null(ExpressionType::Int4).r#in(null()).info.nullability,
            ExpressionNullability::Null
        );
    }

    #[test]
    fn quantified_array_operator() {
        let integer = || non_null(ExpressionType::Int4);
        let array = |element| non_null(ExpressionType::Array(Box::new(element)));

        // the operator is the one that compares the left operand with an element.
        assert_eq!(
            operator_function(&integer().r#in(array(ExpressionType::Int8))),
            Some("int48eq")
        );
        assert_eq!(
            operator_function(
                &integer().r#in(array(ExpressionType::Array(Box::new(ExpressionType::Int8))))
            ),
            Some("int48eq")
        );
        assert_eq!(operator_function(&integer().r#in(null())), Some("int4eq"));

        assert_eq!(operator_function(&integer().r#in(integer())), None);
        // `int4 + ANY(int4[])` resolves `int4pl`, which yields `int4`.
        let sum = Expression::new(ExpressionKind::Quantified(QuantifiedExpression::new(
            BinaryOperator::Add,
            Quantifier::Any,
            Box::new(integer()),
            array(ExpressionType::Int4).into(),
        )));
        assert_eq!(operator_function(&sum), None);
        assert_eq!(
            operator_function(&integer().r#in(non_null(ExpressionType::Unknown))),
            None
        );
        // `int4[] = <untyped>` resolves to `array_eq`, whose right argument `int4[]` has no array
        // type.
        assert_eq!(
            operator_function(&array(ExpressionType::Int4).r#in(null())),
            None
        );
    }

    #[test]
    fn quantified_subquery_operator() {
        let integer = || non_null(ExpressionType::Int4);
        let select = |columns: Vec<Expression>| {
            SelectStatement::from(
                SimpleSelect::builder()
                    .selects(columns.into_iter().map(SelectExpression::new).collect())
                    .build(),
            )
        };
        let wide = || select(vec![non_null(ExpressionType::Int8)]);

        assert_eq!(operator_function(&integer().r#in(wide())), Some("int48eq"));
        // a row constructor of one field is that field.
        assert_eq!(
            operator_function(&Expression::row([integer()]).grouped().r#in(wide())),
            Some("int48eq")
        );
        // more than one field resolves an operator for every column.
        assert_eq!(
            operator_function(
                &Expression::row([integer(), integer()]).r#in(select(vec![integer(), integer()]))
            ),
            None
        );
        assert_eq!(
            operator_function(&Expression::row([integer(), integer()]).r#in(wide())),
            None
        );

        // an untyped output column is `text`.
        assert_eq!(
            operator_function(&non_null(ExpressionType::TEXT).r#in(select(vec![null()]))),
            Some("texteq")
        );
        assert_eq!(
            operator_function(&integer().r#in(select(vec![null()]))),
            None
        );
    }

    #[test]
    fn arithmetic_type() {
        let add = |left, right| {
            Expression::new(ExpressionKind::Binary(BinaryExpression::new(
                BinaryOperator::Add,
                Box::new(non_null(left)),
                Box::new(non_null(right)),
            )))
            .info
            .r#type
        };

        let ascending = [
            ExpressionType::Int4,
            ExpressionType::Int8,
            ExpressionType::Numeric,
            ExpressionType::Float8,
        ];
        for (index, lesser) in ascending.iter().enumerate() {
            for greater in &ascending[index..] {
                assert_eq!(add(lesser.clone(), greater.clone()), *greater);
                assert_eq!(add(greater.clone(), lesser.clone()), *greater);
            }
        }
        assert_eq!(
            add(ExpressionType::TimestampTz, ExpressionType::TimestampTz),
            ExpressionType::Unknown
        );
        assert_eq!(
            add(ExpressionType::Untyped, ExpressionType::Int8),
            ExpressionType::Int8
        );
        assert_eq!(
            add(ExpressionType::Unknown, ExpressionType::Int8),
            ExpressionType::Unknown
        );
    }

    #[test]
    fn operator_untyped_operand() {
        let jsonb = || non_null(ExpressionType::JsonB);

        // Postgres reads an untyped key as `text`, and a key of a type it knows may be `int4`.
        let untyped = jsonb().json_access(untyped());
        assert_eq!(operator_function(&untyped), Some("jsonb_object_field"));

        // every form of `->>` returns `text`, while `->` returns `json` for a `json` operand.
        let unknown = jsonb().json_access(non_null(ExpressionType::Unknown));
        assert_eq!(operator_function(&unknown), None);
        assert_info(
            &unknown,
            ExpressionType::Unknown,
            ExpressionNullability::Nullable,
        );

        let unknown = jsonb().json_access_as_text(non_null(ExpressionType::Unknown));
        assert_eq!(operator_function(&unknown), None);
        assert_info(
            &unknown,
            ExpressionType::TEXT,
            ExpressionNullability::Nullable,
        );
    }

    #[test]
    fn operator_range_contains_element() {
        let contains =
            non_null(ExpressionType::TstzRange).contains(non_null(ExpressionType::TimestampTz));

        assert_eq!(operator_function(&contains), Some("range_contains_elem"));
    }

    #[test]
    fn boolean_connective_nullability() {
        let boolean = |nullability| operand(ExpressionType::Bool, nullability);

        assert_info(
            &Expression::all(Vec::new()),
            ExpressionType::Bool,
            ExpressionNullability::NonNull,
        );
        assert_eq!(
            Expression::any(vec![
                boolean(ExpressionNullability::NonNull),
                boolean(ExpressionNullability::NonNull),
            ])
            .info
            .nullability,
            ExpressionNullability::NonNull
        );
        assert_eq!(
            Expression::all(vec![boolean(ExpressionNullability::NonNull), null()])
                .info
                .nullability,
            ExpressionNullability::Nullable
        );
        assert_eq!(
            Expression::any(vec![null(), null()]).info.nullability,
            ExpressionNullability::Null
        );
        assert_info(
            &boolean(ExpressionNullability::Nullable).is_null(),
            ExpressionType::Bool,
            ExpressionNullability::NonNull,
        );
        assert_eq!(null().not().info.nullability, ExpressionNullability::Null);
    }

    #[test]
    fn case_when_results() {
        let condition = || non_null(ExpressionType::Bool);

        assert_info(
            &Expression::case_when([(condition(), non_null(ExpressionType::Int4))], None),
            ExpressionType::Int4,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &Expression::case_when(
                [(condition(), non_null(ExpressionType::Int4))],
                Some(non_null(ExpressionType::Int4)),
            ),
            ExpressionType::Int4,
            ExpressionNullability::NonNull,
        );
        assert_info(
            &Expression::case_when(
                [
                    (condition(), null()),
                    (condition(), non_null(ExpressionType::JsonB)),
                ],
                Some(null()),
            ),
            ExpressionType::JsonB,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &Expression::case_when(
                [(condition(), non_null(ExpressionType::Int4))],
                Some(non_null(ExpressionType::JsonB)),
            ),
            ExpressionType::Unknown,
            ExpressionNullability::NonNull,
        );
        assert_info(
            &Expression::case_when([(condition(), null())], None),
            ExpressionType::TEXT,
            ExpressionNullability::Null,
        );
    }

    #[test]
    fn coalesce_operands() {
        let nullable_bool = || operand(ExpressionType::Bool, ExpressionNullability::Nullable);

        assert_info(
            &nullable_bool().coalesce(Constant::Boolean(false)),
            ExpressionType::Bool,
            ExpressionNullability::NonNull,
        );
        assert_info(
            &nullable_bool().coalesce(nullable_bool()),
            ExpressionType::Bool,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &null().coalesce(nullable_bool()),
            ExpressionType::Bool,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &null().coalesce(null()),
            ExpressionType::TEXT,
            ExpressionNullability::Null,
        );
        assert_eq!(
            nullable_bool().coalesce(untyped()).info.r#type,
            ExpressionType::Bool
        );
    }

    #[test]
    fn function_argument_nullability() {
        assert_info(
            &non_null(ExpressionType::Int4).floor(),
            ExpressionType::Unknown,
            ExpressionNullability::NonNull,
        );
        assert_info(
            &operand(ExpressionType::Numeric, ExpressionNullability::Nullable).trunc(),
            ExpressionType::Numeric,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &null().json_typeof(),
            ExpressionType::TEXT,
            ExpressionNullability::Null,
        );
        assert_info(
            &non_null(ExpressionType::JsonB).json_extract("key"),
            ExpressionType::JsonB,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &non_null(ExpressionType::Unknown).json_extract("key"),
            ExpressionType::Unknown,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &non_null(ExpressionType::TimestampTz).extract_epoch_ms(),
            ExpressionType::Int8,
            ExpressionNullability::NonNull,
        );
    }

    #[test]
    fn range_bound() {
        let bound = |range: Expression| {
            [
                Expression::from(Function::Lower(Box::new(range.clone()))),
                Expression::from(Function::Upper(Box::new(range))),
            ]
        };

        for bound in bound(non_null(ExpressionType::TstzRange)) {
            assert_info(
                &bound,
                ExpressionType::TimestampTz,
                ExpressionNullability::Nullable,
            );
        }
        for bound in bound(non_null(ExpressionType::TEXT)) {
            assert_info(
                &bound,
                ExpressionType::Unknown,
                ExpressionNullability::Nullable,
            );
        }
    }

    #[test]
    fn scalar_subquery_output() {
        let scalar = |selects: Vec<Expression>| {
            Expression::select(
                SimpleSelect::builder()
                    .selects(selects.into_iter().map(SelectExpression::new).collect())
                    .build()
                    .into(),
            )
        };

        assert_info(
            &scalar(vec![non_null(ExpressionType::Int4)]),
            ExpressionType::Int4,
            ExpressionNullability::Nullable,
        );
        assert_info(
            &scalar(vec![null()]),
            ExpressionType::TEXT,
            ExpressionNullability::Null,
        );
        assert_info(
            &scalar(vec![
                non_null(ExpressionType::Int4),
                non_null(ExpressionType::Int4),
            ]),
            ExpressionType::Unknown,
            ExpressionNullability::Nullable,
        );
    }

    #[test]
    fn continuation_field() {
        let field = |name: &'static str| {
            non_null(ExpressionType::Continuation)
                .field_access(Identifier::from(name))
                .info
        };
        let nullable = |r#type| ExpressionInfo::new(r#type, ExpressionNullability::Nullable);

        assert_eq!(field("filter"), nullable(ExpressionType::Bool));
        assert_eq!(field("block"), nullable(ExpressionType::Int4));
        assert_eq!(
            field("locals"),
            nullable(ExpressionType::array(ExpressionType::Int4))
        );
        assert_eq!(
            field("values"),
            nullable(ExpressionType::array(ExpressionType::JsonB))
        );
        assert_eq!(field("row"), nullable(ExpressionType::Unknown));
        assert_eq!(
            non_null(ExpressionType::Row(Box::default()))
                .field_access(Identifier::from("filter"))
                .info,
            nullable(ExpressionType::Unknown)
        );
    }

    #[test]
    fn cast_json_null() {
        let jsonb = || non_null(ExpressionType::JsonB);

        for target in [
            PostgresType::Bool,
            PostgresType::Int4,
            PostgresType::Int8,
            PostgresType::Float8,
            PostgresType::Numeric,
        ] {
            assert_eq!(
                jsonb().cast(target.clone()).info.nullability,
                ExpressionNullability::Nullable
            );
            assert_eq!(
                non_null(ExpressionType::Unknown)
                    .cast(target)
                    .info
                    .nullability,
                ExpressionNullability::Nullable
            );
        }

        assert_eq!(
            jsonb().cast(PostgresType::Text).info.nullability,
            ExpressionNullability::NonNull
        );
        assert_eq!(
            non_null(ExpressionType::TEXT)
                .cast(PostgresType::Int4)
                .info
                .nullability,
            ExpressionNullability::NonNull
        );
        assert_eq!(
            operand(ExpressionType::JsonB, ExpressionNullability::Null)
                .cast(PostgresType::Bool)
                .info
                .nullability,
            ExpressionNullability::Null
        );
    }

    #[test]
    fn result_type_null() {
        let condition = || non_null(ExpressionType::Bool);
        let typed_null = || null().cast(PostgresType::Numeric);

        assert_info(
            &typed_null().coalesce(non_null(ExpressionType::Int4)),
            ExpressionType::Numeric,
            ExpressionNullability::NonNull,
        );
        assert_eq!(
            Expression::case_when(
                [(condition(), typed_null())],
                Some(non_null(ExpressionType::Int4)),
            )
            .info
            .r#type,
            ExpressionType::Numeric
        );
        // an untyped operand takes the type of the other argument.
        assert_eq!(
            operand(ExpressionType::Untyped, ExpressionNullability::Null)
                .coalesce(non_null(ExpressionType::Int4))
                .info
                .r#type,
            ExpressionType::Int4
        );
        // other expressions of unknown type remain unknown.
        let untyped_sum = Expression::new(ExpressionKind::Binary(BinaryExpression::new(
            BinaryOperator::Add,
            Box::new(non_null(ExpressionType::TimestampTz)),
            Box::new(non_null(ExpressionType::TimestampTz)),
        )));
        assert_eq!(
            untyped_sum
                .coalesce(non_null(ExpressionType::Int4))
                .info
                .r#type,
            ExpressionType::Unknown
        );
        assert_eq!(
            null()
                .grouped()
                .coalesce(non_null(ExpressionType::Int4))
                .info
                .r#type,
            ExpressionType::Int4
        );
    }

    #[test]
    fn result_type_array() {
        let array = |element| ExpressionType::Array(Box::new(element));
        let common = |left, right| {
            non_null(array(left))
                .coalesce(non_null(array(right)))
                .info
                .r#type
        };

        assert_eq!(
            common(ExpressionType::Int4, ExpressionType::Int8),
            array(ExpressionType::Int8)
        );
        assert_eq!(
            common(ExpressionType::Float8, ExpressionType::Numeric),
            array(ExpressionType::Float8)
        );
        // Postgres has no common type for `text[]` and `int4[]`.
        assert_eq!(
            common(ExpressionType::TEXT, ExpressionType::Int4),
            ExpressionType::Unknown
        );
    }

    #[test]
    fn concatenate_type() {
        let concatenate = |left, right| non_null(left).concatenate(non_null(right));
        let text_array = ExpressionType::Array(Box::new(ExpressionType::TEXT));

        // `(int4 || text) || text[]` prepends the concatenated text to the array.
        assert_eq!(
            concatenate(ExpressionType::Int4, ExpressionType::TEXT)
                .concatenate(non_null(text_array.clone()))
                .info
                .r#type,
            text_array
        );
        // Postgres has no `int4 || int4`.
        assert_eq!(
            concatenate(ExpressionType::Int4, ExpressionType::Int4)
                .concatenate(non_null(ExpressionType::TEXT))
                .info
                .r#type,
            ExpressionType::Unknown
        );
        assert_eq!(
            concatenate(ExpressionType::Untyped, ExpressionType::Int4)
                .info
                .r#type,
            ExpressionType::TEXT
        );
    }

    #[test]
    fn concatenate_nullability() {
        let array = |nullability| {
            operand(
                ExpressionType::Array(Box::new(ExpressionType::Int4)),
                nullability,
            )
        };
        let nullability =
            |left: Expression, right: Expression| left.concatenate(right).info.nullability;

        // `array_cat`
        assert_eq!(
            nullability(
                array(ExpressionNullability::Null),
                array(ExpressionNullability::NonNull),
            ),
            ExpressionNullability::NonNull
        );
        assert_eq!(
            nullability(
                array(ExpressionNullability::Null),
                array(ExpressionNullability::Nullable),
            ),
            ExpressionNullability::Nullable
        );
        assert_eq!(
            nullability(
                array(ExpressionNullability::Null),
                array(ExpressionNullability::Null),
            ),
            ExpressionNullability::Null
        );

        // `array_append` and `array_prepend`
        assert_eq!(
            nullability(
                array(ExpressionNullability::Null),
                null().cast(PostgresType::Int4),
            ),
            ExpressionNullability::NonNull
        );
        assert_eq!(
            nullability(
                null().cast(PostgresType::Int4),
                array(ExpressionNullability::Nullable),
            ),
            ExpressionNullability::NonNull
        );

        // unresolved
        assert_eq!(
            nullability(non_null(ExpressionType::Unknown), null()),
            ExpressionNullability::Nullable
        );
        assert_eq!(
            nullability(
                non_null(ExpressionType::Unknown),
                non_null(ExpressionType::Unknown),
            ),
            ExpressionNullability::NonNull
        );

        // `textcat` and `anytextcat`
        assert_eq!(
            nullability(
                non_null(ExpressionType::TEXT),
                null().cast(PostgresType::Text),
            ),
            ExpressionNullability::Null
        );
        assert_eq!(
            nullability(
                non_null(ExpressionType::JsonB),
                non_null(ExpressionType::TEXT),
            ),
            ExpressionNullability::NonNull
        );
    }

    #[test]
    fn result_type_bit() {
        let bit = |width| ExpressionType::Bit {
            width: NonZero::new(width),
        };
        let common = |left, right| non_null(left).coalesce(non_null(right)).info.r#type;

        assert_eq!(common(bit(3), bit(3)), bit(3));
        // `bit` values of different widths keep their own width under the type `bit`.
        assert_eq!(common(bit(3), bit(1)), ExpressionType::Bit { width: None });
        assert_eq!(
            bit(3).to_postgres_type(),
            NonZero::new(3).map(|width| PostgresType::Bit { width })
        );
        assert_eq!(ExpressionType::Bit { width: None }.to_postgres_type(), None);
    }

    #[test]
    fn collate_type() {
        let text_array = ExpressionType::Array(Box::new(ExpressionType::TEXT));
        let stated = ExpressionType::TEXT.with_collation(Collation::C);
        let collated = || non_null(ExpressionType::TEXT).collate(Collation::C);

        assert_eq!(collated().info.r#type, stated);
        assert_info(
            &non_null(text_array.clone()).collate(Collation::C),
            text_array.with_collation(Collation::C),
            ExpressionNullability::NonNull,
        );
        assert_eq!(
            untyped().collate(Collation::C).info,
            ExpressionInfo::new(ExpressionType::Untyped, ExpressionNullability::Nullable)
        );

        // a stated collation carries over to a collatable result.
        for expression in [
            collated().concatenate(non_null(ExpressionType::TEXT)),
            non_null(ExpressionType::TEXT).coalesce(collated()),
            Expression::from(Function::Md5(Box::new(collated()))),
            collated().cast(PostgresType::Text),
        ] {
            assert_eq!(expression.info.r#type, stated);
        }

        // `jsonb` and `uuid` are not collatable, and text made from them starts without one.
        assert_eq!(
            collated().to_jsonb().json_extract_text().info.r#type,
            ExpressionType::TEXT
        );
        assert_eq!(
            collated()
                .cast(PostgresType::Uuid)
                .cast(PostgresType::Text)
                .info
                .r#type
                .collation(),
            None
        );
    }

    #[test]
    fn array_dimensions() {
        let nested =
            PostgresType::Array(Box::new(PostgresType::Array(Box::new(PostgresType::Int4))));
        let array = ExpressionType::Array(Box::new(ExpressionType::Int4));
        let index = NonZero::<usize>::MIN;

        let cast = null().cast(nested);
        assert_eq!(cast.info.r#type, array);
        assert_eq!(cast.array_element(index).info.r#type, ExpressionType::Int4);

        assert_eq!(
            Expression::from(Function::ArrayLiteral {
                elements: Vec::new(),
                element_type: PostgresType::Array(Box::new(PostgresType::Int4)),
            })
            .info
            .r#type,
            array
        );
        assert_eq!(
            ExpressionType::Array(Box::new(array.clone())).to_catalog_type(),
            array.to_catalog_type()
        );
        assert_eq!(
            non_null(ExpressionType::Array(Box::new(array)))
                .array_element(index)
                .info
                .r#type,
            ExpressionType::Int4
        );
    }

    #[test]
    fn substring_type() {
        let substring = |string| {
            Expression::from(Function::Substring {
                string: Box::new(non_null(string)),
                start: Box::new(Expression::from(Constant::U32(2))),
            })
            .info
            .r#type
        };

        assert_eq!(substring(ExpressionType::TEXT), ExpressionType::TEXT);
        assert_eq!(
            substring(ExpressionType::Bit { width: None }),
            ExpressionType::Unknown
        );
        assert_eq!(substring(ExpressionType::Unknown), ExpressionType::Unknown);
    }

    #[test]
    fn boolean_connective_single_operand() {
        assert_info(
            &Expression::all(vec![null()]),
            ExpressionType::Untyped,
            ExpressionNullability::Null,
        );
        assert_info(
            &Expression::any(vec![non_null(ExpressionType::Unknown)]),
            ExpressionType::Unknown,
            ExpressionNullability::NonNull,
        );
        assert_info(
            &Expression::all(vec![non_null(ExpressionType::Bool)]),
            ExpressionType::Bool,
            ExpressionNullability::NonNull,
        );
    }

    #[test]
    fn recompute_info_changed_operand() {
        let mut comparison = non_null(ExpressionType::Int4).equal(non_null(ExpressionType::Int4));

        let ExpressionKind::Binary(binary) = &mut comparison.kind else {
            unreachable!("`equal` builds a binary expression")
        };
        *binary.right = null();
        assert_eq!(comparison.info.nullability, ExpressionNullability::NonNull);

        comparison.recompute_info();
        assert_eq!(comparison.info.nullability, ExpressionNullability::Null);
    }

    #[test]
    fn recompute_info_operator() {
        let mut comparison = non_null(ExpressionType::Int4).equal(non_null(ExpressionType::Int4));
        assert_eq!(operator_function(&comparison), Some("int4eq"));

        let ExpressionKind::Binary(binary) = &mut comparison.kind else {
            unreachable!("`equal` builds a binary expression")
        };
        *binary.right = non_null(ExpressionType::Int8);
        assert_eq!(operator_function(&comparison), Some("int4eq"));

        comparison.recompute_info();
        assert_eq!(operator_function(&comparison), Some("int48eq"));

        let array = |element| non_null(ExpressionType::Array(Box::new(element)));
        let mut membership = non_null(ExpressionType::Int4).r#in(array(ExpressionType::Int4));
        assert_eq!(operator_function(&membership), Some("int4eq"));

        let ExpressionKind::Quantified(quantified) = &mut membership.kind else {
            unreachable!("`in` builds a quantified expression")
        };
        quantified.right = array(ExpressionType::Int8).into();
        assert_eq!(operator_function(&membership), Some("int4eq"));

        membership.recompute_info();
        assert_eq!(operator_function(&membership), Some("int48eq"));
    }

    #[test]
    fn parameter_cast() {
        let mut parameter = Expression::parameter(
            ParameterIndex::MIN,
            PostgresType::Bool,
            ExpressionNullability::NonNull,
        );
        assert_eq!(parameter.transpile_to_string(), "($1::bool)");

        parameter.recompute_info();
        assert_info(
            &parameter,
            ExpressionType::Bool,
            ExpressionNullability::NonNull,
        );
    }

    #[test]
    fn recompute_info_stated_leaf() {
        let mut parameter = non_null(ExpressionType::Uuid);
        parameter.recompute_info();

        assert_info(
            &parameter,
            ExpressionType::Uuid,
            ExpressionNullability::NonNull,
        );
    }

    #[test]
    fn fold_rebuilt_info() {
        struct NullConstants;

        impl Fold for NullConstants {
            type Output<T> = Result<T, !>;
            type Residual = Result<!, !>;

            fn fold_constant(&mut self, _: Constant) -> Result<Constant, !> {
                Ok(Constant::Null)
            }
        }

        let folded = non_null(ExpressionType::Int4)
            .equal(Constant::U32(1))
            .grouped()
            .fold(&mut NullConstants);

        assert_info(&folded, ExpressionType::Bool, ExpressionNullability::Null);

        let ExpressionKind::Grouped(comparison) = folded.kind else {
            unreachable!("the fold keeps the kind of each expression")
        };
        let ExpressionKind::Binary(binary) = comparison.kind else {
            unreachable!("the fold keeps the kind of each expression")
        };
        assert_info(
            &binary.left,
            ExpressionType::Int4,
            ExpressionNullability::NonNull,
        );
    }
}
