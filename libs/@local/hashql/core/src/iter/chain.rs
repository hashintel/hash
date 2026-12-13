use core::{
    array,
    iter::{self, FusedIterator, TrustedLen},
    num::NonZero,
    ops::Try,
};

/// Exact-size iterator that links two iterators in sequence.
///
/// Created by [`chain_exact()`]. Implements [`TrustedLen`] whenever both `A` and `B` implement it.
///
/// # Example
///
/// ```rust
/// use hashql_core::iter::{self, Chain};
///
/// let mut chained: Chain<_, _> = iter::chain_exact([1, 2], [3, 4]);
/// assert_eq!(chained.len(), 4);
/// assert_eq!(chained.next(), Some(1));
/// assert_eq!(chained.next_back(), Some(4));
/// assert_eq!(chained.len(), 2);
/// ```
///
/// [`chain_exact()`]: super::chain_exact
#[derive(Clone, Debug)]
#[must_use = "iterators are lazy and do nothing unless consumed"]
#[repr(transparent)]
pub struct Chain<A, B>(iter::Chain<A, B>);

impl<A, B> Chain<A, B>
where
    A: Iterator,
    B: Iterator<Item = A::Item>,
{
    /// Wraps `chain` without verifying its length invariant.
    ///
    /// # Safety
    ///
    /// `chain`'s [`Iterator::size_hint`] must yield `(len, Some(len))` at construction and after
    /// every step without overflowing `usize`.
    // needs to be unsafe because of `TrustedLen`
    #[expect(
        unsafe_code,
        reason = "constructs Chain under the caller-verified exact-size invariant"
    )]
    #[inline]
    pub(super) const unsafe fn new_unchecked(chain: iter::Chain<A, B>) -> Self {
        Self(chain)
    }
}

impl<A, B> Iterator for Chain<A, B>
where
    A: Iterator,
    B: Iterator<Item = A::Item>,
{
    type Item = A::Item;

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        self.0.next()
    }

    #[inline]
    fn next_chunk<const N: usize>(
        &mut self,
    ) -> Result<[Self::Item; N], array::IntoIter<Self::Item, N>>
    where
        Self: Sized,
    {
        self.0.next_chunk()
    }

    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        self.0.size_hint()
    }

    #[inline]
    fn count(self) -> usize
    where
        Self: Sized,
    {
        self.0.count()
    }

    #[inline]
    fn last(self) -> Option<Self::Item>
    where
        Self: Sized,
    {
        self.0.last()
    }

    #[inline]
    fn advance_by(&mut self, n: usize) -> Result<(), NonZero<usize>> {
        self.0.advance_by(n)
    }

    #[inline]
    fn nth(&mut self, n: usize) -> Option<Self::Item> {
        self.0.nth(n)
    }

    #[inline]
    fn try_fold<Acc, F, R>(&mut self, init: Acc, f: F) -> R
    where
        Self: Sized,
        F: FnMut(Acc, Self::Item) -> R,
        R: Try<Output = Acc>,
    {
        self.0.try_fold(init, f)
    }

    #[inline]
    fn fold<Acc, F>(self, init: Acc, f: F) -> Acc
    where
        Self: Sized,
        F: FnMut(Acc, Self::Item) -> Acc,
    {
        self.0.fold(init, f)
    }

    #[inline]
    fn find<P>(&mut self, predicate: P) -> Option<Self::Item>
    where
        Self: Sized,
        P: FnMut(&Self::Item) -> bool,
    {
        self.0.find(predicate)
    }
}

impl<A, B> DoubleEndedIterator for Chain<A, B>
where
    A: DoubleEndedIterator,
    B: DoubleEndedIterator<Item = A::Item>,
{
    #[inline]
    fn next_back(&mut self) -> Option<Self::Item> {
        self.0.next_back()
    }

    #[inline]
    fn next_chunk_back<const N: usize>(
        &mut self,
    ) -> Result<[Self::Item; N], array::IntoIter<Self::Item, N>>
    where
        Self: Sized,
    {
        self.0.next_chunk_back()
    }

    #[inline]
    fn advance_back_by(&mut self, n: usize) -> Result<(), NonZero<usize>> {
        self.0.advance_back_by(n)
    }

    #[inline]
    fn nth_back(&mut self, n: usize) -> Option<Self::Item> {
        self.0.nth_back(n)
    }

    #[inline]
    fn try_rfold<Acc, F, R>(&mut self, init: Acc, f: F) -> R
    where
        Self: Sized,
        F: FnMut(Acc, Self::Item) -> R,
        R: Try<Output = Acc>,
    {
        self.0.try_rfold(init, f)
    }

    #[inline]
    fn rfold<Acc, F>(self, init: Acc, f: F) -> Acc
    where
        Self: Sized,
        F: FnMut(Acc, Self::Item) -> Acc,
    {
        self.0.rfold(init, f)
    }

    #[inline]
    fn rfind<P>(&mut self, predicate: P) -> Option<Self::Item>
    where
        Self: Sized,
        P: FnMut(&Self::Item) -> bool,
    {
        self.0.rfind(predicate)
    }
}

impl<A, B> ExactSizeIterator for Chain<A, B>
where
    A: Iterator,
    B: Iterator<Item = A::Item>,
{
    #[inline]
    fn len(&self) -> usize {
        let (lower, upper) = self.0.size_hint();
        debug_assert_eq!(upper, Some(lower));
        lower
    }
}

impl<A, B> FusedIterator for Chain<A, B>
where
    A: FusedIterator,
    B: FusedIterator<Item = A::Item>,
{
}

#[expect(
    unsafe_code,
    reason = "Chain delegates all iteration and size_hint directly to a TrustedLen \
              core::iter::Chain"
)]
// SAFETY: `core::iter::Chain<A, B>` implements `TrustedLen` whenever `A: TrustedLen` and `B:
// TrustedLen<Item = A::Item>`, guaranteeing that `self.0.size_hint()` reports the exact
// remaining count (or `(usize::MAX, None)` when more than `usize::MAX` items remain) and that
// `self.0` yields that count or diverges. `Chain<A, B>` delegates `size_hint` and every
// `Iterator` and `DoubleEndedIterator` method directly to `self.0` without altering the yielded
// items or bounds. Therefore `Chain<A, B>` upholds `TrustedLen`.
unsafe impl<A, B> TrustedLen for Chain<A, B>
where
    A: TrustedLen,
    B: TrustedLen<Item = A::Item>,
{
}
