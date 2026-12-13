//! Derivation of [`ExpressionEffects`] from the syntax of an [`Expression`] and its operands.

mod conversion;
mod fallibility;
#[cfg(test)]
mod tests;

use core::mem;

use self::fallibility::{
    is_fallible, is_fallible_binary, is_fallible_function, is_fallible_quantified,
    is_fallible_unary,
};
use super::{
    BinaryExpression, Expression, ExpressionKind, Function, FunctionKind, QuantifiedExpression,
    QuantifiedOperand, UnaryExpression, Volatility,
};
use crate::store::postgres::query::{
    ColumnReference, FromItem, SelectClause, SelectStatement, TableSample, Visitor, ast::visit,
};

/// Queries whose row count depends on an [`Expression`].
///
/// An aggregate collapses the rows of its query into one row per group, and a set-returning
/// function expands one row into several. Dropping an expression that holds either changes how many
/// rows that query yields.
///
/// The variants form a chain under [`Self::join`], and each one covers the ones before it.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionCardinality {
    /// Holds no aggregate or set-returning function of its own query or of an enclosing one.
    Unaffected,
    /// Holds an aggregate or set-returning function of its own query.
    Query,
    /// Holds an aggregate over a column.
    ///
    /// An aggregate belongs to the query of the columns in its arguments, which can be a query that
    /// encloses the one it is written in. Columns are not resolved to their query. The aggregate
    /// counts for its own query and for every enclosing one.
    ///
    /// - <https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES>
    Enclosing,
}

impl ExpressionCardinality {
    /// Least upper bound of `self` and `other`.
    #[inline]
    #[must_use]
    pub const fn join(self, other: Self) -> Self {
        match (self, other) {
            (Self::Enclosing, _) | (_, Self::Enclosing) => Self::Enclosing,
            (Self::Query, _) | (_, Self::Query) => Self::Query,
            (Self::Unaffected, Self::Unaffected) => Self::Unaffected,
        }
    }

    /// Cardinality as the query enclosing the expression's own query sees it.
    ///
    /// Only [`Self::Enclosing`] carries over a subquery boundary.
    #[inline]
    #[must_use]
    pub const fn enclosing(self) -> Self {
        match self {
            Self::Unaffected | Self::Query => Self::Unaffected,
            Self::Enclosing => Self::Enclosing,
        }
    }
}

/// Static evaluation effects tracked for an [`Expression`].
///
/// Describes what evaluating the expression can do besides yielding its value. Every effect covers
/// the expression and everything inside it, and is conservative: it is set unless the syntax and
/// the operand types rule it out.
///
/// [`Expression::new`] and [`Expression::recompute_info`] derive the effects from
/// [`Expression::kind`] and the effects of its operands.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct ExpressionEffects {
    /// Evaluation can raise an error.
    ///
    /// Assumes a well-formed statement. Plan-time errors such as a missing operator for the
    /// operand types do not count.
    pub fallible: bool,
    /// Evaluating twice within one row can yield two different values.
    ///
    /// Set by a [`Volatility::Volatile`] function, a scalar or quantified subquery, and
    /// `TABLESAMPLE` without `REPEATABLE`.
    pub volatile: bool,
    /// Holds a column reference, in the expression or in a subquery nested inside it.
    pub references_column: bool,
    /// Queries whose row count depends on the expression.
    pub cardinality: ExpressionCardinality,
}

impl ExpressionEffects {
    /// Evaluation only yields a value, such as a constant does.
    pub const NONE: Self = Self {
        fallible: false,
        volatile: false,
        references_column: false,
        cardinality: ExpressionCardinality::Unaffected,
    };
    /// Conservative default with every effect set.
    pub const UNKNOWN: Self = Self {
        fallible: true,
        volatile: true,
        references_column: true,
        cardinality: ExpressionCardinality::Enclosing,
    };

    /// Reports whether a rewrite may drop the expression without changing errors or row count.
    ///
    /// Holds when the expression is not [`Self::fallible`] and its [`Self::cardinality`] is
    /// [`ExpressionCardinality::Unaffected`].
    #[inline]
    #[must_use]
    pub const fn is_removable(self) -> bool {
        let affects_cardinality = match self.cardinality {
            ExpressionCardinality::Unaffected => false,
            ExpressionCardinality::Query | ExpressionCardinality::Enclosing => true,
        };

        !self.fallible && !affects_cardinality
    }
}

/// Reports whether the node of `expression` itself can yield different values within one row.
const fn is_volatile(expression: &Expression) -> bool {
    match &expression.kind {
        // a subquery with `LIMIT` and no `ORDER BY` can return different rows across
        // evaluations; treated conservatively.
        // - https://www.postgresql.org/docs/current/queries-limit.html
        ExpressionKind::Select(_)
        | ExpressionKind::Quantified(QuantifiedExpression {
            right: QuantifiedOperand::Subquery(_),
            ..
        }) => true,

        // none of these operators, casts, or syntax forms are `VOLATILE`; `visit_function` checks
        // calls and `visit_from_item` the tables of an `EXISTS` subquery.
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
        | ExpressionKind::ContainsSegment(..) => false,
    }
}

/// Visitor that joins the effects of one node with the effects its operands already carry.
///
/// Stops at every operand instead of walking into it. It does walk the statement of a subquery,
/// whose clauses carry no effects of their own, down to the expressions inside.
struct EffectsVisitor {
    effects: ExpressionEffects,
    /// Number of subqueries between the node and the clause being visited.
    subquery_depth: usize,
}

impl EffectsVisitor {
    const fn join_cardinality(&mut self, cardinality: ExpressionCardinality) {
        let cardinality = if self.subquery_depth == 0 {
            cardinality
        } else {
            cardinality.enclosing()
        };

        self.effects.cardinality = self.effects.cardinality.join(cardinality);
    }
}

impl<'ast> Visitor<'ast> for EffectsVisitor {
    type Result = Result<(), !>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        let ExpressionEffects {
            fallible,
            volatile,
            references_column,
            cardinality,
        } = expression.info.effects;

        self.effects.fallible |= fallible;
        self.effects.volatile |= volatile;
        self.effects.references_column |= references_column;
        self.join_cardinality(cardinality);

        // we do not descend further here, on purpose, otherwise we would defeat the point of us
        // tracking the effects of an expression.

        Ok(())
    }

    fn visit_column_reference<'id>(&mut self, _: &'ast ColumnReference<'id>) -> Self::Result {
        self.effects.references_column = true;

        Ok(())
    }

    fn visit_select_statement(&mut self, select: &'ast SelectStatement) -> Self::Result {
        self.subquery_depth += 1;
        Ok(()) = visit::r#ref::walk_select_statement(self, select);
        self.subquery_depth -= 1;

        Ok(())
    }

    fn visit_select_clause(&mut self, select_clause: &'ast SelectClause) -> Self::Result {
        // a set operation converts the columns of both sides to a common type; treated
        // conservatively.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        self.effects.fallible |= matches!(select_clause, SelectClause::SetOperation { .. });

        visit::r#ref::walk_select_clause(self, select_clause)
    }

    fn visit_from_item<'id>(&mut self, from_item: &'ast FromItem<'id>) -> Self::Result {
        // `TABLESAMPLE` without `REPEATABLE` draws a new random sample for every scan of the table.
        // - https://www.postgresql.org/docs/current/sql-select.html#SQL-FROM
        self.effects.volatile |= matches!(
            from_item,
            FromItem::Table {
                tablesample: Some(TableSample {
                    repeatable_seed: None,
                    ..
                }),
                ..
            }
        );

        visit::r#ref::walk_from_item(self, from_item)
    }

    fn visit_unary_expression(&mut self, unary: &'ast UnaryExpression) -> Self::Result {
        self.effects.fallible |= is_fallible_unary(unary);

        visit::r#ref::walk_unary_expression(self, unary)
    }

    fn visit_binary_expression(&mut self, binary: &'ast BinaryExpression) -> Self::Result {
        self.effects.fallible |= is_fallible_binary(binary);

        visit::r#ref::walk_binary_expression(self, binary)
    }

    fn visit_quantified_expression(
        &mut self,
        quantified: &'ast QuantifiedExpression,
    ) -> Self::Result {
        self.effects.fallible |= is_fallible_quantified(quantified);

        visit::r#ref::walk_quantified_expression(self, quantified)
    }

    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        self.effects.fallible |= is_fallible_function(function);

        self.effects.volatile |= match function.volatility() {
            // `IMMUTABLE` and `STABLE` functions return the same result for the same arguments
            // within a statement.
            // - https://www.postgresql.org/docs/current/xfunc-volatility.html
            Volatility::Immutable | Volatility::Stable => false,

            Volatility::Volatile => true,
        };

        // the arguments alone decide whether an aggregate is over a column.
        let references_column = mem::replace(&mut self.effects.references_column, false);
        let Ok(()) = visit::r#ref::walk_function(self, function);
        let is_over_column = self.effects.references_column;
        self.effects.references_column |= references_column;

        self.join_cardinality(match function.kind() {
            // an aggregate whose arguments contain only outer columns belongs to the nearest of
            // those outer queries. columns are not resolved to their query; any aggregate over a
            // column is treated conservatively.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
            FunctionKind::Aggregate if is_over_column => ExpressionCardinality::Enclosing,

            // aggregates collapse rows per group and set-returning functions expand rows; dropping
            // either changes row count. an aggregate called as a window function, such as `count(*)
            // OVER ()`, keeps the row count and is treated conservatively. inside a subquery both
            // only affect the row count of that subquery.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
            // - https://www.postgresql.org/docs/current/xfunc-sql.html#XFUNC-SQL-FUNCTIONS-RETURNING-SET
            FunctionKind::Aggregate | FunctionKind::SetReturning => ExpressionCardinality::Query,

            // scalar and window functions produce one value per row without changing row count.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            FunctionKind::Scalar | FunctionKind::Window => ExpressionCardinality::Unaffected,
        });

        Ok(())
    }
}

/// Derives [`ExpressionEffects`] for `expression` from its kind and the effects of its operands.
pub(super) fn derive(expression: &Expression) -> ExpressionEffects {
    let mut visitor = EffectsVisitor {
        effects: ExpressionEffects {
            fallible: is_fallible(expression),
            volatile: is_volatile(expression),
            references_column: false,
            cardinality: ExpressionCardinality::Unaffected,
        },
        subquery_depth: 0,
    };

    let Ok(()) = visit::r#ref::walk_expression(&mut visitor, expression);

    visitor.effects
}
