//! Compact compile-time bitset of [`SyntaxKind`] variants with human-readable formatting.

use core::{
    fmt::{self, Display},
    ops::BitOr,
};

use hashql_core::id::{
    Id,
    bit_vec::{BitRelations as _, FiniteBitSet},
};

use crate::syntax_kind::SyntaxKind;

/// Sealed fixed-width unsigned integer storage backing a [`SyntaxKindSet`].
///
/// Implemented for `u8`, `u16`, `u32`, `u64`, and `u128`.
pub impl(self) const trait SyntaxKindSetStorage: Copy + Eq {
    /// Concrete bitset storing members of `K`.
    type Set<K>: Copy + Eq
    where
        K: Id;

    /// Returns an empty bitset covering `K::MIN..=K::MAX`.
    fn empty<K>() -> Self::Set<K>
    where
        K: const Id;

    /// Returns a bitset populated with every kind in `slice`.
    fn from_slice<K>(slice: &[K]) -> Self::Set<K>
    where
        K: const Id;

    /// Inserts `kind` into `set`.
    fn insert<K>(set: &mut Self::Set<K>, kind: K)
    where
        K: [const] Id;

    /// Unions `other` into `set`.
    fn union<K>(set: &mut Self::Set<K>, other: &Self::Set<K>)
    where
        K: Id;

    /// Reports whether `set` has no bits set.
    fn is_empty<K>(set: &Self::Set<K>) -> bool
    where
        K: Id;

    /// Returns the number of bits set in `set`.
    fn len<K>(set: &Self::Set<K>) -> usize
    where
        K: Id;

    /// Removes and returns the smallest kind set in `set`, or `None` when empty.
    fn pop_first<K>(set: &mut Self::Set<K>) -> Option<K>
    where
        K: [const] Id;

    /// Reports whether `lhs` and `rhs` have the same bits set.
    fn equals<K>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool
    where
        K: Id;

    /// Reports whether `set` contains `kind`.
    fn contains<K>(set: &Self::Set<K>, kind: K) -> bool
    where
        K: [const] Id;

    /// Reports whether `lhs` and `rhs` share at least one set bit.
    fn contains_any<K>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool
    where
        K: Id;
}

macro_rules! impl_syntax_kind_set_storage {
    ($($int:ty),* $(,)?) => {
        $(
            const impl SyntaxKindSetStorage for $int {
                type Set<K> = FiniteBitSet<K, $int>
                where
                    K: Id;

                #[inline]
                fn empty<K>() -> Self::Set<K>
                where
                    K: const Id,
                {
                    const {
                        assert!(
                            K::MAX.as_u64() < u64::from(<$int>::BITS),
                            "SyntaxKind variants must fit in SyntaxKind::SetStorage"
                        );
                    }

                    FiniteBitSet::new_empty(K::MAX.as_u32() + 1)
                }

                #[inline]
                fn from_slice<K>(slice: &[K]) -> Self::Set<K>
                where
                    K: const Id,
                {
                    const {
                        assert!(
                            K::MAX.as_u64() < u64::from(<$int>::BITS),
                            "SyntaxKind variants must fit in SyntaxKind::SetStorage"
                        );
                    }

                    FiniteBitSet::from_slice(slice)
                }

                #[inline]
                fn insert<K>(set: &mut Self::Set<K>, kind: K)
                where
                    K: [const] Id,
                {
                    set.insert(kind);
                }

                #[inline]
                fn union<K>(set: &mut Self::Set<K>, other: &Self::Set<K>)
                where
                    K: Id,
                {
                    set.union(other);
                }

                #[inline]
                fn is_empty<K>(set: &Self::Set<K>) -> bool
                where
                    K: Id,
                {
                    set.is_empty()
                }

                #[inline]
                fn len<K>(set: &Self::Set<K>) -> usize
                where
                    K: Id,
                {
                    set.into_inner().count_ones() as usize
                }

                #[inline]
                fn pop_first<K>(set: &mut Self::Set<K>) -> Option<K>
                where
                    K: [const] Id,
                {
                    let bits = set.into_inner();
                    if bits == 0 {
                        return None;
                    }

                    let kind = K::from_u32(bits.trailing_zeros());
                    set.remove(kind);
                    Some(kind)
                }

                #[inline]
                fn equals<K>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool
                where
                    K: Id,
                {
                    lhs.into_inner() == rhs.into_inner()
                }

                #[inline]
                fn contains<K>(set: &Self::Set<K>, kind: K) -> bool
                where
                    K: [const] Id,
                {
                    set.contains(kind)
                }

                #[inline]
                fn contains_any<K>(lhs: &Self::Set<K>, rhs: &Self::Set<K>) -> bool
                where
                    K: Id,
                {
                    (lhs.into_inner() & rhs.into_inner()) != 0
                }
            }
        )*
    };
}

impl_syntax_kind_set_storage!(u8, u16, u32, u64, u128);

/// Conjunction placed before the last item when formatting a [`SyntaxKindSet`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Conjunction {
    /// Formats `a or b` and `a, b, or c`.
    Or,
}

/// Bitset of [`SyntaxKind`] values stored in [`SyntaxKind::SetStorage`].
#[derive(Copy, Clone, PartialEq, Eq)]
pub struct SyntaxKindSet<K>(<K::SetStorage as SyntaxKindSetStorage>::Set<K>)
where
    K: SyntaxKind;

impl<K> SyntaxKindSet<K>
where
    K: SyntaxKind,
{
    /// Returns an empty set.
    ///
    /// Fails to compile if [`Id::MAX`] does not fit within the bit width of
    /// [`SyntaxKind::SetStorage`], including wide `u64` identifiers whose low 32 bits fit:
    ///
    /// ```compile_fail,E0080
    /// # #![feature(const_cmp, const_convert, const_trait_impl, derive_const)]
    /// # use hashql_core::id::newtype;
    /// # use hashql_syntax_core::{SyntaxKind, SyntaxKindSet};
    /// #
    /// # newtype!(
    /// #     #[id(const)]
    /// #     struct WideKind(u64 is 0..=0x0001_0000_0007)
    /// # );
    /// #
    /// # const impl SyntaxKind for WideKind {
    /// #     type SetStorage = u8;
    /// #     const ROOT: Self = Self::new(0);
    /// #     const ERROR: Self = Self::new(1);
    /// #     const INVALID_TOKEN: Self = Self::new(2);
    /// #     fn is_trivia(self) -> bool {
    /// #         false
    /// #     }
    /// # }
    /// let _ = SyntaxKindSet::<WideKind>::empty();
    /// ```
    #[inline]
    #[must_use]
    pub const fn empty() -> Self
    where
        K: const SyntaxKind,
    {
        Self(K::SetStorage::empty::<K>())
    }

    /// Returns a singleton set containing only `kind`.
    #[inline]
    #[must_use]
    pub const fn from_kind(kind: K) -> Self
    where
        K: const SyntaxKind,
    {
        let mut set = K::SetStorage::empty::<K>();
        K::SetStorage::insert(&mut set, kind);
        Self(set)
    }

    /// Returns a set containing every kind in `slice`.
    ///
    /// Fails to compile if [`Id::MAX`] does not fit within the bit width of
    /// [`SyntaxKind::SetStorage`], including wide `u64` identifiers whose low 32 bits fit:
    ///
    /// ```compile_fail,E0080
    /// # #![feature(const_cmp, const_convert, const_trait_impl, derive_const)]
    /// # use hashql_core::id::newtype;
    /// # use hashql_syntax_core::{SyntaxKind, SyntaxKindSet};
    /// #
    /// # newtype!(
    /// #     #[id(const)]
    /// #     struct WideKind(u64 is 0..=0x0001_0000_0007)
    /// # );
    /// #
    /// # const impl SyntaxKind for WideKind {
    /// #     type SetStorage = u8;
    /// #     const ROOT: Self = Self::new(0);
    /// #     const ERROR: Self = Self::new(1);
    /// #     const INVALID_TOKEN: Self = Self::new(2);
    /// #     fn is_trivia(self) -> bool {
    /// #         false
    /// #     }
    /// # }
    /// let _ = SyntaxKindSet::from_slice(&[WideKind::new(7), WideKind::new(0x0001_0000_0007)]);
    /// ```
    #[inline]
    #[must_use]
    pub const fn from_slice(slice: &[K]) -> Self
    where
        K: const SyntaxKind,
    {
        Self(K::SetStorage::from_slice(slice))
    }

    /// Returns the union of all sets in `sets`.
    #[must_use]
    pub const fn from_union(sets: &[Self]) -> Self
    where
        K: const SyntaxKind,
    {
        let mut this = K::SetStorage::empty::<K>();

        let mut index = 0;
        while index < sets.len() {
            K::SetStorage::union(&mut this, &sets[index].0);
            index += 1;
        }

        Self(this)
    }

    /// Reports whether the set contains no kinds.
    #[inline]
    #[must_use]
    pub const fn is_empty(self) -> bool
    where
        K: [const] SyntaxKind,
    {
        K::SetStorage::is_empty(&self.0)
    }

    /// Returns the number of kinds in this set.
    #[inline]
    #[must_use]
    pub const fn len(self) -> usize
    where
        K: [const] SyntaxKind,
    {
        K::SetStorage::len(&self.0)
    }

    /// Reports whether `self` and `other` contain the exact same kinds.
    #[inline]
    #[must_use]
    pub const fn equals(self, other: Self) -> bool
    where
        K: [const] SyntaxKind,
    {
        K::SetStorage::equals(&self.0, &other.0)
    }

    /// Reports whether `kind` is a member of this set.
    #[inline]
    #[must_use]
    pub const fn contains(self, kind: K) -> bool
    where
        K: [const] SyntaxKind,
    {
        K::SetStorage::contains(&self.0, kind)
    }

    /// Reports whether `self` and `other` share at least one member.
    #[inline]
    #[must_use]
    pub const fn contains_any(self, other: Self) -> bool
    where
        K: [const] SyntaxKind,
    {
        K::SetStorage::contains_any(&self.0, &other.0)
    }

    /// Formats the kinds in enum declaration order, optionally joining the final element with
    /// `conjunction`.
    pub const fn display(self, conjunction: Option<Conjunction>) -> impl Display + use<K> {
        fmt::from_fn(move |fmt| {
            let mut remaining = self.0;
            let len = K::SetStorage::len(&remaining);

            if len == 0 {
                return fmt.write_str("none");
            }

            let mut index = 0;
            while let Some(kind) = K::SetStorage::pop_first(&mut remaining) {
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
                index += 1;
            }

            Ok(())
        })
    }
}

impl<K> fmt::Debug for SyntaxKindSet<K>
where
    K: SyntaxKind,
    <K::SetStorage as SyntaxKindSetStorage>::Set<K>: fmt::Debug,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_tuple("SyntaxKindSet").field(&self.0).finish()
    }
}

impl<K> BitOr for SyntaxKindSet<K>
where
    K: SyntaxKind,
{
    type Output = Self;

    #[inline]
    fn bitor(mut self, rhs: Self) -> Self {
        K::SetStorage::union(&mut self.0, &rhs.0);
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
        assert_eq!(set.len(), 0);
        assert_eq!(set.display(None).to_string(), "none");
        assert_eq!(set.display(Some(Conjunction::Or)).to_string(), "none");
    }

    #[test]
    fn singleton_set_display() {
        let set = SyntaxKindSet::from_kind(TestKind::Ident);
        assert_eq!(set.len(), 1);
        assert!(set.contains(TestKind::Ident));
        assert!(!set.contains(TestKind::Number));
        assert_eq!(set.display(None).to_string(), "identifier");
        assert_eq!(set.display(Some(Conjunction::Or)).to_string(), "identifier");
    }

    #[test]
    fn pair_and_triple_display() {
        let pair = SyntaxKindSet::from_slice(&[TestKind::Ident, TestKind::Number]);
        assert_eq!(pair.len(), 2);
        assert_eq!(pair.display(None).to_string(), "identifier, number");
        assert_eq!(
            pair.display(Some(Conjunction::Or)).to_string(),
            "identifier or number"
        );

        let triple = pair | SyntaxKindSet::from_kind(TestKind::Comma);
        assert_eq!(triple.len(), 3);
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

    #[test]
    fn u8_storage_u64_id() {
        hashql_core::id::newtype!(
            #[id(const)]
            struct EightKind(u64 is 0..=7)
        );

        const impl SyntaxKind for EightKind {
            type SetStorage = u8;

            const ERROR: Self = Self::new(2);
            const INVALID_TOKEN: Self = Self::new(1);
            const ROOT: Self = Self::new(0);

            fn is_trivia(self) -> bool {
                false
            }
        }

        let empty = SyntaxKindSet::<EightKind>::empty();
        assert!(empty.is_empty());

        let set = SyntaxKindSet::from_slice(&[EightKind::new(0), EightKind::new(7)]);
        assert_eq!(set.len(), 2);
        assert!(set.contains(EightKind::new(0)));
        assert!(set.contains(EightKind::new(7)));
    }
}
