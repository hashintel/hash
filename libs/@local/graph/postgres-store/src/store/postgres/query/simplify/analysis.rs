//! Expression analyses that decide which rewrites are sound.

use crate::store::postgres::query::{
    Constant, Expression, ExpressionCardinality, ExpressionKind, ExpressionNullability,
    PostgresType, TextLiteral, UnaryExpression, UnaryOperator,
};

const JSON_NULL_TEXT: TextLiteral = TextLiteral::new("null").expect("should not contain NUL");

/// Reports whether `expression` is removable and evaluates to `NULL` on every row.
pub(super) fn is_removable_null(expression: &Expression) -> bool {
    expression.is_null_constant()
        || (expression.info.nullability == ExpressionNullability::Null
            && expression.info.is_removable())
}

/// Reports whether Postgres computes `expression` even where no branch selects it.
///
/// An aggregate or set-returning function is computed for its query before any `CASE` or
/// `COALESCE` around it is evaluated. Postgres skips one only inside an operand it prunes at
/// planning, such as the result of a `WHEN FALSE`.
pub(super) const fn is_computed_unselected(expression: &Expression) -> bool {
    !matches!(
        expression.info.cardinality,
        ExpressionCardinality::Unaffected
    )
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
