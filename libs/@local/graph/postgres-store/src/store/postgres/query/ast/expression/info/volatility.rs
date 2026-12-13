use core::ops::ControlFlow;

use crate::store::postgres::query::{
    Expression, ExpressionKind, FromItem, Function, QuantifiedExpression, QuantifiedOperand,
    TableSample, Visitor, ast::visit,
};

/// Postgres volatility category of an [`Expression`].
///
/// Classifies whether evaluating the expression again can yield a different value. An expression
/// takes the highest category among the functions it calls and the subqueries it holds.
///
/// The variants form a chain under [`Self::join`], and each one covers the ones before it.
///
/// See <https://www.postgresql.org/docs/current/xfunc-volatility.html>.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionVolatility {
    /// Always yields the same value for the same operands.
    Immutable,
    /// Yields the same value for the same operands within a single statement.
    Stable,
    /// May yield a different value on every evaluation, even within one statement.
    Volatile,
}

impl ExpressionVolatility {
    /// Least upper bound of `self` and `other`.
    #[inline]
    #[must_use]
    pub const fn join(self, other: Self) -> Self {
        match (self, other) {
            (Self::Volatile, _) | (_, Self::Volatile) => Self::Volatile,
            (Self::Stable, _) | (_, Self::Stable) => Self::Stable,
            (Self::Immutable, Self::Immutable) => Self::Immutable,
        }
    }

    // volatility of the node of `kind` itself, without its operands.
    const fn of_node(kind: &ExpressionKind) -> Self {
        match kind {
            // a subquery with `LIMIT` and no `ORDER BY` can return different rows across
            // evaluations; treated conservatively.
            // - https://www.postgresql.org/docs/current/queries-limit.html
            ExpressionKind::Select(_)
            | ExpressionKind::Quantified(QuantifiedExpression {
                right: QuantifiedOperand::Subquery(_),
                ..
            }) => Self::Volatile,

            // none of these operators, casts, or syntax forms are `VOLATILE`; `visit_function`
            // checks calls and `visit_from_item` the tables of an `EXISTS` subquery.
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
            | ExpressionKind::ContainsSegment(..) => Self::Immutable,
        }
    }

    /// Volatility of an expression of `kind`, joined with the volatility of its operands.
    pub(crate) fn of(kind: &ExpressionKind) -> Self {
        let mut visitor = VolatilityVisitor {
            volatility: Self::Immutable,
        };

        if visitor.join(Self::of_node(kind)).is_continue() {
            // a break only ends the walk early; the visitor holds the result either way.
            let (ControlFlow::Continue(()) | ControlFlow::Break(())) =
                visit::r#ref::walk_expression_kind(&mut visitor, kind);
        }

        visitor.volatility
    }
}

/// Visitor that joins the volatility of one node with the volatility its operands already carry.
///
/// Stops at every operand instead of walking into it. It does walk the statement of a subquery,
/// whose clauses carry no volatility of their own, down to the expressions inside. Breaks once
/// [`ExpressionVolatility::Volatile`] is reached.
struct VolatilityVisitor {
    volatility: ExpressionVolatility,
}

impl VolatilityVisitor {
    const fn join(&mut self, volatility: ExpressionVolatility) -> ControlFlow<()> {
        self.volatility = self.volatility.join(volatility);

        match self.volatility {
            ExpressionVolatility::Immutable | ExpressionVolatility::Stable => {
                ControlFlow::Continue(())
            }
            ExpressionVolatility::Volatile => ControlFlow::Break(()),
        }
    }
}

impl<'ast> Visitor<'ast> for VolatilityVisitor {
    type Result = ControlFlow<()>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        // we do not descend further here, on purpose, otherwise we would defeat the point of us
        // tracking the volatility of an expression.
        self.join(expression.info.volatility)
    }

    fn visit_from_item<'id>(&mut self, from_item: &'ast FromItem<'id>) -> Self::Result {
        self.join(match from_item {
            // `TABLESAMPLE` without `REPEATABLE` draws a new random sample for every scan of the
            // table.
            // - https://www.postgresql.org/docs/current/sql-select.html#SQL-FROM
            FromItem::Table {
                tablesample:
                    Some(TableSample {
                        repeatable_seed: None,
                        ..
                    }),
                ..
            } => ExpressionVolatility::Volatile,

            // every scan of a table within one statement reads the same snapshot, and a later
            // statement can read other rows.
            // - https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED
            FromItem::Table { .. } => ExpressionVolatility::Stable,

            // the walk visits the statement, function, or joined items.
            FromItem::Subquery { .. }
            | FromItem::Function { .. }
            | FromItem::JoinOn { .. }
            | FromItem::JoinUsing { .. }
            | FromItem::CrossJoin { .. }
            | FromItem::NaturalJoin { .. } => ExpressionVolatility::Immutable,
        })?;

        visit::r#ref::walk_from_item(self, from_item)
    }

    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        self.join(function.volatility())?;

        visit::r#ref::walk_function(self, function)
    }
}
