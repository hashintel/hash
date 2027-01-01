use core::ops::ControlFlow;

use super::ExpressionReferences;
use crate::store::postgres::query::{
    Expression, ExpressionKind, Function, FunctionKind, SelectStatement, Visitor, ast::visit,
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

    /// Cardinality of an expression of `kind`, joined with the cardinality of its operands.
    pub(crate) fn of(kind: &ExpressionKind) -> Self {
        let mut visitor = CardinalityVisitor {
            cardinality: Self::Unaffected,
            subquery_depth: 0,
        };

        // a window call computes its function over the rows of the window and keeps the row count,
        // whatever the function. its arguments and its window can still hold an aggregate of the
        // query, as in `sum(count(*)) OVER ()`.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
        let walked = if let ExpressionKind::Window(call, window) = kind
            && let ExpressionKind::Function(function) = &call.kind
        {
            match visit::r#ref::walk_function(&mut visitor, function) {
                ControlFlow::Continue(()) => visitor.visit_window_definition(window),
                ControlFlow::Break(()) => ControlFlow::Break(()),
            }
        } else {
            visit::r#ref::walk_expression_kind(&mut visitor, kind)
        };

        // a break only ends the walk early; the visitor holds the result either way.
        let (ControlFlow::Continue(()) | ControlFlow::Break(())) = walked;

        visitor.cardinality
    }
}

/// Visitor that joins the cardinality of one node with the cardinality its operands already carry.
///
/// Stops at every operand instead of walking into it. It does walk the statement of a subquery,
/// whose clauses carry no cardinality of their own, down to the expressions inside. Breaks once
/// [`ExpressionCardinality::Enclosing`] is reached.
struct CardinalityVisitor {
    cardinality: ExpressionCardinality,
    /// Number of subqueries between the node and the clause being visited.
    subquery_depth: usize,
}

impl CardinalityVisitor {
    const fn join(&mut self, cardinality: ExpressionCardinality) -> ControlFlow<()> {
        let cardinality = if self.subquery_depth == 0 {
            cardinality
        } else {
            cardinality.enclosing()
        };

        self.cardinality = self.cardinality.join(cardinality);

        match self.cardinality {
            ExpressionCardinality::Unaffected | ExpressionCardinality::Query => {
                ControlFlow::Continue(())
            }
            ExpressionCardinality::Enclosing => ControlFlow::Break(()),
        }
    }
}

impl<'ast> Visitor<'ast> for CardinalityVisitor {
    type Result = ControlFlow<()>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        // we do not descend further here, on purpose, otherwise we would defeat the point of us
        // tracking the cardinality of an expression.
        self.join(expression.info.cardinality)
    }

    fn visit_select_statement(&mut self, select: &'ast SelectStatement) -> Self::Result {
        self.subquery_depth += 1;
        visit::r#ref::walk_select_statement(self, select)?;
        self.subquery_depth -= 1;

        ControlFlow::Continue(())
    }

    fn visit_function(&mut self, function: &'ast Function) -> Self::Result {
        self.join(match function.kind() {
            // an aggregate whose arguments contain only outer columns belongs to the nearest of
            // those outer queries. columns are not resolved to their query; any aggregate over a
            // column is treated conservatively.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
            FunctionKind::Aggregate
                if ExpressionReferences::of_function(function) == ExpressionReferences::Column =>
            {
                ExpressionCardinality::Enclosing
            }

            // aggregates collapse rows per group and set-returning functions expand rows; dropping
            // either changes row count. inside a subquery both only affect the row count of that
            // subquery.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
            // - https://www.postgresql.org/docs/current/xfunc-sql.html#XFUNC-SQL-FUNCTIONS-RETURNING-SET
            FunctionKind::Aggregate | FunctionKind::SetReturning => ExpressionCardinality::Query,

            // scalar and window functions produce one value per row without changing row count.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-WINDOW-FUNCTIONS
            FunctionKind::Scalar | FunctionKind::Window => ExpressionCardinality::Unaffected,
        })?;

        visit::r#ref::walk_function(self, function)
    }
}
