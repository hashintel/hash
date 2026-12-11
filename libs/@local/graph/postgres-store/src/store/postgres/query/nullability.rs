//! Whether a schema column can hold SQL `NULL`, and how a join changes that.

use crate::store::postgres::query::JoinType;

/// Whether a column of a relation can hold SQL `NULL`.
///
/// [`ExpressionNullability`] is the counterpart for an expression, which can also be one that
/// always evaluates to `NULL`.
///
/// # Example
///
/// ```rust
/// use hash_graph_postgres_store::store::postgres::query::{JoinType, Nullability};
///
/// let column = Nullability::NonNull;
///
/// assert_eq!(column.join(JoinType::Inner), Nullability::NonNull);
/// assert_eq!(column.join(JoinType::LeftOuter), Nullability::Nullable);
/// ```
///
/// [`ExpressionNullability`]: crate::store::postgres::query::ExpressionNullability
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Nullability {
    /// Guaranteed never to evaluate to SQL `NULL`.
    NonNull,
    /// May evaluate to SQL `NULL` at runtime.
    Nullable,
}

impl Nullability {
    /// Returns `true` when this value is [`Self::NonNull`].
    #[must_use]
    pub const fn is_non_null(self) -> bool {
        matches!(self, Self::NonNull)
    }

    /// Returns `true` when this value is [`Self::Nullable`].
    #[must_use]
    pub const fn is_nullable(self) -> bool {
        matches!(self, Self::Nullable)
    }

    /// Adjusts a column's schema nullability when its relation enters through `join_type`.
    ///
    /// [`JoinType::LeftOuter`] and [`JoinType::FullOuter`] can null-pad unmatched rows of the
    /// joined relation, degrading [`Self::NonNull`] to [`Self::Nullable`].
    #[must_use]
    pub const fn join(self, join_type: JoinType) -> Self {
        match join_type {
            JoinType::Inner | JoinType::RightOuter => self,
            JoinType::LeftOuter | JoinType::FullOuter => Self::Nullable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Nullability;
    use crate::store::postgres::query::JoinType;

    #[test]
    fn nullability_outer_join() {
        assert_eq!(
            Nullability::NonNull.join(JoinType::Inner),
            Nullability::NonNull
        );
        assert_eq!(
            Nullability::NonNull.join(JoinType::RightOuter),
            Nullability::NonNull
        );
        assert_eq!(
            Nullability::NonNull.join(JoinType::LeftOuter),
            Nullability::Nullable
        );
        assert_eq!(
            Nullability::NonNull.join(JoinType::FullOuter),
            Nullability::Nullable
        );
        assert_eq!(
            Nullability::Nullable.join(JoinType::Inner),
            Nullability::Nullable
        );
    }
}
