use super::Simplifier;
use crate::store::postgres::query::{
    Expression, ExpressionType, ast::expression::derive::result_type,
};

/// The type Postgres resolves the results of a `CASE` or the arguments of a `COALESCE` to.
///
/// A rewrite that removes a branch must leave the expression with this type. [`Self::coerce`] casts
/// what remains where the removed branch was the one that decided it.
///
/// The type is undetermined when it is [`ExpressionType::Unknown`], and nothing is cast in that
/// case.
#[derive(PartialEq, Eq)]
pub(super) struct CommonType(ExpressionType);

impl CommonType {
    /// Resolves the common type of `branches`.
    pub(super) fn of<'branch>(branches: impl IntoIterator<Item = &'branch Expression>) -> Self {
        Self(result_type(branches))
    }

    /// Joins this type with the type `enclosing` that an enclosing `CASE` resolved to.
    ///
    /// An undetermined `enclosing` leaves this type as it is.
    pub(super) fn within(self, enclosing: Self) -> Self {
        match (self, enclosing) {
            (local, Self(ExpressionType::Unknown)) => local,
            (Self(local), Self(outer)) => Self(local.join(&outer)),
        }
    }

    /// The type that no branch determines.
    pub(super) const fn undetermined() -> Self {
        Self(ExpressionType::Unknown)
    }

    /// Casts `expression` to this type unless it has the type already.
    pub(super) fn coerce(&self, expression: Expression) -> Expression {
        let Some(target) = self.0.to_postgres_type() else {
            return expression;
        };

        let differs = expression
            .info
            .r#type
            .to_postgres_type()
            .is_some_and(|own_type| own_type != target);

        if expression.is_sql_unknown() || differs {
            Simplifier::simplify_cast(expression, target)
        } else {
            expression
        }
    }
}
