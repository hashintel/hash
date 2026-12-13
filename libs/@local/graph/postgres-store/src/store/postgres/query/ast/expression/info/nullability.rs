/// Static nullability tracked for an [`Expression`].
///
/// Extends column [`Nullability`] with [`Self::Null`] for expressions known to evaluate to `NULL`
/// on every row. [`Self::Nullable`] is the conservative default when neither guarantee holds.
///
/// The variants form a join-semilattice under [`Self::join`] with [`Self::Nullable`] at the top and
/// [`Self::NonNull`] and [`Self::Null`] incomparable below it.
///
/// [`Expression`]: super::Expression
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionNullability {
    /// The expression never evaluates to `NULL`.
    NonNull,
    /// The expression may evaluate to `NULL`.
    Nullable,
    /// The expression always evaluates to `NULL`.
    Null,
}

impl ExpressionNullability {
    /// Nullability of a strict operation (`NULL` if either operand is `NULL`).
    #[inline]
    #[must_use]
    pub const fn propagate(self, other: Self) -> Self {
        match (self, other) {
            (Self::Null, _) | (_, Self::Null) => Self::Null,
            (Self::Nullable, _) | (_, Self::Nullable) => Self::Nullable,
            (Self::NonNull, Self::NonNull) => Self::NonNull,
        }
    }

    /// Nullability of `COALESCE(<self>, <fallback>)`.
    #[inline]
    #[must_use]
    pub const fn coalesce(self, fallback: Self) -> Self {
        match (self, fallback) {
            (Self::NonNull, _) | (_, Self::NonNull) => Self::NonNull,
            (Self::Null, Self::Null) => Self::Null,
            (Self::Nullable | Self::Null, Self::Nullable) | (Self::Nullable, Self::Null) => {
                Self::Nullable
            }
        }
    }

    /// Least upper bound of `self` and `other`.
    ///
    /// Applies to expressions that pick one operand (such as `CASE`) as well as `AND` and `OR`,
    /// where `NULL AND FALSE` is `FALSE` while `NULL AND TRUE` is `NULL`.
    #[inline]
    #[must_use]
    pub const fn join(self, other: Self) -> Self {
        match (self, other) {
            (Self::NonNull, Self::NonNull) => Self::NonNull,
            (Self::Null, Self::Null) => Self::Null,
            (Self::NonNull | Self::Nullable | Self::Null, _) => Self::Nullable,
        }
    }

    /// Greatest lower bound of `self` and `other`, or `self` if they conflict.
    ///
    /// Combines two nullability facts about the same expression. [`Self::NonNull`] and
    /// [`Self::Null`] have no common lower bound. In that case `self` is kept.
    #[inline]
    #[must_use]
    pub const fn meet(self, other: Self) -> Self {
        match (self, other) {
            (Self::Nullable, other) => other,
            (Self::NonNull | Self::Null, _) => self,
        }
    }
}

impl From<Nullability> for ExpressionNullability {
    #[inline]
    fn from(nullability: Nullability) -> Self {
        match nullability {
            Nullability::NonNull => Self::NonNull,
            Nullability::Nullable => Self::Nullable,
        }
    }
}
