use super::{Simplifier, SimplifierMode};
use crate::store::postgres::query::{Expression, ExpressionCollation, ExpressionType};

/// Common SQL type and collation resolved across `CASE` branches or `COALESCE` arguments.
///
/// Rewrites that drop a branch must preserve both. [`Self::coerce`] casts a surviving branch when
/// the dropped branch was the one that determined the type, and restates an explicit collation on
/// it. A type without a cast, such as one that is or contains [`ExpressionType::Unknown`] or a row,
/// is undetermined. A rewrite then drops a branch only if [`Self::resolves`] holds for the branches
/// it keeps, and [`Self::restates`] for the one it drops.
#[derive(PartialEq, Eq)]
pub(super) struct CommonType {
    r#type: ExpressionType,
    /// Collation the branches combine to.
    collation: ExpressionCollation,
    /// Whether a branch has a collatable type.
    is_collatable: bool,
}

impl CommonType {
    /// Resolves the common type and collation of `branches`.
    pub(super) fn of<'branch>(
        branches: impl IntoIterator<Item = &'branch Expression, IntoIter: Clone>,
    ) -> Self {
        let mut branches = branches.into_iter();
        let r#type = ExpressionType::of_branches(branches.clone());

        let collation = branches
            .clone()
            .fold(ExpressionCollation::None, |collation, branch| {
                collation.combine(branch.info.collation)
            });
        let is_collatable = branches.any(|branch| branch.info.r#type.is_collatable());

        Self {
            r#type,
            collation,
            is_collatable,
        }
    }

    /// Joins this type with `enclosing`, keeping `self` when `enclosing` is unknown.
    pub(super) fn within(self, enclosing: Self) -> Self {
        let collation = self.collation.combine(enclosing.collation);

        let r#type = match (self.r#type, enclosing.r#type) {
            (local, ExpressionType::Unknown) => local,
            (local, outer) => local.join(&outer),
        };

        Self {
            r#type,
            collation,
            is_collatable: self.is_collatable || enclosing.is_collatable,
        }
    }

    /// Undetermined [`CommonType`] whose concrete SQL type is unknown.
    pub(super) const fn undetermined() -> Self {
        Self {
            r#type: ExpressionType::Unknown,
            collation: ExpressionCollation::None,
            is_collatable: false,
        }
    }

    /// Reports whether a cast cannot restore this type.
    pub(super) fn is_undetermined(&self) -> bool {
        self.r#type.to_postgres_type().is_none()
    }

    /// Reports whether [`Self::coerce`] restates the collation `dropped` states, if it states one.
    pub(super) const fn restates(&self, dropped: &Expression) -> bool {
        matches!(self.collation, ExpressionCollation::Explicit(_))
            || !matches!(dropped.info.collation, ExpressionCollation::Explicit(_))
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
    pub(super) fn cast(&self, expression: Expression) -> Expression {
        let Some(target) = self.r#type.to_postgres_type() else {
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

    /// Reports whether [`Self::collate`] can state a collation on `expression`.
    ///
    /// [`SimplifierMode::Aggressive`] takes an expression of [`ExpressionType::Unknown`] to have
    /// the type of the other branches.
    pub(super) fn is_collatable(&self, expression: &Expression, mode: SimplifierMode) -> bool {
        expression.info.r#type.is_collatable()
            || (mode == SimplifierMode::Aggressive
                && self.is_collatable
                && expression.info.r#type == ExpressionType::Unknown)
    }

    /// Restates an explicit collation of this type on `expression` when it does not have it.
    ///
    /// Leaves an `expression` for which [`Self::is_collatable`] does not hold unchanged.
    pub(super) fn collate(&self, expression: Expression, mode: SimplifierMode) -> Expression {
        // `COLLATE` is an error on a type that is not collatable, which a branch of
        // [`ExpressionType::Unknown`] can be.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SQL-SYNTAX-COLLATE-EXPRS
        match self.collation {
            ExpressionCollation::Explicit(collation)
                if expression.info.collation != self.collation
                    && self.is_collatable(&expression, mode) =>
            {
                expression.collate(collation)
            }
            ExpressionCollation::None
            | ExpressionCollation::Default
            | ExpressionCollation::Implicit(_)
            | ExpressionCollation::Unknown
            | ExpressionCollation::Explicit(_) => expression,
        }
    }

    /// Applies [`Self::cast`] and then [`Self::collate`] to `expression`.
    pub(super) fn coerce(&self, expression: Expression, mode: SimplifierMode) -> Expression {
        self.collate(self.cast(expression), mode)
    }
}
