use super::Simplifier;
use crate::store::postgres::query::{Expression, ExpressionType};

/// Common SQL type resolved across `CASE` branches or `COALESCE` arguments.
///
/// Rewrites that drop a branch must preserve this type. [`Self::coerce`] casts a surviving branch
/// when the dropped branch was the one that determined it. A type without a cast, such as one that
/// is or contains [`ExpressionType::Unknown`] or a row, is undetermined. A rewrite then drops a
/// branch only if [`Self::resolves`] holds for the branches it keeps.
#[derive(PartialEq, Eq)]
pub(super) struct CommonType(ExpressionType);

impl CommonType {
    /// Resolves the common type of `branches`.
    pub(super) fn of<'branch>(branches: impl IntoIterator<Item = &'branch Expression>) -> Self {
        Self(ExpressionType::of_branches(branches))
    }

    /// Joins this type with `enclosing`, keeping `self` when `enclosing` is unknown.
    pub(super) fn within(self, enclosing: Self) -> Self {
        match (self, enclosing) {
            (local, Self(ExpressionType::Unknown)) => local,
            (Self(local), Self(outer)) => Self(local.join(&outer)),
        }
    }

    /// Undetermined [`CommonType`] whose concrete SQL type is unknown.
    pub(super) const fn undetermined() -> Self {
        Self(ExpressionType::Unknown)
    }

    /// Reports whether a cast cannot restore this type.
    pub(super) fn is_undetermined(&self) -> bool {
        self.0.to_postgres_type().is_none()
    }

    /// Reports whether `kept` still resolves to the same common type without `dropped`.
    ///
    /// Postgres resolves the common type from the types of its inputs alone. An untyped `NULL`
    /// adopts the type of the others. Any other dropped branch requires a kept branch of the same
    /// type (or, for an unknown type, an equal expression).
    pub(super) fn resolves<'branch>(
        kept: impl IntoIterator<Item = &'branch Expression, IntoIter: Clone>,
        dropped: impl IntoIterator<Item = &'branch Expression>,
    ) -> bool {
        let kept = kept.into_iter();

        dropped.into_iter().all(|dropped| {
            dropped.is_sql_unknown()
                || kept.clone().any(|kept| {
                    kept == dropped
                        || (dropped.info.r#type.is_known()
                            && kept.info.r#type == dropped.info.r#type)
                })
        })
    }

    /// Reports whether `kept` holds a typed branch whenever `dropped` does.
    ///
    /// Takes every typed branch to have the same type. An untyped `NULL` adopts the type of the
    /// others, and any other dropped branch requires a typed branch among `kept`.
    pub(super) fn retains<'branch>(
        kept: impl IntoIterator<Item = &'branch Expression>,
        dropped: impl IntoIterator<Item = &'branch Expression>,
    ) -> bool {
        dropped.into_iter().all(Expression::is_sql_unknown)
            || kept.into_iter().any(|kept| !kept.is_sql_unknown())
    }

    /// Casts `expression` to this type unless it already has it.
    ///
    /// Restates the collation of this type on `expression` when it carries none.
    pub(super) fn coerce(&self, expression: Expression) -> Expression {
        let Some(target) = self.0.to_postgres_type() else {
            return expression;
        };

        let differs = expression
            .info
            .r#type
            .to_postgres_type()
            .is_some_and(|own_type| own_type != target);

        let expression = if expression.is_sql_unknown() || differs {
            Simplifier::simplify_cast(expression, target)
        } else {
            expression
        };

        match self.0.collation() {
            Some(collation) if expression.info.r#type.collation() != Some(collation) => {
                expression.collate(collation)
            }
            Some(_) | None => expression,
        }
    }
}
