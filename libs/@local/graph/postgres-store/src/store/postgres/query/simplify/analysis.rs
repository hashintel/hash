//! Expression analyses that decide which rewrites are sound.

use core::mem;

use crate::store::postgres::query::{
    ColumnReference, Constant, Expression, ExpressionCardinality, ExpressionCollation,
    ExpressionKind, ExpressionReferences, ExpressionType, Function, FunctionKind, PostgresType,
    SelectStatement, TextLiteral, UnaryExpression, UnaryOperator, Visitor, ast::visit,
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

/// Column references of an expression, grouped by the query that holds them.
struct ColumnReferences<'ast> {
    /// References of the query being walked, which is the expression itself outside any subquery.
    current: Vec<&'ast ColumnReference<'ast>>,
    /// References of each subquery nested inside the expression, in the order their walks end.
    nested: Vec<Vec<&'ast ColumnReference<'ast>>>,
}

impl<'ast> Visitor<'ast> for ColumnReferences<'ast> {
    type Result = Result<(), !>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        if expression.info.references == ExpressionReferences::Nothing {
            return Ok(());
        }

        visit::r#ref::walk_expression(self, expression)
    }

    fn visit_select_statement(&mut self, select: &'ast SelectStatement) -> Self::Result {
        let enclosing = mem::take(&mut self.current);
        Ok(()) = visit::r#ref::walk_select_statement(self, select);
        let subquery = mem::replace(&mut self.current, enclosing);

        self.nested.push(subquery);

        Ok(())
    }

    fn visit_column_reference<'id>(&mut self, column: &'ast ColumnReference<'id>) -> Self::Result {
        self.current.push(column);

        Ok(())
    }
}

/// Reports whether `rewritten` holds every column reference of `original` in the same query.
///
/// A name resolves to one column within a query, and the same name in a subquery can resolve to
/// another.
pub(super) fn keeps_column_references(original: &Expression, rewritten: &Expression) -> bool {
    let references = |expression| {
        let mut references = ColumnReferences {
            current: Vec::new(),
            nested: Vec::new(),
        };
        Ok(()) = references.visit_expression(expression);

        references.nested.push(references.current);
        references.nested
    };

    let (original, kept) = (references(original), references(rewritten));

    original.len() == kept.len()
        && original
            .iter()
            .zip(&kept)
            .all(|(original, kept)| original.iter().all(|reference| kept.contains(reference)))
}

/// Counts aggregate calls over columns across an expression and its nested subqueries.
struct ColumnAggregates(usize);

impl<'ast> Visitor<'ast> for ColumnAggregates {
    type Result = Result<(), !>;

    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        if matches!(function.kind(), FunctionKind::Aggregate)
            && ExpressionReferences::of_function(function) == ExpressionReferences::Column
        {
            self.0 += 1;
        }

        visit::r#ref::walk_function(self, function)
    }
}

/// Reports whether `rewritten` holds as many aggregate calls over a column as `original`.
pub(super) fn keeps_column_aggregates(original: &Expression, rewritten: &Expression) -> bool {
    let aggregates = |expression| {
        let mut aggregates = ColumnAggregates(0);
        Ok(()) = aggregates.visit_expression(expression);

        aggregates.0
    };

    aggregates(original) == aggregates(rewritten)
}

fn is_collated_null(expression: &Expression) -> bool {
    expression.info.r#type == ExpressionType::Untyped
        && expression.info.collation != ExpressionCollation::None
}

/// Collects the leaf operands contributing to an unknown collation on `expression`.
///
/// Stops at any operand whose collation is already known (and skips `None` and `Default`).
fn collation_operands<'ast>(expression: &'ast Expression, operands: &mut Vec<&'ast Expression>) {
    let expression = expression.ungrouped();

    match expression.info.collation {
        ExpressionCollation::None | ExpressionCollation::Default => return,
        ExpressionCollation::Implicit(_) | ExpressionCollation::Explicit(_) => {
            operands.push(expression);
            return;
        }
        ExpressionCollation::Unknown => {}
    }

    // `COLLATE` on an untyped `NULL` branch only takes effect if the branches resolve to a
    // collatable type, which an unknown-typed `CASE` or `COALESCE` leaves open.
    // - https://www.postgresql.org/docs/current/typeconv-union-case.html
    let is_unresolved = expression.info.r#type == ExpressionType::Unknown;

    match &expression.kind {
        ExpressionKind::Cast(inner, _) => collation_operands(inner, operands),
        ExpressionKind::CaseWhen {
            conditions,
            else_result,
        } => {
            let results = || {
                conditions
                    .iter()
                    .map(|(_, result)| result)
                    .chain(else_result.as_deref())
            };

            if is_unresolved && results().any(is_collated_null) {
                operands.push(expression);
            } else {
                for result in results() {
                    collation_operands(result, operands);
                }
            }
        }
        ExpressionKind::Function(Function::Coalesce(primary, fallback)) => {
            if is_unresolved && (is_collated_null(primary) || is_collated_null(fallback)) {
                operands.push(expression);
            } else {
                collation_operands(primary, operands);
                collation_operands(fallback, operands);
            }
        }
        // treat any other expression as an opaque collation operand.
        ExpressionKind::ColumnReference(_)
        | ExpressionKind::Parameter(_)
        | ExpressionKind::Constant(_)
        | ExpressionKind::Function(_)
        | ExpressionKind::Window(..)
        | ExpressionKind::Collate(..)
        | ExpressionKind::FieldAccess { .. }
        | ExpressionKind::ArrayElement { .. }
        | ExpressionKind::ArraySlice { .. }
        | ExpressionKind::Row(_)
        | ExpressionKind::Select(_)
        | ExpressionKind::Exists(_)
        | ExpressionKind::Unary(_)
        | ExpressionKind::Binary(_)
        | ExpressionKind::Quantified(_)
        | ExpressionKind::Variadic(_)
        | ExpressionKind::Grouped(_)
        | ExpressionKind::StartsWith(..)
        | ExpressionKind::EndsWith(..)
        | ExpressionKind::ContainsSegment(..) => operands.push(expression),
    }
}

/// Reports whether `rewritten` derives the same collation as `original`.
///
/// Two [`ExpressionCollation::Unknown`] expressions match when they combine the same set of leaf
/// collation operands.
pub(super) fn keeps_collation(original: &Expression, rewritten: &Expression) -> bool {
    if original.info.collation != rewritten.info.collation {
        return false;
    }

    if original.info.collation != ExpressionCollation::Unknown {
        return true;
    }

    let operands = |expression| {
        let mut operands = Vec::new();
        collation_operands(expression, &mut operands);

        operands
    };

    let (original, kept) = (operands(original), operands(rewritten));

    original.iter().all(|operand| kept.contains(operand))
        && kept.iter().all(|operand| original.contains(operand))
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
