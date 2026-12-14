//! Fixed-capacity inline vector with typed [`Id`] indexing.

use core::{
    borrow::{Borrow, BorrowMut},
    cmp::Ordering,
    fmt::{self, Debug},
    hash::{Hash, Hasher},
    marker::{Destruct, PhantomData},
    mem::{self, MaybeUninit},
    ops::{Deref, DerefMut},
    slice,
};

mod into_iter;
#[cfg(test)]
mod tests;

pub use self::into_iter::IntoIter;
use super::{Id, IdSlice, check_indices};

/// Fixed-capacity inline vector indexed by typed [`Id`] values.
///
/// Elements live directly inside the struct with capacity `N` and never allocate on the heap.
///
/// # Example
///
/// ```
/// # use hashql_core::id::{IdArrayVec, Id as _, newtype};
/// # newtype!(struct SlotId(u8 is 0..=3));
/// let mut slots = IdArrayVec::<SlotId, &str, 4>::new();
/// let first = slots.try_push("alpha").expect("capacity is four");
/// let second = slots.try_push("beta").expect("capacity is four");
///
/// assert_eq!(slots[first], "alpha");
/// assert_eq!(slots[second], "beta");
/// assert_eq!(slots.pop_front(), Some("alpha"));
/// assert_eq!(slots.len(), 1);
/// ```
pub struct IdArrayVec<I, T, const N: usize> {
    // Invariant: `self.len <= N`, slots `0..self.len` hold initialized `T` values, and slots
    // `self.len..N` are uninitialized.
    data: [MaybeUninit<T>; N],
    len: usize,
    _marker: PhantomData<fn(&I)>,
}

impl<I, T, const N: usize> IdArrayVec<I, T, N> {
    /// Creates an empty vector with inline capacity `N`.
    #[inline]
    #[must_use]
    pub const fn new() -> Self {
        Self {
            data: [const { MaybeUninit::uninit() }; N],
            len: 0,
            _marker: PhantomData,
        }
    }

    /// Returns the fixed inline capacity `N`.
    #[expect(
        clippy::unused_self,
        reason = "matches standard collection capacity(&self) receiver style"
    )]
    #[inline]
    #[must_use]
    pub const fn capacity(&self) -> usize {
        N
    }

    /// Reports whether the vector has reached capacity `N`.
    #[inline]
    #[must_use]
    pub const fn is_full(&self) -> bool {
        self.len == N
    }

    /// Returns how many additional elements can be pushed before reaching capacity `N`.
    #[inline]
    #[must_use]
    pub const fn remaining_capacity(&self) -> usize {
        N - self.len
    }

    #[expect(
        unsafe_code,
        reason = "the prefix `0..self.len` is maintained as initialized"
    )]
    #[inline]
    const fn as_raw_slice(&self) -> &[T] {
        // SAFETY: `IdArrayVec` maintains `self.len <= N` and initializes every slot in
        // `0..self.len`. The returned slice borrows `&self`.
        unsafe { self.data[..self.len].assume_init_ref() }
    }

    #[expect(
        unsafe_code,
        reason = "the prefix `0..self.len` is maintained as initialized"
    )]
    #[inline]
    const fn as_raw_slice_mut(&mut self) -> &mut [T] {
        // SAFETY: `IdArrayVec` maintains `self.len <= N` and initializes every slot in
        // `0..self.len`. The returned mutable slice inherits `&mut self`'s exclusivity.
        unsafe { self.data[..self.len].assume_init_mut() }
    }

    #[expect(unsafe_code, reason = "drops the removed tail after updating length")]
    #[inline]
    const fn truncate_raw(&mut self, new_len: usize)
    where
        T: [const] Destruct,
    {
        if new_len >= self.len {
            return;
        }

        let old_len = self.len;

        // Shrink `len` before running destructors so an unwinding `Drop` cannot drop any element
        // in the removed tail a second time.
        self.len = new_len;

        // SAFETY: `new_len < old_len <= N`, so slots `new_len..old_len` hold initialized `T`
        // values inside `self.data`. Updating `self.len` first transfers unique ownership of that
        // tail to `drop_in_place`.
        unsafe {
            self.data[new_len..old_len].assume_init_drop();
        }
    }

    /// Removes and returns the last element, or `None` when empty.
    #[expect(
        unsafe_code,
        reason = "moves the last initialized element out after decrementing length"
    )]
    #[inline]
    pub const fn pop(&mut self) -> Option<T> {
        if self.len == 0 {
            return None;
        }

        self.len -= 1;

        let data = mem::replace(&mut self.data[self.len], MaybeUninit::uninit());

        // SAFETY: `self.len` was strictly positive and at most `N`, so slot `self.len` held an
        // initialized `T`. Decrementing `self.len` first relinquishes ownership so `Drop` will not
        // touch the moved element.
        Some(unsafe { data.assume_init() })
    }

    /// Removes and returns the first element, shifting remaining elements left by one slot.
    ///
    /// Returns `None` when empty.
    #[expect(
        unsafe_code,
        reason = "assumes the shifted-out first slot is initialized after decrementing length"
    )]
    #[inline]
    pub const fn pop_front(&mut self) -> Option<T> {
        if self.len == 0 {
            return None;
        }

        let old_len = self.len;
        self.len = old_len - 1;

        // Constant-length shifts up to 128 bytes lower to branchless inline SIMD loads and stores.
        // Larger arrays shift only the active prefix so `pop_front` runs in O(len).
        let [front] = if const { size_of::<[T; N]>() <= 128 } {
            self.data.shift_left([MaybeUninit::uninit()])
        } else {
            self.data[..old_len].shift_left([MaybeUninit::uninit()])
        };

        // SAFETY: `old_len` was at least 1 and at most `N`, so slot 0 held an initialized `T`,
        // `shift_left` moved slot 0 into `front` while shifting `1..old_len` into `0..self.len`,
        // and decrementing `self.len` relinquished ownership of the vacated tail slot.
        Some(unsafe { front.assume_init() })
    }

    /// Drops all elements and resets the length to zero.
    #[inline]
    pub const fn clear(&mut self)
    where
        T: [const] Destruct,
    {
        self.truncate_raw(0);
    }
}

impl<I, T, const N: usize> IdArrayVec<I, T, N>
where
    I: Id,
{
    /// Appends `value` if space remains and returns its assigned [`Id`].
    ///
    /// # Errors
    ///
    /// Returns `value` unchanged when the vector is already at capacity `N`.
    ///
    /// # Panics
    ///
    /// Panics if the current length is outside `I`'s valid range.
    #[inline]
    pub const fn try_push(&mut self, value: T) -> Result<I, T>
    where
        I: [const] Id,
    {
        if self.len == N {
            return Err(value);
        }

        let id = I::from_usize(self.len);
        self.data[self.len].write(value);
        self.len += 1;

        Ok(id)
    }

    /// Appends `value` and returns its assigned [`Id`].
    ///
    /// # Panics
    ///
    /// Panics if the vector is already at capacity `N` or if the current length is outside `I`'s
    /// valid range. Use [`Self::try_push`] to handle a full vector without panicking.
    #[inline]
    pub const fn push(&mut self, value: T) -> I
    where
        I: [const] Id + [const] Destruct,
        T: [const] Destruct,
    {
        let Ok(id) = self.try_push(value) else {
            panic!("capacity overflow");
        };

        id
    }

    /// Shortens the vector, keeping only elements before `index`.
    ///
    /// Has no effect if `index` is at or beyond the current length.
    #[inline]
    pub const fn truncate(&mut self, index: I)
    where
        I: [const] Id,
        T: [const] Destruct,
    {
        self.truncate_raw(index.as_usize());
    }

    /// Borrows the initialized elements as an [`IdSlice`].
    #[inline]
    #[must_use]
    pub const fn as_slice(&self) -> &IdSlice<I, T> {
        IdSlice::from_raw(self.as_raw_slice())
    }

    /// Mutably borrows the initialized elements as an [`IdSlice`].
    #[inline]
    #[must_use]
    pub const fn as_mut_slice(&mut self) -> &mut IdSlice<I, T> {
        IdSlice::from_raw_mut(self.as_raw_slice_mut())
    }

    /// Consumes the vector and yields each element paired with its [`Id`].
    ///
    /// # Panics
    ///
    /// Panics if an element index, or zero for an empty vector, is outside `I`'s valid range.
    #[expect(
        unsafe_code,
        reason = "the indices are checked once, before the first conversion"
    )]
    #[inline]
    pub fn into_iter_enumerated(
        self,
    ) -> impl DoubleEndedIterator<Item = (I, T)> + ExactSizeIterator {
        check_indices::<I>(self.len);

        self.into_iter().enumerate().map(|(index, value)| {
            // SAFETY: `check_indices` returned for `self.len`, and `enumerate` yields indices
            // strictly below it.
            (unsafe { I::from_usize_unchecked(index) }, value)
        })
    }
}

const impl<I, T, const N: usize> Drop for IdArrayVec<I, T, N>
where
    T: [const] Destruct,
{
    #[inline]
    fn drop(&mut self) {
        self.clear();
    }
}

impl<I, T, const N: usize> Default for IdArrayVec<I, T, N> {
    #[inline]
    fn default() -> Self {
        Self::new()
    }
}

impl<I, T, const N: usize> Debug for IdArrayVec<I, T, N>
where
    T: Debug,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        Debug::fmt(self.as_raw_slice(), fmt)
    }
}

impl<I, T, const N: usize> Clone for IdArrayVec<I, T, N>
where
    T: Clone,
{
    #[inline]
    fn clone(&self) -> Self {
        let mut cloned = Self::new();

        // We don't set the `len` field here before, to make sure that if the clone panics we do not
        // try to `Drop` uninitialized memory
        for item in self.as_raw_slice() {
            cloned.data[cloned.len].write(item.clone());
            cloned.len += 1;
        }

        cloned
    }

    #[inline]
    fn clone_from(&mut self, source: &Self) {
        self.clear();

        // We don't set the `len` field here before, to make sure that if the clone panics we do not
        // try to `Drop` uninitialized memory
        for item in source.as_raw_slice() {
            self.data[self.len].write(item.clone());
            self.len += 1;
        }
    }
}

impl<I, T, U, const N: usize, const M: usize> PartialEq<IdArrayVec<I, U, M>> for IdArrayVec<I, T, N>
where
    T: PartialEq<U>,
{
    #[inline]
    fn eq(&self, other: &IdArrayVec<I, U, M>) -> bool {
        self.as_raw_slice() == other.as_raw_slice()
    }
}

impl<I, T, const N: usize> Eq for IdArrayVec<I, T, N> where T: Eq {}

impl<I, T, const N: usize, const M: usize> PartialOrd<IdArrayVec<I, T, M>> for IdArrayVec<I, T, N>
where
    T: PartialOrd,
{
    #[inline]
    fn partial_cmp(&self, other: &IdArrayVec<I, T, M>) -> Option<Ordering> {
        self.as_raw_slice().partial_cmp(other.as_raw_slice())
    }
}

impl<I, T, const N: usize> Ord for IdArrayVec<I, T, N>
where
    T: Ord,
{
    #[inline]
    fn cmp(&self, other: &Self) -> Ordering {
        self.as_raw_slice().cmp(other.as_raw_slice())
    }
}

impl<I, T, const N: usize> Hash for IdArrayVec<I, T, N>
where
    T: Hash,
{
    #[inline]
    fn hash<H>(&self, state: &mut H)
    where
        H: Hasher,
    {
        self.as_raw_slice().hash(state);
    }
}

const impl<I, T, const N: usize> Deref for IdArrayVec<I, T, N>
where
    I: Id,
{
    type Target = IdSlice<I, T>;

    #[inline]
    fn deref(&self) -> &Self::Target {
        self.as_slice()
    }
}

const impl<I, T, const N: usize> DerefMut for IdArrayVec<I, T, N>
where
    I: Id,
{
    #[inline]
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.as_mut_slice()
    }
}

impl<I, T, const N: usize> Borrow<IdSlice<I, T>> for IdArrayVec<I, T, N>
where
    I: Id,
{
    #[inline]
    fn borrow(&self) -> &IdSlice<I, T> {
        self.as_slice()
    }
}

impl<I, T, const N: usize> BorrowMut<IdSlice<I, T>> for IdArrayVec<I, T, N>
where
    I: Id,
{
    #[inline]
    fn borrow_mut(&mut self) -> &mut IdSlice<I, T> {
        self.as_mut_slice()
    }
}

impl<'this, I, T, const N: usize> IntoIterator for &'this IdArrayVec<I, T, N>
where
    I: Id,
{
    type IntoIter = slice::Iter<'this, T>;
    type Item = &'this T;

    #[inline]
    fn into_iter(self) -> Self::IntoIter {
        self.as_raw_slice().iter()
    }
}

impl<'this, I, T, const N: usize> IntoIterator for &'this mut IdArrayVec<I, T, N>
where
    I: Id,
{
    type IntoIter = slice::IterMut<'this, T>;
    type Item = &'this mut T;

    #[inline]
    fn into_iter(self) -> Self::IntoIter {
        self.as_raw_slice_mut().iter_mut()
    }
}
