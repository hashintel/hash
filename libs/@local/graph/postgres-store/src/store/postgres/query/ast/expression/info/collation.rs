use core::ops::ControlFlow;

use super::{ExpressionType, output_column};
use crate::store::postgres::query::{
    Collation, Expression, ExpressionKind, Function, OrderByClause, SelectStatement, Visitor,
    WindowDefinition, ast::visit,
};

/// Collation of an [`Expression`], tracked for operators and functions that consume it.
///
/// Postgres assigns a collation to every expression of a collatable type and tracks whether a
/// `COLLATE` clause stated it explicitly. [`Self::combine`] merges the collations of two operands
/// the way Postgres combines them for an operator or function.
///
/// - <https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS>
/// - <https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_collate.c>
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionCollation {
    /// No collation (the expression's type is not collatable).
    None,
    /// Default collation of the expression's type.
    Default,
    /// Collation inherited without a `COLLATE` clause in the current query.
    ///
    /// A column carries its defined collation implicitly, and a subquery exposes an explicit
    /// collation on its output column as an implicit one to the enclosing query.
    Implicit(Collation),
    /// Collation not statically known to the AST.
    ///
    /// Covers untyped column references, [`ExpressionType::Unknown`] expressions (which may not
    /// even be collatable), and operators or functions applied to an untyped `NULL` under a
    /// `COLLATE` clause.
    Unknown,
    /// Collation stated explicitly by a `COLLATE` clause in the current query.
    Explicit(Collation),
}

/// Combines the collations of a node's direct operands without descending into them.
///
/// Skips subqueries, aggregate sort keys, and window definitions because they do not contribute to
/// the node's own collation.
struct CollationVisitor(ExpressionCollation);

impl<'ast> Visitor<'ast> for CollationVisitor {
    type Result = ControlFlow<!>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        // `COLLATE` on an untyped `NULL` only takes effect if Postgres resolves the `NULL` to a
        // collatable parameter type.
        // - https://www.postgresql.org/docs/current/typeconv-func.html
        let collation = if expression.info.r#type == ExpressionType::Untyped
            && expression.info.collation != ExpressionCollation::None
        {
            ExpressionCollation::Unknown
        } else {
            expression.info.collation
        };

        // stop here on purpose: each direct operand already carries its derived collation.
        self.0 = self.0.combine(collation);

        ControlFlow::Continue(())
    }

    fn visit_select_statement(&mut self, _: &'ast SelectStatement) -> Self::Result {
        ControlFlow::Continue(())
    }

    fn visit_order_by_clause(&mut self, _: &'ast OrderByClause) -> Self::Result {
        ControlFlow::Continue(())
    }

    fn visit_window_definition(&mut self, _: &'ast WindowDefinition) -> Self::Result {
        ControlFlow::Continue(())
    }
}

impl ExpressionCollation {
    /// Derives the collation of an expression from its `kind`, `type`, and operands.
    pub(crate) fn of(kind: &ExpressionKind, r#type: &ExpressionType) -> Self {
        let operands = match kind {
            // parens forward their operand, and a window call keeps its function's collation.
            ExpressionKind::Grouped(inner) | ExpressionKind::Window(inner, _) => {
                return inner.info.collation;
            }
            // `COLLATE` overrides whatever its operand derived. on an untyped `NULL`, it takes
            // effect once Postgres resolves a collatable type.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
            &ExpressionKind::Collate(_, collation) => return Self::Explicit(collation),
            ExpressionKind::Select(statement) => return Self::of_output_column(statement),
            // a bare column ref doesn't carry a collation, and a composite field uses its own
            // defined collation.
            ExpressionKind::ColumnReference(_) | ExpressionKind::FieldAccess { .. } => {
                Self::Unknown
            }
            // `CASE` conditions don't affect the result's collation.
            ExpressionKind::CaseWhen {
                conditions,
                else_result,
            } => {
                return Self::of_branches(
                    r#type,
                    conditions
                        .iter()
                        .map(|(_, result)| result)
                        .chain(else_result.as_deref()),
                );
            }
            ExpressionKind::Function(Function::Coalesce(primary, fallback)) => {
                return Self::of_branches(r#type, [&**primary, &**fallback]);
            }
            // casts, `min`, and `max` resolve an untyped `NULL` to their result type, which
            // `of_result` handles.
            ExpressionKind::Cast(inner, _)
            | ExpressionKind::Function(Function::Min(inner) | Function::Max(inner)) => {
                inner.info.collation
            }
            ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_)
            | ExpressionKind::Function(_)
            | ExpressionKind::ArrayElement { .. }
            | ExpressionKind::ArraySlice { .. }
            | ExpressionKind::Row(_)
            | ExpressionKind::Exists(_)
            | ExpressionKind::Unary(_)
            | ExpressionKind::Binary(_)
            | ExpressionKind::Quantified(_)
            | ExpressionKind::Variadic(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => {
                let mut visitor = CollationVisitor(Self::None);
                let ControlFlow::Continue(()) =
                    visit::r#ref::walk_expression_kind(&mut visitor, kind);

                visitor.0
            }
        };

        Self::of_result(r#type, operands)
    }

    /// Combines the collations of two operands according to Postgres's collation rules.
    #[inline]
    #[must_use]
    #[expect(
        clippy::missing_const_for_fn,
        reason = "`Collation` does not implement `PartialEq` in a `const` context"
    )]
    pub fn combine(self, other: Self) -> Self {
        match (self, other) {
            // Postgres rejects two different explicit collations.
            (Self::Explicit(collation), Self::Explicit(other)) if collation != other => {
                Self::Unknown
            }
            // an explicit collation overrides every implicit one.
            (Self::Explicit(collation), _) | (_, Self::Explicit(collation)) => {
                Self::Explicit(collation)
            }
            (Self::Unknown, _) | (_, Self::Unknown) => Self::Unknown,
            // two different implicit collations leave the result indeterminate.
            (Self::Implicit(collation), Self::Implicit(other)) if collation != other => {
                Self::Unknown
            }
            // an implicit collation overrides the default one.
            (Self::Implicit(collation), _) | (_, Self::Implicit(collation)) => {
                Self::Implicit(collation)
            }
            (Self::Default, _) | (_, Self::Default) => Self::Default,
            (Self::None, Self::None) => Self::None,
        }
    }

    /// Reports whether combining `self` with `other` leaves `self`'s collation unchanged.
    ///
    /// For [`Self::Unknown`], holds only when `other` cannot override whatever concrete collation
    /// `self` represents.
    #[inline]
    #[must_use]
    pub fn absorbs(self, other: Self) -> bool {
        match (self, other) {
            (Self::Explicit(collation), Self::Explicit(other))
            | (Self::Implicit(collation), Self::Implicit(other)) => collation == other,
            (_, Self::None)
            | (
                Self::Default | Self::Implicit(_) | Self::Unknown | Self::Explicit(_),
                Self::Default,
            )
            | (Self::Explicit(_), Self::Implicit(_) | Self::Unknown) => true,
            (Self::None, Self::Default | Self::Implicit(_) | Self::Unknown | Self::Explicit(_))
            | (
                Self::Default | Self::Implicit(_) | Self::Unknown,
                Self::Explicit(_) | Self::Unknown,
            )
            | (Self::Default | Self::Unknown, Self::Implicit(_)) => false,
        }
    }

    /// Collation as seen by an enclosing query when this expression is a subquery output.
    ///
    /// Demotes [`Self::Explicit`] to [`Self::Implicit`] because `COLLATE` clauses do not stay
    /// explicit across a subquery boundary.
    #[inline]
    #[must_use]
    pub const fn enclosing(self) -> Self {
        match self {
            Self::Explicit(collation) => Self::Implicit(collation),
            Self::None | Self::Default | Self::Implicit(_) | Self::Unknown => self,
        }
    }

    /// Collation of `statement`'s single output column, as seen by an enclosing query.
    ///
    /// Yields [`Self::Unknown`] for a set operation, a `*` projection, or any other number of
    /// output columns.
    fn of_output_column(statement: &SelectStatement) -> Self {
        let Some(column) = output_column(statement) else {
            return Self::Unknown;
        };

        match (&column.info.r#type, column.info.collation) {
            // Postgres resolves an untyped output column to `text`.
            // - https://www.postgresql.org/docs/current/typeconv-select.html
            (ExpressionType::Untyped, Self::None) => Self::Default,
            (_, collation) => collation.enclosing(),
        }
    }

    // non-collatable results have no collation regardless of operands; a collatable result with no
    // collatable operands gets its type's default collation.
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_collate.c
    fn of_result(r#type: &ExpressionType, operands: Self) -> Self {
        let mut element = r#type;

        while let ExpressionType::Array(inner) = element {
            element = inner;
        }

        match element {
            ExpressionType::Text { .. } => match operands {
                Self::None => Self::Default,
                Self::Default | Self::Implicit(_) | Self::Unknown | Self::Explicit(_) => operands,
            },
            // cannot tell whether an unknown type is collatable.
            ExpressionType::Unknown => Self::Unknown,
            // an untyped `NULL` has no collation until Postgres resolves its type.
            ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Int4
            | ExpressionType::Int8
            | ExpressionType::Float8
            | ExpressionType::Numeric
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonB
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => Self::None,
        }
    }

    /// Collation of `CASE` results or `COALESCE` arguments resolved to `type`.
    fn of_branches<'expression>(
        r#type: &ExpressionType,
        branches: impl IntoIterator<Item = &'expression Expression, IntoIter: Clone>,
    ) -> Self {
        let mut branches = branches.into_iter();
        let operands = branches.clone().fold(Self::None, |collation, branch| {
            collation.combine(branch.info.collation)
        });

        // a collatable branch can only resolve to a collatable common type, even alongside an
        // unknown-typed branch.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        if *r#type == ExpressionType::Unknown
            && branches.any(|branch| branch.info.r#type.is_collatable())
        {
            return Self::of_result(&ExpressionType::TEXT, operands);
        }

        Self::of_result(r#type, operands)
    }
}
