use super::Simplifier;
use crate::store::postgres::query::{
    Expression, ExpressionType, ast::expression::derive::result_type,
};

/// Common SQL type resolved across `CASE` branches or `COALESCE` arguments.
///
/// Rewrites that drop a branch must preserve this type. [`Self::coerce`] casts a surviving branch
/// when the dropped branch was the one that determined it. [`ExpressionType::Unknown`] leaves the
/// type undetermined and performs no cast.
#[derive(PartialEq, Eq)]
pub(super) struct CommonType(ExpressionType);

impl CommonType {
    /// Resolves the common type of `branches`.
    pub(super) fn of<'branch>(branches: impl IntoIterator<Item = &'branch Expression>) -> Self {
        Self(result_type(branches))
    }

    /// Joins this type with `enclosing`, keeping `self` when `enclosing` is unknown.
    pub(super) fn within(self, enclosing: Self) -> Self {
        match (self, enclosing) {
            (local, Self(ExpressionType::Unknown)) => local,
            (Self(local), Self(outer)) => Self(local.join(&outer)),
        }
    }

    /// Returns an undetermined [`CommonType`].
    pub(super) const fn undetermined() -> Self {
        Self(ExpressionType::Unknown)
    }

    /// Casts `expression` to this type unless it already has it.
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
