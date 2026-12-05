use core::{
    fmt::{self, Debug},
    iter::{FusedIterator, TrustedLen},
    marker::{Destruct, PhantomData},
    mem::{self, MaybeUninit},
};

use super::IdArrayVec;

/// Owning iterator moving elements out of an [`IdArrayVec`].
pub struct IntoIter<I, T, const N: usize> {
    // Invariant: `self.front <= self.back <= N`, and slots `self.front..self.back` hold
    // initialized `T` values.
    data: [MaybeUninit<T>; N],
    front: usize,
    back: usize,
    _marker: PhantomData<fn(&I)>,
}

impl<I, T, const N: usize> IntoIter<I, T, N> {
    #[expect(
        unsafe_code,
        reason = "the active range `self.front..self.back` is maintained as initialized"
    )]
    #[inline]
    const fn as_raw_slice(&self) -> &[T] {
        // SAFETY: `IntoIter` maintains `self.front <= self.back <= N` and initializes every slot
        // in `self.front..self.back`.
        unsafe { self.data[self.front..self.back].assume_init_ref() }
    }
}

impl<I, T, const N: usize> Iterator for IntoIter<I, T, N> {
    type Item = T;

    #[expect(
        unsafe_code,
        reason = "moves the front initialized element out after advancing front"
    )]
    #[inline]
    fn next(&mut self) -> Option<Self::Item> {
        if self.front == self.back {
            return None;
        }

        let index = self.front;
        self.front += 1;

        let front = mem::replace(&mut self.data[index], MaybeUninit::uninit());

        // SAFETY: `index < self.back <= N`, so slot `index` holds an initialized `T`. Advancing
        // `self.front` first relinquishes ownership so `Drop` will not touch the moved element.
        Some(unsafe { front.assume_init() })
    }

    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        let len = self.back - self.front;

        (len, Some(len))
    }
}

impl<I, T, const N: usize> DoubleEndedIterator for IntoIter<I, T, N> {
    #[expect(
        unsafe_code,
        reason = "moves the back initialized element out after decrementing back"
    )]
    #[inline]
    fn next_back(&mut self) -> Option<Self::Item> {
        if self.front == self.back {
            return None;
        }

        self.back -= 1;

        let back = mem::replace(&mut self.data[self.back], MaybeUninit::uninit());

        // SAFETY: `self.front <= self.back < N`, so slot `self.back` held an initialized `T`.
        // Decrementing `self.back` first relinquishes ownership so `Drop` will not touch the moved
        // element.
        Some(unsafe { back.assume_init() })
    }
}

impl<I, T, const N: usize> ExactSizeIterator for IntoIter<I, T, N> {
    #[inline]
    fn len(&self) -> usize {
        self.back - self.front
    }
}

#[expect(
    unsafe_code,
    reason = "IntoIter reports its exact remaining count from front and back"
)]
// SAFETY: `size_hint` returns `(len, Some(len))` where `len = self.back - self.front`, and each
// call to `next` or `next_back` yields `Some` and reduces `len` by 1 until `self.front ==
// self.back`.
unsafe impl<I, T, const N: usize> TrustedLen for IntoIter<I, T, N> {}

impl<I, T, const N: usize> FusedIterator for IntoIter<I, T, N> {}

const impl<I, T, const N: usize> Drop for IntoIter<I, T, N>
where
    T: [const] Destruct,
{
    #[expect(
        unsafe_code,
        reason = "drops remaining initialized elements after collapsing the active range"
    )]
    #[inline]
    fn drop(&mut self) {
        let front = self.front;
        let back = self.back;

        if front == back {
            return;
        }

        // Collapse the active range before running destructors so an unwinding `Drop` cannot drop
        // any remaining element twice.
        self.front = back;

        // SAFETY: `front < back <= N`, so slots `front..back` hold initialized `T` values inside
        // `self.data`. Updating `self.front` first transfers unique ownership to `drop_in_place`.
        unsafe {
            self.data[front..back].assume_init_drop();
        }
    }
}

impl<I, T, const N: usize> Debug for IntoIter<I, T, N>
where
    T: Debug,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_tuple("IntoIter")
            .field(&self.as_raw_slice())
            .finish()
    }
}

impl<I, T, const N: usize> Clone for IntoIter<I, T, N>
where
    T: Clone,
{
    #[inline]
    fn clone(&self) -> Self {
        let mut cloned = Self {
            data: [const { MaybeUninit::uninit() }; N],
            front: 0,
            back: 0,
            _marker: PhantomData,
        };

        // We don't write `back` at once, but instead after each write, as `clone` can panic and we
        // would otherwise drop uninitialized items, leading to UB.
        for item in self.as_raw_slice() {
            cloned.data[cloned.back].write(item.clone());
            cloned.back += 1;
        }

        cloned
    }
}

impl<I, T, const N: usize> IntoIterator for IdArrayVec<I, T, N> {
    type IntoIter = IntoIter<I, T, N>;
    type Item = T;

    #[inline]
    fn into_iter(mut self) -> Self::IntoIter {
        let back = self.len;

        // Zero `len` before taking `data` so `IdArrayVec::drop` drops nothing when `self` ends.
        self.len = 0;
        let data = mem::replace(&mut self.data, [const { MaybeUninit::uninit() }; N]);

        IntoIter {
            data,
            front: 0,
            back,
            _marker: PhantomData,
        }
    }
}
