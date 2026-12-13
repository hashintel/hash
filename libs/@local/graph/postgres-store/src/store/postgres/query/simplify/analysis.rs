//! Expression analyses that decide which rewrites are sound.

use crate::store::postgres::query::{
    ColumnReference, Constant, Expression, ExpressionCardinality, ExpressionKind,
    ExpressionReferences, FunctionKind, PostgresType, TextLiteral, UnaryExpression, UnaryOperator,
    Visitor,
};

const JSON_NULL_TEXT: TextLiteral = TextLiteral::new("null").expect("should not contain NUL");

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

/// Reports whether `expression` is an aggregate call over a column.
pub(super) fn is_column_aggregate(expression: &Expression) -> bool {
    expression.info.references == ExpressionReferences::Column
        && matches!(
            &expression.kind,
            ExpressionKind::Function(function) if matches!(function.kind(), FunctionKind::Aggregate)
        )
}

/// Column references of an expression and of every subquery nested inside it.
struct ColumnReferences<'ast>(Vec<&'ast ColumnReference<'ast>>);

impl<'ast> Visitor<'ast> for ColumnReferences<'ast> {
    type Result = Result<(), !>;

    fn visit_column_reference<'id>(&mut self, column: &'ast ColumnReference<'id>) -> Self::Result {
        self.0.push(column);

        Ok(())
    }
}

/// Reports whether `rewritten` holds every column reference of `original`.
pub(super) fn keeps_column_references(original: &Expression, rewritten: &Expression) -> bool {
    let references = |expression| {
        let mut references = ColumnReferences(Vec::new());
        Ok(()) = references.visit_expression(expression);

        references.0
    };

    let kept = references(rewritten);

    references(original)
        .into_iter()
        .all(|reference| kept.contains(&reference))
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
