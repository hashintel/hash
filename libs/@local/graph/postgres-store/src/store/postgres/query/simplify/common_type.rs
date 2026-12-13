use super::Simplifier;
use crate::store::postgres::query::{Collation, Expression, ExpressionType};

/// Common SQL type and collation resolved across `CASE` branches or `COALESCE` arguments.
///
/// Rewrites that drop a branch must preserve both. [`Self::coerce`] casts a surviving branch when
/// the dropped branch was the one that determined the type, and restates the collation on it. A
/// type without a cast, such as one that is or contains [`ExpressionType::Unknown`] or a row, is
/// undetermined. A rewrite then drops a branch only if [`Self::resolves`] holds for the branches
/// it keeps, and [`Self::restates`] for the one it drops.
#[derive(PartialEq, Eq)]
pub(super) struct CommonType {
    r#type: ExpressionType,
    /// Collation [`Self::coerce`] restates on a branch that does not state it.
    collation: Option<Collation>,
}

impl CommonType {
    /// Resolves the common type and collation of `branches`.
    pub(super) fn of<'branch>(
        branches: impl IntoIterator<Item = &'branch Expression, IntoIter: Clone>,
    ) -> Self {
        let branches = branches.into_iter();
        let r#type = ExpressionType::of_branches(branches.clone());

        // `COLLATE` is an error on a type that is not collatable, and Postgres drops the clause
        // of an untyped `NULL` that resolves to one. an undetermined type is known to be
        // collatable when one of its typed branches is.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
        let collation = r#type.collation().or_else(|| {
            let is_collatable = branches
                .clone()
                .any(|branch| branch.info.r#type.is_collatable());

            branches
                .filter(|_| is_collatable)
                .find_map(|branch| branch.info.r#type.collation())
        });

        Self { r#type, collation }
    }

    /// Joins this type with `enclosing`, keeping `self` when `enclosing` is unknown.
    pub(super) fn within(self, enclosing: Self) -> Self {
        let collation = self.collation.or(enclosing.collation);

        let r#type = match (self.r#type, enclosing.r#type) {
            (local, ExpressionType::Unknown) => local,
            (local, outer) => local.join(&outer),
        };

        Self { r#type, collation }
    }

    /// Undetermined [`CommonType`] whose concrete SQL type is unknown.
    pub(super) const fn undetermined() -> Self {
        Self {
            r#type: ExpressionType::Unknown,
            collation: None,
        }
    }

    /// Reports whether a cast cannot restore this type.
    pub(super) fn is_undetermined(&self) -> bool {
        self.r#type.to_postgres_type().is_none()
    }

    /// Reports whether [`Self::coerce`] restates every collation `dropped` states.
    pub(super) const fn restates(&self, dropped: &Expression) -> bool {
        self.collation.is_some() || dropped.info.r#type.collation().is_none()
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
        let expression = match self.r#type.to_postgres_type() {
            Some(target) => {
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
            None => expression,
        };

        match self.collation {
            Some(collation) if expression.info.r#type.collation() != Some(collation) => {
                expression.collate(collation)
            }
            Some(_) | None => expression,
        }
    }
}
