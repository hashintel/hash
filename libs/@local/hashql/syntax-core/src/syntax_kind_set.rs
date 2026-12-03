//! Compact compile-time bitset of [`SyntaxKind`] variants with human-readable formatting.

use core::{
    fmt::{self, Display},
    ops::BitOr,
};

use crate::syntax_kind::SyntaxKind;

mod sealed {
    use core::fmt;

    use hashql_core::id::{
        Id,
        bit_vec::{BitRelations as _, FiniteBitIter, FiniteBitSet},
    };

    pub trait StorageRepr: Copy + Eq + fmt::Debug {
        type Set<K: Id>: Copy + Eq + fmt::Debug;
        type Iter<K: Id>: ExactSizeIterator<Item = K>;

        fn iter<K: Id>(set: &Self::Set<K>) -> Self::Iter<K>;
    }

    pub const trait StorageProxy: StorageRepr {
        fn empty<K: const Id>() -> Self::Set<K>;
        fn from_slice<K: const Id>(slice: &[K]) -> Self::Set<K>;
        fn insert<K: const Id>(set: &mut Self::Set<K>, kind: K);
        fn union<K: const Id>(set: &mut Self::Set<K>, other: &Self::Set<K>);
        fn is_empty<K: Id>(set: &Self::Set<K>) -> bool;
        fn equals<K: Id>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool;
        fn contains<K: const Id>(set: &Self::Set<K>, kind: K) -> bool;
        fn contains_any<K: Id>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool;
    }

    macro_rules! impl_storage_proxy {
        ($($int:ty),* $(,)?) => {
            $(
                impl StorageRepr for $int {
                    type Iter<K: Id> = FiniteBitIter<K, $int>;
                    type Set<K: Id> = FiniteBitSet<K, $int>;

                    #[inline]
                    fn iter<K: Id>(set: &Self::Set<K>) -> Self::Iter<K> {
                        set.iter()
                    }
                }

                const impl StorageProxy for $int {
                    #[inline]
                    fn empty<K: const Id>() -> Self::Set<K> {
                        const {
                            assert!(
                                K::MAX.as_u32() < <$int>::BITS,
                                "SyntaxKind variants must fit in SyntaxKind::SetStorage"
                            );
                        }

                        FiniteBitSet::new_empty(K::MAX.as_u32() + 1)
                    }

                    #[inline]
                    fn from_slice<K: const Id>(slice: &[K]) -> Self::Set<K> {
                        FiniteBitSet::from_slice(slice)
                    }

                    #[inline]
                    fn insert<K: const Id>(set: &mut Self::Set<K>, kind: K) {
                        set.insert(kind);
                    }

                    #[inline]
                    fn union<K: const Id>(set: &mut Self::Set<K>, other: &Self::Set<K>) {
                        set.union(other);
                    }

                    #[inline]
                    fn is_empty<K: Id>(set: &Self::Set<K>) -> bool {
                        set.is_empty()
                    }

                    #[inline]
                    fn equals<K: Id>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool {
                        lhs.into_inner() == rhs.into_inner()
                    }

                    #[inline]
                    fn contains<K: const Id>(set: &Self::Set<K>, kind: K) -> bool {
                        set.contains(kind)
                    }

                    #[inline]
                    fn contains_any<K: Id>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool {
                        (lhs.into_inner() & rhs.into_inner()) != 0
                    }
                }
            )*
        };
    }

    impl_storage_proxy!(u8, u16, u32, u64, u128);
}

/// Sealed trait for fixed-width unsigned integers that can back a [`SyntaxKindSet`].
///
/// Implemented for `u8`, `u16`, `u32`, `u64`, and `u128`.
#[expect(
    private_bounds,
    reason = "sealed proxy trait keeps bitset storage implementation details private"
)]
pub const trait SyntaxKindSetStorage: const sealed::StorageProxy {}

const impl SyntaxKindSetStorage for u8 {}
const impl SyntaxKindSetStorage for u16 {}
const impl SyntaxKindSetStorage for u32 {}
const impl SyntaxKindSetStorage for u64 {}
const impl SyntaxKindSetStorage for u128 {}

/// Conjunction placed before the last item when formatting a [`SyntaxKindSet`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Conjunction {
    /// Formats `a or b` and `a, b, or c`.
    Or,
}

/// Bitset of [`SyntaxKind`] values stored in [`SyntaxKind::SetStorage`].
pub struct SyntaxKindSet<K: SyntaxKind>(<K::SetStorage as sealed::StorageRepr>::Set<K>);

impl<K: SyntaxKind> SyntaxKindSet<K> {
    /// Returns an empty set.
    #[must_use]
    pub const fn empty() -> Self
    where
        K: const SyntaxKind,
    {
        Self(<K::SetStorage as sealed::StorageProxy>::empty::<K>())
    }

    /// Returns a singleton set containing only `kind`.
    #[must_use]
    pub const fn from_kind(kind: K) -> Self
    where
        K: const SyntaxKind,
    {
        let mut set = <K::SetStorage as sealed::StorageProxy>::empty::<K>();
        <K::SetStorage as sealed::StorageProxy>::insert(&mut set, kind);
        Self(set)
    }

    /// Returns a set containing every kind in `slice`.
    #[must_use]
    pub const fn from_slice(slice: &[K]) -> Self
    where
        K: const SyntaxKind,
    {
        Self(<K::SetStorage as sealed::StorageProxy>::from_slice(slice))
    }

    /// Returns the union of all sets in `sets`.
    #[must_use]
    pub const fn from_union(sets: &[Self]) -> Self
    where
        K: const SyntaxKind,
    {
        let mut this = <K::SetStorage as sealed::StorageProxy>::empty::<K>();

        let mut index = 0;
        while index < sets.len() {
            <K::SetStorage as sealed::StorageProxy>::union(&mut this, &sets[index].0);
            index += 1;
        }

        Self(this)
    }

    /// Reports whether the set contains no kinds.
    #[must_use]
    pub const fn is_empty(self) -> bool
    where
        K: const SyntaxKind,
    {
        <K::SetStorage as sealed::StorageProxy>::is_empty(&self.0)
    }

    /// Reports whether `self` and `other` contain the exact same kinds.
    #[must_use]
    pub const fn equals(self, other: Self) -> bool
    where
        K: const SyntaxKind,
    {
        <K::SetStorage as sealed::StorageProxy>::equals(&self.0, &other.0)
    }

    /// Reports whether `kind` is a member of this set.
    #[must_use]
    pub const fn contains(self, kind: K) -> bool
    where
        K: const SyntaxKind,
    {
        <K::SetStorage as sealed::StorageProxy>::contains(&self.0, kind)
    }

    /// Reports whether `self` and `other` share at least one member.
    #[must_use]
    pub const fn contains_any(self, other: Self) -> bool
    where
        K: const SyntaxKind,
    {
        <K::SetStorage as sealed::StorageProxy>::contains_any(&self.0, &other.0)
    }

    /// Formats the kinds in enum declaration order, optionally joining the final element with
    /// `conjunction`.
    pub const fn display(self, conjunction: Option<Conjunction>) -> impl Display + use<K> {
        fmt::from_fn(move |fmt| {
            let iter = <K::SetStorage as sealed::StorageRepr>::iter(&self.0);
            let len = iter.len();

            if len == 0 {
                return fmt.write_str("none");
            }

            for (index, kind) in iter.enumerate() {
                if index > 0 {
                    if index != len - 1 || len != 2 {
                        fmt.write_str(", ")?;
                    }

                    if index == len - 1 {
                        match conjunction {
                            Some(Conjunction::Or) if len == 2 => fmt.write_str(" or ")?,
                            Some(Conjunction::Or) => fmt.write_str("or ")?,
                            None if len == 2 => fmt.write_str(", ")?,
                            None => {}
                        }
                    }
                }

                Display::fmt(&kind, fmt)?;
            }

            Ok(())
        })
    }
}

impl<K: SyntaxKind> fmt::Debug for SyntaxKindSet<K> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_tuple("SyntaxKindSet").field(&self.0).finish()
    }
}

impl<K: SyntaxKind> Copy for SyntaxKindSet<K> {}

impl<K: SyntaxKind> Clone for SyntaxKindSet<K> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<K: SyntaxKind> PartialEq for SyntaxKindSet<K> {
    fn eq(&self, other: &Self) -> bool {
        self.0 == other.0
    }
}

impl<K: SyntaxKind> Eq for SyntaxKindSet<K> {}

impl<K: SyntaxKind> BitOr for SyntaxKindSet<K> {
    type Output = Self;

    fn bitor(mut self, rhs: Self) -> Self {
        <K::SetStorage as sealed::StorageProxy>::union(&mut self.0, &rhs.0);
        self
    }
}

#[cfg(test)]
mod tests {
    use core::fmt::{self, Display};

    use super::{Conjunction, SyntaxKindSet};
    use crate::syntax_kind::SyntaxKind;

    #[derive(Debug, Copy, Clone, hashql_core::id::Id)]
    #[id(const, display = !)]
    #[repr(u8)]
    enum TestKind {
        Ident,
        Number,
        Comma,
        Whitespace,
        Invalid,
        Root,
        Error,
    }

    const impl SyntaxKind for TestKind {
        type SetStorage = u64;

        const ERROR: Self = Self::Error;
        const INVALID_TOKEN: Self = Self::Invalid;
        const ROOT: Self = Self::Root;

        fn is_trivia(self) -> bool {
            matches!(self, Self::Whitespace)
        }
    }

    impl Display for TestKind {
        fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
            match self {
                Self::Ident => fmt.write_str("identifier"),
                Self::Number => fmt.write_str("number"),
                Self::Comma => fmt.write_str("`,`"),
                Self::Whitespace => fmt.write_str("whitespace"),
                Self::Invalid => fmt.write_str("invalid"),
                Self::Root => fmt.write_str("root"),
                Self::Error => fmt.write_str("error"),
            }
        }
    }

    #[test]
    fn empty_set_display() {
        let set = SyntaxKindSet::<TestKind>::empty();
        assert!(set.is_empty());
        assert_eq!(set.display(None).to_string(), "none");
        assert_eq!(set.display(Some(Conjunction::Or)).to_string(), "none");
    }

    #[test]
    fn singleton_set_display() {
        let set = SyntaxKindSet::from_kind(TestKind::Ident);
        assert!(set.contains(TestKind::Ident));
        assert!(!set.contains(TestKind::Number));
        assert_eq!(set.display(None).to_string(), "identifier");
        assert_eq!(set.display(Some(Conjunction::Or)).to_string(), "identifier");
    }

    #[test]
    fn pair_and_triple_display() {
        let pair = SyntaxKindSet::from_slice(&[TestKind::Ident, TestKind::Number]);
        assert_eq!(pair.display(None).to_string(), "identifier, number");
        assert_eq!(
            pair.display(Some(Conjunction::Or)).to_string(),
            "identifier or number"
        );

        let triple = pair | SyntaxKindSet::from_kind(TestKind::Comma);
        assert!(triple.contains_any(pair));
        assert!(triple.equals(SyntaxKindSet::from_union(&[
            pair,
            SyntaxKindSet::from_kind(TestKind::Comma),
        ])));
        assert_eq!(
            triple.display(Some(Conjunction::Or)).to_string(),
            "identifier, number, or `,`"
        );
    }
}
