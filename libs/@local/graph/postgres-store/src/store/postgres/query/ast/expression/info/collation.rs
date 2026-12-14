use core::ops::ControlFlow;

use super::{ExpressionType, output_column};
use crate::store::postgres::query::{
    Collation, Expression, ExpressionKind, Function, OrderByClause, SelectStatement, Visitor,
    WindowDefinition, ast::visit,
};

/// Collation an [`Expression`] passes to the operator or function it is an operand of.
///
/// Postgres derives a collation for every expression of a collatable type, and tracks whether a
/// `COLLATE` clause states it. An operator or function combines the collations of its operands,
/// which [`Self::combine`] does for two of them.
///
/// - <https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS>
/// - <https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_collate.c>
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionCollation {
    /// Has no collation, as an expression of a type that is not collatable.
    None,
    /// Has the default collation of its type.
    Default,
    /// Has a collation that no `COLLATE` clause of its own query states.
    ///
    /// A column has the collation its definition states as an implicit one, and a subquery passes
    /// the collation that its output column states on as one.
    Implicit(Collation),
    /// Has a collation the AST does not track.
    ///
    /// A column reference that states none has the collation of its definition, and operands of
    /// different implicit collations leave the collation of their combination indeterminate. An
    /// expression of [`ExpressionType::Unknown`] can be of a type that is not collatable.
    Unknown,
    /// Has the collation a `COLLATE` clause states.
    Explicit(Collation),
}

impl ExpressionCollation {
    /// Collation of an operator or function over an operand of `self` and one of `other`.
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

    /// Reports whether [`Self::combine`] with `other` yields the collation `self` stands for.
    ///
    /// Holds for [`Self::Unknown`] only when `other` cannot change the collation it stands for.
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

    /// Collation as the query enclosing the expression's own query sees it.
    ///
    /// A collation a `COLLATE` clause states inside a subquery is an implicit one outside of it.
    #[inline]
    #[must_use]
    pub const fn enclosing(self) -> Self {
        match self {
            Self::Explicit(collation) => Self::Implicit(collation),
            Self::None | Self::Default | Self::Implicit(_) | Self::Unknown => self,
        }
    }

    /// Collation of the single output column of `statement`, as the enclosing query sees it.
    ///
    /// Yields [`Self::Unknown`] for a set operation, a `*` projection, or any other number of
    /// output columns.
    fn of_output_column(statement: &SelectStatement) -> Self {
        output_column(statement).map_or(Self::Unknown, |column| column.info.collation.enclosing())
    }

    // a result that is not collatable has no collation, whatever its operands. a collatable result
    // without a collatable operand has the default collation of its type.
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
            // whether the result is collatable is not known.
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

    /// Collation of the `type` that `CASE` results or `COALESCE` arguments resolve to.
    fn of_branches<'expression>(
        r#type: &ExpressionType,
        branches: impl IntoIterator<Item = &'expression Expression, IntoIter: Clone>,
    ) -> Self {
        let mut branches = branches.into_iter();
        let operands = branches.clone().fold(Self::None, |collation, branch| {
            collation.combine(branch.info.collation)
        });

        // a collatable branch only resolves to a common type that is collatable, also beside a
        // branch whose type is unknown.
        // - https://www.postgresql.org/docs/current/typeconv-union-case.html
        if *r#type == ExpressionType::Unknown
            && branches.any(|branch| branch.info.r#type.is_collatable())
        {
            return Self::of_result(&ExpressionType::TEXT, operands);
        }

        Self::of_result(r#type, operands)
    }

    /// Collation of an expression of `kind` and `type`, combined from the collations of its
    /// operands.
    pub(crate) fn of(kind: &ExpressionKind, r#type: &ExpressionType) -> Self {
        let operands = match kind {
            // parentheses forward their operand, and a window call returns what its function
            // returns.
            ExpressionKind::Grouped(inner) | ExpressionKind::Window(inner, _) => {
                return inner.info.collation;
            }
            // `COLLATE` states the collation whatever its operand derives. on an untyped `NULL`
            // it applies once Postgres resolves a collatable type.
            // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
            &ExpressionKind::Collate(_, collation) => return Self::Explicit(collation),
            ExpressionKind::Select(statement) => return Self::of_output_column(statement),
            // a column reference holds no collation, and the field of a composite value has the
            // collation of its definition.
            ExpressionKind::ColumnReference(_) | ExpressionKind::FieldAccess { .. } => {
                Self::Unknown
            }
            // the conditions of a `CASE` are no operands of its result.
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
            ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_)
            | ExpressionKind::Function(_)
            | ExpressionKind::Cast(..)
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
}

/// Visitor that combines the collations the operands of one node already carry.
///
/// Stops at every operand instead of walking into it. The sort keys of an aggregate, a window
/// definition and a subquery are no operands of the node.
struct CollationVisitor(ExpressionCollation);

impl<'ast> Visitor<'ast> for CollationVisitor {
    type Result = ControlFlow<!>;

    fn visit_expression(&mut self, expression: &'ast Expression) -> Self::Result {
        // we do not descend further here, on purpose: the operand already carries its collation.
        self.0 = self.0.combine(expression.info.collation);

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
