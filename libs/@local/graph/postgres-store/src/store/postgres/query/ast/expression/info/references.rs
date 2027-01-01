use core::ops::ControlFlow;

use crate::store::postgres::query::{
    ColumnReference, Expression, ExpressionKind, Function, Visitor, ast::visit,
};

/// What an [`Expression`] refers to outside of itself.
///
/// Covers the expression and every subquery nested inside it.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionReferences {
    /// Holds no column reference.
    Nothing,
    /// Holds a column reference, in the expression or in a subquery nested inside it.
    Column,
}

/// Visitor that breaks on the first column reference.
///
/// Stops at every operand instead of walking into it. It does walk the statement of a subquery,
/// whose clauses carry no references of their own, down to the expressions inside.
struct ReferencesVisitor;

impl<'ast> Visitor<'ast> for ReferencesVisitor {
    type Result = ControlFlow<()>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        // we do not descend further here, on purpose, otherwise we would defeat the point of us
        // tracking the references of an expression.
        match expression.info.references {
            ExpressionReferences::Nothing => ControlFlow::Continue(()),
            ExpressionReferences::Column => ControlFlow::Break(()),
        }
    }

    fn visit_column_reference<'id>(&mut self, _: &'ast ColumnReference<'id>) -> Self::Result {
        ControlFlow::Break(())
    }
}

impl ExpressionReferences {
    const fn from_walk(walk: ControlFlow<()>) -> Self {
        match walk {
            ControlFlow::Continue(()) => Self::Nothing,
            ControlFlow::Break(()) => Self::Column,
        }
    }

    /// References of the arguments of `function`.
    pub(crate) fn of_function(function: &Function) -> Self {
        Self::from_walk(visit::r#ref::walk_function(
            &mut ReferencesVisitor,
            function,
        ))
    }

    /// References of an expression of `kind`, joined with the references of its operands.
    pub(crate) fn of(kind: &ExpressionKind) -> Self {
        Self::from_walk(visit::r#ref::walk_expression_kind(
            &mut ReferencesVisitor,
            kind,
        ))
    }
}
