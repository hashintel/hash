use core::{array, iter::FusedIterator, num::NonZero, ops::Try};

/// Iterator adapter that pairs an iterator with a known remaining item count.
///
/// Construct an [`ExactSize`] with [`Self::new`] when you know how many items the inner
/// iterator will yield. To chain two existing [`ExactSizeIterator`] values while preserving
/// [`core::iter::TrustedLen`], use [`chain_exact()`].
///
/// # Example
///
/// ```rust
/// use hashql_core::iter::ExactSize;
///
/// let nested = [[1, 2], [3, 4]];
/// let mut iter = ExactSize::new(nested.into_iter().flatten(), 4);
///
/// assert_eq!(iter.len(), 4);
/// assert_eq!(iter.next(), Some(1));
/// assert_eq!(iter.next_back(), Some(4));
/// assert_eq!(iter.len(), 2);
/// ```
///
/// [`chain_exact()`]: super::chain_exact
#[derive(Debug)]
#[derive_const(Clone)]
#[must_use = "iterators are lazy and do nothing unless consumed"]
pub struct ExactSize<I> {
    iter: I,
    len: usize,
}

impl<I> ExactSize<I> {
    /// Wraps `iter` with its remaining item count `len`.
    ///
    /// The caller must ensure `iter` yields exactly `len` items.
    // unchecked at construction because `I` need not report an upper bound. A wrong `len` only
    // affects logical length reporting, never memory safety.
    #[inline]
    pub const fn new(iter: I, len: usize) -> Self {
        Self { iter, len }
    }
}

impl<I> Iterator for ExactSize<I>
where
    I: Iterator,
{
    type Item = I::Item;

    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        if let Some(item) = self.iter.next() {
            debug_assert!(
                self.len > 0,
                "inner iterator yielded more items than declared length"
            );
            self.len = self.len.saturating_sub(1);
            Some(item)
        } else {
            debug_assert_eq!(
                self.len, 0,
                "inner iterator yielded fewer items than declared length"
            );
            self.len = 0;
            None
        }
    }

    #[inline]
    fn next_chunk<const N: usize>(
        &mut self,
    ) -> Result<[Self::Item; N], array::IntoIter<Self::Item, N>>
    where
        Self: Sized,
    {
        match self.iter.next_chunk() {
            Ok(chunk) => {
                debug_assert!(
                    self.len >= N,
                    "inner iterator yielded more items than declared length"
                );
                self.len = self.len.saturating_sub(N);
                Ok(chunk)
            }
            Err(partial) => {
                debug_assert_eq!(
                    self.len,
                    partial.len(),
                    "inner iterator length disagreed with declared length"
                );
                self.len = 0;
                Err(partial)
            }
        }
    }

    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        (self.len, Some(self.len))
    }

    #[inline]
    fn count(self) -> usize
    where
        Self: Sized,
    {
        let count = self.iter.count();
        debug_assert_eq!(
            count, self.len,
            "inner iterator length disagreed with declared length"
        );
        count
    }

    #[inline]
    fn last(self) -> Option<Self::Item>
    where
        Self: Sized,
    {
        #[cfg(debug_assertions)]
        {
            let mut this = self;
            if let Some(skip) = this.len.checked_sub(1) {
                let advanced = this.advance_by(skip);
                debug_assert_eq!(
                    advanced,
                    Ok(()),
                    "inner iterator yielded fewer items than declared length"
                );
            }

            let last = this.next();
            if last.is_some() {
                let trailing = this.next();
                debug_assert!(
                    trailing.is_none(),
                    "inner iterator yielded more items than declared length"
                );
            }

            last
        }

        #[cfg(not(debug_assertions))]
        {
            self.iter.last()
        }
    }

    #[inline]
    fn advance_by(&mut self, n: usize) -> Result<(), NonZero<usize>> {
        match self.iter.advance_by(n) {
            Ok(()) => {
                debug_assert!(
                    self.len >= n,
                    "inner iterator yielded more items than declared length"
                );
                self.len = self.len.saturating_sub(n);
                Ok(())
            }
            Err(remaining) => {
                let advanced = n - remaining.get();
                debug_assert_eq!(
                    self.len, advanced,
                    "inner iterator length disagreed with declared length"
                );
                self.len = 0;
                Err(remaining)
            }
        }
    }

    #[inline]
    fn try_fold<B, F, R>(&mut self, init: B, mut f: F) -> R
    where
        Self: Sized,
        F: FnMut(B, Self::Item) -> R,
        R: Try<Output = B>,
    {
        let len = &mut self.len;
        let output = self.iter.try_fold(init, |accumulator, item| {
            debug_assert!(
                *len > 0,
                "inner iterator yielded more items than declared length"
            );
            *len = len.saturating_sub(1);
            f(accumulator, item)
        })?;
        debug_assert_eq!(
            self.len, 0,
            "inner iterator yielded fewer items than declared length"
        );
        self.len = 0;
        R::from_output(output)
    }

    #[inline]
    fn fold<B, F>(self, init: B, mut f: F) -> B
    where
        Self: Sized,
        F: FnMut(B, Self::Item) -> B,
    {
        let mut count = 0_usize;
        let output = self.iter.fold(init, |accumulator, item| {
            count = count.saturating_add(1);
            f(accumulator, item)
        });

        debug_assert_eq!(
            count, self.len,
            "inner iterator length disagreed with declared length"
        );

        output
    }
}

impl<I> DoubleEndedIterator for ExactSize<I>
where
    I: DoubleEndedIterator,
{
    #[inline]
    fn next_back(&mut self) -> Option<Self::Item> {
        if let Some(item) = self.iter.next_back() {
            debug_assert!(
                self.len > 0,
                "inner iterator yielded more items than declared length"
            );
            self.len = self.len.saturating_sub(1);
            Some(item)
        } else {
            debug_assert_eq!(
                self.len, 0,
                "inner iterator yielded fewer items than declared length"
            );
            self.len = 0;
            None
        }
    }

    #[inline]
    fn next_chunk_back<const N: usize>(
        &mut self,
    ) -> Result<[Self::Item; N], array::IntoIter<Self::Item, N>>
    where
        Self: Sized,
    {
        match self.iter.next_chunk_back() {
            Ok(chunk) => {
                debug_assert!(
                    self.len >= N,
                    "inner iterator yielded more items than declared length"
                );
                self.len = self.len.saturating_sub(N);
                Ok(chunk)
            }
            Err(partial) => {
                debug_assert_eq!(
                    self.len,
                    partial.len(),
                    "inner iterator length disagreed with declared length"
                );
                self.len = 0;
                Err(partial)
            }
        }
    }

    #[inline]
    fn advance_back_by(&mut self, n: usize) -> Result<(), NonZero<usize>> {
        match self.iter.advance_back_by(n) {
            Ok(()) => {
                debug_assert!(
                    self.len >= n,
                    "inner iterator yielded more items than declared length"
                );
                self.len = self.len.saturating_sub(n);
                Ok(())
            }
            Err(remaining) => {
                let advanced = n - remaining.get();
                debug_assert_eq!(
                    self.len, advanced,
                    "inner iterator length disagreed with declared length"
                );
                self.len = 0;
                Err(remaining)
            }
        }
    }

    #[inline]
    fn try_rfold<B, F, R>(&mut self, init: B, mut f: F) -> R
    where
        Self: Sized,
        F: FnMut(B, Self::Item) -> R,
        R: Try<Output = B>,
    {
        let len = &mut self.len;
        let output = self.iter.try_rfold(init, |accumulator, item| {
            debug_assert!(
                *len > 0,
                "inner iterator yielded more items than declared length"
            );
            *len = len.saturating_sub(1);
            f(accumulator, item)
        })?;
        debug_assert_eq!(
            self.len, 0,
            "inner iterator yielded fewer items than declared length"
        );
        self.len = 0;
        R::from_output(output)
    }

    #[inline]
    fn rfold<B, F>(self, init: B, mut f: F) -> B
    where
        Self: Sized,
        F: FnMut(B, Self::Item) -> B,
    {
        let mut count = 0_usize;
        let output = self.iter.rfold(init, |accumulator, item| {
            count = count.saturating_add(1);
            f(accumulator, item)
        });

        debug_assert_eq!(
            count, self.len,
            "inner iterator length disagreed with declared length"
        );

        output
    }
}

impl<I> ExactSizeIterator for ExactSize<I>
where
    I: Iterator,
{
    #[inline]
    fn len(&self) -> usize {
        self.len
    }
}

impl<I> FusedIterator for ExactSize<I> where I: FusedIterator {}

#[cfg(test)]
mod tests {
    use core::{num::NonZero, ops::ControlFlow};

    use super::ExactSize;

    #[test]
    fn exact_size_forward_and_back() {
        let mut iter = ExactSize::new([[1, 2], [3, 4]].into_iter().flatten(), 4);

        assert_eq!(iter.len(), 4);
        assert_eq!(iter.size_hint(), (4, Some(4)));
        assert_eq!(iter.next(), Some(1));
        assert_eq!(iter.len(), 3);
        assert_eq!(iter.next_back(), Some(4));
        assert_eq!(iter.len(), 2);
        assert_eq!(iter.next_back(), Some(3));
        assert_eq!(iter.len(), 1);
        assert_eq!(iter.next(), Some(2));
        assert_eq!(iter.len(), 0);
        assert_eq!(iter.size_hint(), (0, Some(0)));
        assert_eq!(iter.next(), None);
        assert_eq!(iter.next_back(), None);
        assert_eq!(iter.len(), 0);
    }

    #[test]
    fn exact_size_advance_by() {
        let mut iter = ExactSize::new([10, 20, 30, 40, 50].into_iter(), 5);

        assert_eq!(iter.advance_by(0), Ok(()));
        assert_eq!(iter.len(), 5);

        assert_eq!(iter.advance_by(2), Ok(()));
        assert_eq!(iter.len(), 3);
        assert_eq!(iter.next(), Some(30));
        assert_eq!(iter.len(), 2);

        assert_eq!(
            iter.advance_by(5),
            Err(const { NonZero::new(3).expect("non-zero") })
        );
        assert_eq!(iter.len(), 0);
        assert_eq!(iter.next(), None);
    }

    #[test]
    fn exact_size_advance_back_by() {
        let mut iter = ExactSize::new([10, 20, 30, 40, 50].into_iter(), 5);

        assert_eq!(iter.advance_back_by(2), Ok(()));
        assert_eq!(iter.len(), 3);
        assert_eq!(iter.next_back(), Some(30));
        assert_eq!(iter.len(), 2);

        assert_eq!(
            iter.advance_back_by(4),
            Err(const { NonZero::new(2).expect("non-zero") })
        );
        assert_eq!(iter.len(), 0);
        assert_eq!(iter.next_back(), None);
    }

    #[test]
    fn exact_size_nth_and_nth_back() {
        let mut iter = ExactSize::new([1, 2, 3, 4, 5, 6].into_iter(), 6);

        assert_eq!(iter.nth(1), Some(2));
        assert_eq!(iter.len(), 4);
        assert_eq!(iter.nth_back(1), Some(5));
        assert_eq!(iter.len(), 2);
        assert_eq!(iter.collect::<Vec<_>>(), [3, 4]);
    }

    #[test]
    fn exact_size_try_fold_short_circuit_and_complete() {
        let mut iter = ExactSize::new([1, 2, 3, 4].into_iter(), 4);

        let stopped = iter.try_fold(0, |accumulator, item| {
            if item == 2 {
                ControlFlow::Break(accumulator)
            } else {
                ControlFlow::Continue(accumulator + item)
            }
        });
        assert_eq!(stopped, ControlFlow::Break(1));
        assert_eq!(iter.len(), 2);

        let finished = iter.try_fold(0, |accumulator, item| {
            ControlFlow::<(), _>::Continue(accumulator + item)
        });
        assert_eq!(finished, ControlFlow::Continue(7));
        assert_eq!(iter.len(), 0);
    }

    #[test]
    fn exact_size_try_rfold_short_circuit_and_complete() {
        let mut iter = ExactSize::new([1, 2, 3, 4].into_iter(), 4);

        let stopped = iter.try_rfold(0, |accumulator, item| {
            if item == 3 {
                ControlFlow::Break(accumulator)
            } else {
                ControlFlow::Continue(accumulator + item)
            }
        });
        assert_eq!(stopped, ControlFlow::Break(4));
        assert_eq!(iter.len(), 2);

        let finished = iter.try_rfold(0, |accumulator, item| {
            ControlFlow::<(), _>::Continue(accumulator + item)
        });
        assert_eq!(finished, ControlFlow::Continue(3));
        assert_eq!(iter.len(), 0);
    }

    #[test]
    fn exact_size_fold_and_rfold() {
        let forward =
            ExactSize::new([1, 2, 3].into_iter(), 3).fold(Vec::new(), |mut items, item| {
                items.push(item);
                items
            });
        assert_eq!(forward, [1, 2, 3]);

        let reverse =
            ExactSize::new([1, 2, 3].into_iter(), 3).rfold(Vec::new(), |mut items, item| {
                items.push(item);
                items
            });
        assert_eq!(reverse, [3, 2, 1]);
    }

    #[test]
    fn exact_size_next_chunk() {
        let mut iter = ExactSize::new([1, 2, 3, 4, 5].into_iter(), 5);

        assert_eq!(iter.next_chunk::<2>().expect("chunk should fill"), [1, 2]);
        assert_eq!(iter.len(), 3);

        let partial = iter.next_chunk::<4>().expect_err("chunk should fall short");
        assert_eq!(partial.as_slice(), &[3, 4, 5]);
        assert_eq!(iter.len(), 0);
    }

    #[test]
    fn exact_size_next_chunk_back() {
        let mut iter = ExactSize::new([1, 2, 3, 4, 5].into_iter(), 5);

        assert_eq!(
            iter.next_chunk_back::<2>().expect("chunk should fill"),
            [4, 5]
        );
        assert_eq!(iter.len(), 3);

        let partial = iter
            .next_chunk_back::<4>()
            .expect_err("chunk should fall short");
        assert_eq!(partial.as_slice(), &[1, 2, 3]);
        assert_eq!(iter.len(), 0);
    }

    #[test]
    fn exact_size_count_and_last() {
        assert_eq!(ExactSize::new([1, 2, 3].into_iter(), 3).count(), 3);
        assert_eq!(ExactSize::new([1, 2, 3].into_iter(), 3).last(), Some(3));
        assert_eq!(ExactSize::new([0_i32; 0].into_iter(), 0).last(), None);
    }

    #[test]
    fn exact_size_const_new_and_clone() {
        const ORIGINAL: ExactSize<core::ops::Range<u32>> = ExactSize::new(1..4, 3);
        const CLONED: ExactSize<core::ops::Range<u32>> = ORIGINAL.clone();

        assert_eq!(ORIGINAL.len(), 3);
        assert_eq!(CLONED.collect::<Vec<_>>(), [1, 2, 3]);
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "inner iterator yielded fewer items than declared length")]
    fn exact_size_under_yield_panics() {
        let mut iter = ExactSize::new([1].into_iter(), 2);
        assert_eq!(iter.next(), Some(1));
        iter.next();
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "inner iterator yielded more items than declared length")]
    fn exact_size_over_yield_panics() {
        let mut iter = ExactSize::new([1, 2].into_iter(), 1);
        assert_eq!(iter.next(), Some(1));
        iter.next();
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "inner iterator length disagreed with declared length")]
    fn exact_size_fold_mismatch_panics() {
        let _items = ExactSize::new([1].into_iter(), 2).fold(Vec::new(), |mut items, item| {
            items.push(item);
            items
        });
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "inner iterator length disagreed with declared length")]
    fn exact_size_rfold_mismatch_panics() {
        let _items = ExactSize::new([1, 2].into_iter(), 1).rfold(Vec::new(), |mut items, item| {
            items.push(item);
            items
        });
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "inner iterator yielded fewer items than declared length")]
    fn exact_size_last_under_yield_panics() {
        let _last = ExactSize::new([1].into_iter(), 2).last();
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "inner iterator yielded more items than declared length")]
    fn exact_size_last_over_yield_panics() {
        let _last = ExactSize::new([1, 2].into_iter(), 1).last();
    }
}
