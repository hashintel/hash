//! Exact-size iterator adapters and combinators.
//!
//! Standard library combinators such as [`core::iter::Chain`] omit [`ExactSizeIterator`] because
//! combining two lengths can overflow `usize`. This module provides [`ExactSize`] for iterators
//! whose remaining count is tracked externally, plus [`Chain`] and [`chain_exact()`] for combining
//! two exact-size iterators whose total length fits in `usize`. [`Chain`] preserves
//! [`core::iter::TrustedLen`] whenever both inputs implement it.

use core::iter;

mod chain;
mod exact;

pub use self::{chain::Chain, exact::ExactSize};

/// Chains two exact-size iterators into an exact-size [`Chain`] iterator.
///
/// Both inputs are converted with [`IntoIterator::into_iter`], and their combined
/// [`Iterator::size_hint`] is verified to be exact and representable in `usize`. The returned
/// iterator implements [`core::iter::TrustedLen`] whenever both input iterators implement it.
///
/// # Panics
///
/// Panics if the combined [`Iterator::size_hint`] is not exact or overflows `usize`.
///
/// # Example
///
/// ```
/// use hashql_core::iter;
///
/// let mut chained = iter::chain_exact([1, 2], [3, 4, 5]);
/// assert_eq!(chained.len(), 5);
/// assert_eq!(chained.next(), Some(1));
/// assert_eq!(chained.next_back(), Some(5));
/// assert_eq!(chained.len(), 3);
/// assert_eq!(chained.collect::<Vec<_>>(), [2, 3, 4]);
/// ```
#[expect(
    unsafe_code,
    reason = "verifies the combined size_hint before constructing Chain"
)]
#[inline]
pub fn chain_exact<A, B>(first: A, second: B) -> Chain<A::IntoIter, B::IntoIter>
where
    A: IntoIterator<IntoIter: ExactSizeIterator>,
    B: IntoIterator<Item = A::Item, IntoIter: ExactSizeIterator>,
{
    let chained = iter::chain(first, second);
    let (lower, upper) = chained.size_hint();
    assert_eq!(
        upper,
        Some(lower),
        "chained iterator length must be exact and fit in `usize`"
    );

    // SAFETY: Both `first` and `second` implement `ExactSizeIterator` and report an exact
    // `size_hint`. The assertion above verifies that their combined `size_hint` equals
    // `(lower, Some(lower))` without overflowing `usize`, and advancing `chained` only decreases
    // remaining counts. Therefore `Chain::new_unchecked`'s precondition holds.
    unsafe { Chain::new_unchecked(chained) }
}

#[cfg(test)]
mod tests {
    use core::{
        array, assert_matches,
        iter::{self, TrustedLen},
        num::NonZero,
        ops::ControlFlow,
        panic::AssertUnwindSafe,
    };
    use std::panic::catch_unwind;

    use super::{Chain, ExactSize, chain_exact};

    const fn assert_trusted_len<I: TrustedLen>(_: &I) {}

    struct InconsistentLenIter(array::IntoIter<u8, 3>);

    impl Iterator for InconsistentLenIter {
        type Item = u8;

        fn next(&mut self) -> Option<Self::Item> {
            self.0.next()
        }

        fn size_hint(&self) -> (usize, Option<usize>) {
            self.0.size_hint()
        }
    }

    impl ExactSizeIterator for InconsistentLenIter {
        fn len(&self) -> usize {
            999
        }
    }

    #[expect(
        unsafe_code,
        reason = "test fixture delegates size_hint and next to array::IntoIter"
    )]
    // SAFETY: `InconsistentLenIter` delegates `next` and `size_hint` directly to
    // `array::IntoIter`, which implements `TrustedLen`.
    unsafe impl TrustedLen for InconsistentLenIter {}

    #[test]
    fn chain_both_non_empty() {
        let mut chained = chain_exact([1, 2], [3, 4, 5]);
        assert_trusted_len(&chained);
        assert_eq!(chained.len(), 5);
        assert_eq!(chained.size_hint(), (5, Some(5)));
        assert_eq!(chained.next(), Some(1));
        assert_eq!(chained.len(), 4);
        assert_eq!(chained.collect::<Vec<_>>(), [2, 3, 4, 5]);
    }

    #[test]
    fn chain_empty_sides() {
        let empty_first = chain_exact([] as [i32; 0], [1, 2]);
        assert_eq!(empty_first.len(), 2);
        assert_eq!(empty_first.collect::<Vec<_>>(), [1, 2]);

        let empty_second = chain_exact([1, 2], [] as [i32; 0]);
        assert_eq!(empty_second.len(), 2);
        assert_eq!(empty_second.collect::<Vec<_>>(), [1, 2]);

        let mut both_empty = chain_exact([] as [i32; 0], [] as [i32; 0]);
        assert_eq!(both_empty.len(), 0);
        assert_eq!(both_empty.next(), None);
    }

    #[test]
    fn chain_mixed_ends() {
        let mut chained = chain_exact([1, 2], [3, 4]);
        assert_eq!(chained.next_back(), Some(4));
        assert_eq!(chained.len(), 3);
        assert_eq!(chained.next(), Some(1));
        assert_eq!(chained.len(), 2);
        assert_eq!(chained.next_back(), Some(3));
        assert_eq!(chained.len(), 1);
        assert_eq!(chained.next(), Some(2));
        assert_eq!(chained.len(), 0);
        assert_eq!(chained.next(), None);
        assert_eq!(chained.next_back(), None);
    }

    #[test]
    fn chain_advance_and_nth_across_boundary() {
        let mut chained = chain_exact([1, 2], [3, 4, 5]);
        assert_eq!(chained.advance_by(2), Ok(()));
        assert_eq!(chained.len(), 3);
        assert_eq!(chained.nth(1), Some(4));
        assert_eq!(chained.len(), 1);
        assert_eq!(
            chained.advance_by(3),
            Err(const { NonZero::new(2).expect("non-zero") })
        );
        assert_eq!(chained.len(), 0);
    }

    #[test]
    fn chain_find_and_rfind() {
        let mut chained = chain_exact([1, 2], [3, 4, 5]);
        assert_eq!(chained.find(|&item| item == 3), Some(3));
        assert_eq!(chained.len(), 2);
        assert_eq!(chained.rfind(|&item| item == 4), Some(4));
        assert_eq!(chained.len(), 0);
    }

    #[test]
    fn chain_try_fold_across_boundary() {
        let mut chained = chain_exact([1, 2], [3, 4]);
        let stopped = chained.try_fold(0, |accumulator, item| {
            if item == 3 {
                ControlFlow::Break(accumulator)
            } else {
                ControlFlow::Continue(accumulator + item)
            }
        });
        assert_eq!(stopped, ControlFlow::Break(3));
        assert_eq!(chained.len(), 1);
        assert_eq!(chained.next(), Some(4));
        assert_eq!(chained.len(), 0);
    }

    #[test]
    fn chain_next_chunk_across_boundary() {
        let mut chained = chain_exact([1, 2], [3, 4, 5]);
        assert_eq!(
            chained.next_chunk::<3>().expect("chunk should fill"),
            [1, 2, 3]
        );
        assert_eq!(chained.len(), 2);
        assert_eq!(
            chained.next_chunk_back::<2>().expect("chunk should fill"),
            [4, 5]
        );
        assert_eq!(chained.len(), 0);
    }

    #[test]
    fn chain_nested_and_exact_size_input() {
        let nested = chain_exact(chain_exact([1, 2], [3]), [4, 5]);
        assert_trusted_len(&nested);
        assert_eq!(nested.len(), 5);
        assert_eq!(nested.collect::<Vec<_>>(), [1, 2, 3, 4, 5]);

        let with_exact = chain_exact(ExactSize::new(iter::once([1, 2]).flatten(), 2), [3, 4]);
        assert_eq!(with_exact.len(), 4);
        assert_eq!(with_exact.collect::<Vec<_>>(), [1, 2, 3, 4]);
    }

    #[test]
    fn chain_unwind_preserves_size_hint() {
        let mut chained = chain_exact(
            [1, 2].into_iter().map(|item| {
                assert_ne!(item, 1, "simulated panic");
                item * 2
            }),
            [3],
        );
        assert_trusted_len(&chained);

        let panicked = catch_unwind(AssertUnwindSafe(|| chained.next()));
        assert_matches!(panicked, Err(_));
        assert_eq!(chained.len(), 2);
        assert_eq!(chained.size_hint(), (2, Some(2)));
        assert_eq!(chained.collect::<Vec<_>>(), [4, 3]);
    }

    #[test]
    fn chain_uses_trusted_size_hint_over_len() {
        let chained = chain_exact(InconsistentLenIter([1, 2, 3].into_iter()), [4]);
        assert_trusted_len(&chained);
        assert_eq!(chained.len(), 4);
        assert_eq!(chained.size_hint(), (4, Some(4)));
        assert_eq!(chained.collect::<Vec<_>>(), [1, 2, 3, 4]);
    }

    #[test]
    #[should_panic(expected = "chained iterator length must be exact and fit in `usize`")]
    fn chain_length_overflow() {
        let max_len = ExactSize::new(iter::empty::<()>(), usize::MAX);
        let _chained: Chain<_, _> = chain_exact(max_len, iter::once(()));
    }
}
