//! Copy-on-write slice transformation for interned data.
//!
//! [`Beef`] transforms elements of an [`Interned<'heap, [T]>`] slice without copying or
//! allocating unless an element actually changes. With a zero-sized allocator of at most pointer
//! alignment (such as [`BeefAllocator`] or [`Global`]), its stack footprint is two pointer-sized
//! words (16 bytes on 64-bit targets), independent of `size_of::<T>()`.
//!
//! [`Beef::new`] uses [`BeefAllocator`], a thread-local LIFO slab allocator with fallback to
//! [`Global`]. [`Beef::new_in`] accepts any caller-supplied [`Allocator`], such as a [`Scratch`]
//! arena or an open [`Scoped`] arena.
//!
//! [`Global`]: alloc::alloc::Global
//! [`Scratch`]: crate::heap::Scratch
//! [`Scoped`]: crate::heap::Scoped
#![expect(unsafe_code)]

use alloc::alloc::handle_alloc_error;
use core::{
    alloc::{Allocator, Layout},
    fmt::{self, Debug},
    hash::Hash,
    marker::PhantomData,
    mem::ManuallyDrop,
    ops::{ControlFlow, FromResidual, Try},
    ptr::{self, NonNull},
    slice,
};

mod allocator;
#[cfg(test)]
mod tests;

pub use self::allocator::BeefAllocator;
use super::{InternSet, Interned};
use crate::heap::PhaseAllocator;

const OWNED_BIT: usize = 1_usize << (usize::BITS - 1);
const LEN_MASK: usize = !OWNED_BIT;

struct OwnedBufferGuard<'alloc, T, A: Allocator>
where
    T: Copy,
{
    ptr: NonNull<T>,
    len: usize,
    alloc: &'alloc A,
}

impl<'alloc, T, A: Allocator> OwnedBufferGuard<'alloc, T, A>
where
    T: Copy,
{
    #[inline]
    fn alloc_uninit(len: usize, alloc: &'alloc A) -> Self {
        if size_of::<T>() == 0 || len == 0 {
            return Self {
                ptr: NonNull::dangling(),
                len,
                alloc,
            };
        }

        let layout = Layout::array::<T>(len).expect("slice layout overflow");
        let ptr = alloc
            .allocate(layout)
            .unwrap_or_else(|_| handle_alloc_error(layout))
            .cast::<T>();

        Self { ptr, len, alloc }
    }

    #[inline]
    fn with_prefix(source: &[T], index: usize, mapped: T, alloc: &'alloc A) -> Self {
        debug_assert!(index < source.len());

        let guard = Self::alloc_uninit(source.len(), alloc);
        let destination = guard.as_ptr();

        if index > 0 {
            // SAFETY: `destination` is a fresh buffer of `source.len()` elements disjoint from
            // `source`, and `index < source.len()`.
            unsafe {
                ptr::copy_nonoverlapping(source.as_ptr(), destination.as_ptr(), index);
            }
        }

        // SAFETY: `index < source.len()`, and `destination` holds `source.len()` exclusively owned
        // elements.
        unsafe {
            destination.add(index).write(mapped);
        }

        guard
    }

    #[inline]
    const fn as_ptr(&self) -> NonNull<T> {
        self.ptr
    }

    #[inline]
    fn finish_with_suffix(self, source: &[T], offset: usize) -> NonNull<T> {
        debug_assert_eq!(source.len(), self.len);
        debug_assert!(offset <= self.len);

        let remaining = self.len - offset;
        if remaining > 0 {
            // SAFETY: `self.ptr` and `source` are disjoint buffers of length `self.len`, and
            // `offset + remaining == self.len`.
            unsafe {
                ptr::copy_nonoverlapping(
                    source.as_ptr().add(offset),
                    self.ptr.as_ptr().add(offset),
                    remaining,
                );
            }
        }

        self.into_ptr()
    }

    #[inline]
    const fn into_ptr(self) -> NonNull<T> {
        let this = ManuallyDrop::new(self);
        this.ptr
    }
}

impl<T, A: Allocator> Drop for OwnedBufferGuard<'_, T, A>
where
    T: Copy,
{
    #[inline]
    fn drop(&mut self) {
        if size_of::<T>() != 0 && self.len != 0 {
            let layout = Layout::array::<T>(self.len).expect("valid allocated layout");

            // SAFETY: `self.alloc.allocate` produced `self.ptr` with `layout`, and `T: Copy`
            // requires no element destructors.
            unsafe {
                self.alloc.deallocate(self.ptr.cast::<u8>(), layout);
            }
        }
    }
}

/// Copy-on-write slice builder for element-wise transforms over an [`Interned<'heap, [T]>`].
///
/// `Beef` starts by borrowing the original interned slice with no copy and no allocation. On the
/// first element whose transformed value differs from the original, it allocates an exact-length
/// owned buffer from `A` and copies the unchanged prefix, writing each remaining transformed
/// element directly into the buffer. Subsequent transforms mutate that buffer in place.
///
/// Calling [`finish`](Self::finish) or [`finish_with`](Self::finish_with) returns the original
/// [`Interned`] handle directly when no element changed, or interns the owned buffer otherwise.
///
/// With a zero-sized allocator of at most pointer alignment, `Beef` and `Option<Beef>` both occupy
/// two pointer-sized words (16 bytes on 64-bit targets). The high bit of the length word tags
/// ownership, keeping [`len`], [`is_empty`], and [`as_slice`] branchless.
///
/// [`len`]: Self::len
/// [`is_empty`]: Self::is_empty
/// [`as_slice`]: Self::as_slice
pub struct Beef<'heap, T, A: Allocator = BeefAllocator> {
    ptr: NonNull<T>,
    tagged_len: usize,
    alloc: A,
    _marker: PhantomData<&'heap [T]>,
}

const _: () = {
    assert!(size_of::<Beef<'_, u32>>() == 2 * size_of::<usize>());
    assert!(size_of::<Option<Beef<'_, u32>>>() == 2 * size_of::<usize>());
    assert!(size_of::<Beef<'_, [u64; 8]>>() == 2 * size_of::<usize>());
    assert!(size_of::<Beef<'_, u32, alloc::alloc::Global>>() == 2 * size_of::<usize>());
};

impl<'heap, T> Beef<'heap, T, BeefAllocator> {
    /// Creates a [`Beef`] borrowing `slice`, using [`BeefAllocator`] if a mutation occurs.
    ///
    /// # Panics
    ///
    /// Panics if `T` is zero-sized and `slice.len()` exceeds `isize::MAX as usize`.
    ///
    /// # Example
    ///
    /// ```
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let interned = interner.intern_slice(&[1, 2, 3]);
    /// let beef = Beef::new(interned);
    ///
    /// assert_eq!(beef.as_slice(), &[1, 2, 3]);
    /// ```
    #[inline]
    #[must_use]
    pub const fn new(slice: Interned<'heap, [T]>) -> Self {
        Self::new_in(slice, BeefAllocator::new())
    }
}

impl<'heap, T, A: Allocator> Beef<'heap, T, A> {
    #[inline]
    const fn is_owned(&self) -> bool {
        (self.tagged_len & OWNED_BIT) != 0
    }

    #[inline]
    const fn raw_len(&self) -> usize {
        self.tagged_len & LEN_MASK
    }

    /// Returns the original interned slice.
    ///
    /// # Safety
    ///
    /// `self.is_owned()` must be `false`.
    #[inline]
    const unsafe fn interned_slice(&self) -> &'heap [T] {
        debug_assert!(!self.is_owned());

        // SAFETY: Caller guarantees `OWNED_BIT` is clear, ensuring `self.ptr` and
        // `self.tagged_len` came directly from the original `Interned<'heap, [T]>` valid for
        // `'heap`.
        unsafe { slice::from_raw_parts(self.ptr.as_ptr(), self.tagged_len) }
    }

    /// Returns mutable access to the owned buffer.
    ///
    /// # Safety
    ///
    /// `self.is_owned()` must be `true`.
    #[inline]
    const unsafe fn owned_slice_mut(&mut self) -> &mut [T] {
        debug_assert!(self.is_owned());

        // SAFETY: Caller guarantees `OWNED_BIT` is active, ensuring `self.ptr` points to a
        // uniquely owned, initialized buffer of `self.raw_len()` elements.
        unsafe { slice::from_raw_parts_mut(self.ptr.as_ptr(), self.raw_len()) }
    }

    /// Transitions `self` from borrowed to owned with an initialized buffer.
    ///
    /// # Safety
    ///
    /// `self.is_owned()` must be `false`, and `len` must satisfy `len <= LEN_MASK`. `ptr` must
    /// point to an exclusively owned, initialized buffer of `len` `Copy` elements allocated from
    /// `self.alloc` (or `NonNull::dangling()` when `size_of::<T>() == 0 || len == 0`).
    #[inline]
    unsafe fn commit_owned(&mut self, ptr: NonNull<T>, len: usize) {
        debug_assert!(!self.is_owned());
        debug_assert!(len <= LEN_MASK);

        self.ptr = ptr;
        self.tagged_len = len | OWNED_BIT;
    }

    #[cold]
    #[inline(never)]
    fn map_transition(
        &mut self,
        source: &'heap [T],
        index: usize,
        mapped: T,
        mut closure: impl FnMut(T) -> T,
    ) where
        T: Copy,
    {
        let len = source.len();
        let guard = OwnedBufferGuard::<T, A>::with_prefix(source, index, mapped, &self.alloc);
        let destination = guard.as_ptr();

        let tail_start = index + 1;
        for (step, &value) in source[tail_start..].iter().enumerate() {
            let next = closure(value);

            // SAFETY: `tail_start + step < len`, and `destination` holds `len` exclusively owned
            // elements.
            unsafe {
                destination.add(tail_start + step).write(next);
            }
        }

        let ptr = guard.into_ptr();
        // SAFETY: `map` calls `map_transition` only from the borrowed arm, `len` came from
        // `source`, and the loop populated every slot `0..len` in the `self.alloc` buffer.
        unsafe {
            self.commit_owned(ptr, len);
        }
    }

    #[cold]
    #[inline(never)]
    fn try_map_transition<F, U>(
        &mut self,
        source: &'heap [T],
        index: usize,
        mapped: T,
        mut closure: impl FnMut(T) -> F,
    ) -> U
    where
        T: Copy,
        F: Try<Output = T>,
        U: Try<Output = (), Residual = F::Residual>,
    {
        let len = source.len();
        let guard = OwnedBufferGuard::<T, A>::with_prefix(source, index, mapped, &self.alloc);
        let destination = guard.as_ptr();

        let tail_start = index + 1;
        for (step, &value) in source[tail_start..].iter().enumerate() {
            let offset = tail_start + step;
            match closure(value).branch() {
                ControlFlow::Continue(next) => {
                    // SAFETY: `offset < len`, and `destination` holds `len` exclusively owned
                    // elements.
                    unsafe {
                        destination.add(offset).write(next);
                    }
                }
                ControlFlow::Break(residual) => {
                    let ptr = guard.finish_with_suffix(source, offset);

                    // SAFETY: `try_map` calls `try_map_transition` only from the borrowed arm,
                    // `len` came from `source`, and `finish_with_suffix` populated `offset..len`.
                    unsafe {
                        self.commit_owned(ptr, len);
                    }
                    return FromResidual::from_residual(residual);
                }
            }
        }

        let ptr = guard.into_ptr();

        // SAFETY: `try_map` calls `try_map_transition` only from the borrowed arm, `len` came from
        // `source`, and the loop populated every slot `0..len` in the `self.alloc` buffer.
        unsafe {
            self.commit_owned(ptr, len);
        }
        Try::from_output(())
    }

    #[cold]
    #[inline(never)]
    fn try_scan_transition<F, U>(
        &mut self,
        source: &'heap [T],
        index: usize,
        mapped: T,
        mut closure: impl FnMut(&[T], T) -> F,
    ) -> U
    where
        T: Copy,
        F: Try<Output = T>,
        U: Try<Output = (), Residual = F::Residual>,
    {
        let len = source.len();
        let guard = OwnedBufferGuard::<T, A>::with_prefix(source, index, mapped, &self.alloc);
        let destination = guard.as_ptr();

        let tail_start = index + 1;
        for (step, &current) in source[tail_start..].iter().enumerate() {
            let offset = tail_start + step;

            // SAFETY: `destination[..offset]` is fully initialized from `[0..index)`, `index`,
            // and prior iterations `[index + 1..offset)`. The shared borrow does not outlive the
            // closure call below.
            let previous = unsafe { slice::from_raw_parts(destination.as_ptr(), offset) };
            match closure(previous, current).branch() {
                ControlFlow::Continue(next) => {
                    // SAFETY: `offset < len`, `previous` is no longer live, and `destination`
                    // holds `len` exclusively owned elements.
                    unsafe {
                        destination.add(offset).write(next);
                    }
                }
                ControlFlow::Break(residual) => {
                    let ptr = guard.finish_with_suffix(source, offset);

                    // SAFETY: `try_scan` calls `try_scan_transition` only from the borrowed arm,
                    // `len` came from `source`, and `finish_with_suffix` populated `offset..len`.
                    unsafe {
                        self.commit_owned(ptr, len);
                    }
                    return FromResidual::from_residual(residual);
                }
            }
        }

        let ptr = guard.into_ptr();
        // SAFETY: `try_scan` calls `try_scan_transition` only from the borrowed arm, `len` came
        // from `source`, and the loop populated every slot `0..len` in the `self.alloc` buffer.
        unsafe {
            self.commit_owned(ptr, len);
        }
        Try::from_output(())
    }

    #[cold]
    #[inline(never)]
    fn finish_owned<IA>(this: Self, interner: &InternSet<'heap, [T], IA>) -> Interned<'heap, [T]>
    where
        T: Copy + Eq + Hash,
        IA: PhaseAllocator<'heap>,
    {
        let result = interner.intern_slice(this.as_slice());
        drop(this);
        result
    }

    #[cold]
    #[inline(never)]
    fn finish_with_owned(
        mut this: Self,
        intern: impl FnOnce(&mut [T]) -> Interned<'heap, [T]>,
    ) -> Interned<'heap, [T]> {
        // SAFETY: `finish_with` calls this helper only after observing `self.is_owned()`.
        let slice = unsafe { this.owned_slice_mut() };
        intern(slice)
    }

    #[cold]
    #[inline(never)]
    fn drop_owned(&mut self) {
        const { assert!(!core::mem::needs_drop::<T>()) };
        debug_assert!(self.is_owned());

        let len = self.raw_len();
        if size_of::<T>() != 0 && len != 0 {
            let layout = Layout::array::<T>(len).expect("valid allocated layout");

            // SAFETY: `OWNED_BIT` guarantees `self.alloc.allocate` produced `self.ptr` with
            // `layout`. Only `T: Copy` operations can enter the owned state, requiring no element
            // destructors.
            unsafe {
                self.alloc.deallocate(self.ptr.cast::<u8>(), layout);
            }
        }
    }

    /// Creates a [`Beef`] borrowing `slice` that allocates any owned buffer from `alloc`.
    ///
    /// Pass a [`Scratch`] reference or an open [`Scoped`] arena to keep owned transitions inside
    /// an existing arena instead of [`BeefAllocator`].
    ///
    /// # Panics
    ///
    /// Panics if `T` is zero-sized and `slice.len()` exceeds `isize::MAX as usize`.
    ///
    /// # Example
    ///
    /// ```
    /// use hashql_core::{
    ///     heap::{Heap, ScopeAllocator as _, Scratch},
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let mut scratch = Scratch::new();
    /// let interner = InternSet::new(&heap);
    /// let original = interner.intern_slice(&[1, 2, 3]);
    ///
    /// let doubled = scratch.as_mut_scope().scoped(|scope| {
    ///     let mut beef = Beef::new_in(original, &scope);
    ///     beef.map(|value| value * 2);
    ///     beef.finish(&interner)
    /// });
    ///
    /// assert_eq!(doubled.as_ref(), &[2, 4, 6]);
    /// ```
    ///
    /// [`Scratch`]: crate::heap::Scratch
    /// [`Scoped`]: crate::heap::Scoped
    #[inline]
    #[must_use]
    pub const fn new_in(slice: Interned<'heap, [T]>, alloc: A) -> Self {
        let len = slice.0.len();
        if size_of::<T>() == 0 {
            assert!(len <= LEN_MASK, "slice length exceeds isize::MAX");
        } else {
            debug_assert!(len <= LEN_MASK, "slice length exceeds isize::MAX");

            // SAFETY: Every valid Rust slice `&[T]` with `size_of::<T>() > 0` has byte length at
            // most `isize::MAX`, ensuring `len <= LEN_MASK`.
            unsafe {
                core::hint::assert_unchecked(len <= LEN_MASK);
            }
        }

        // SAFETY: `slice.0` is a valid Rust slice reference and therefore has a non-null pointer.
        let ptr = unsafe { NonNull::new_unchecked(slice.0.as_ptr().cast_mut()) };
        Self {
            ptr,
            tagged_len: len,
            alloc,
            _marker: PhantomData,
        }
    }

    /// Maps each element in place using `closure`.
    ///
    /// Allocates an owned buffer only when `closure` returns a value unequal to the original
    /// element. If `closure` panics during the transition from borrowed to owned, `self` releases
    /// the temporary buffer and remains in its original borrowed state.
    ///
    /// # Example
    ///
    /// ```
    /// use core::ptr;
    ///
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let original = interner.intern_slice(&[1, 2, 3]);
    ///
    /// let mut beef = Beef::new(original);
    /// beef.map(|value| value * 2);
    /// assert_eq!(beef.as_slice(), &[2, 4, 6]);
    ///
    /// let mut unchanged = Beef::new(original);
    /// unchanged.map(|value| value);
    /// assert!(ptr::eq(
    ///     unchanged.finish(&interner).as_ref(),
    ///     original.as_ref()
    /// ));
    /// ```
    #[inline]
    pub fn map(&mut self, mut closure: impl FnMut(T) -> T)
    where
        T: Copy + Eq,
    {
        if self.is_owned() {
            // SAFETY: Branch checked `self.is_owned()`.
            let slice = unsafe { self.owned_slice_mut() };
            for element in slice {
                *element = closure(*element);
            }

            return;
        }

        // SAFETY: Early return above ruled out `self.is_owned()`.
        let source = unsafe { self.interned_slice() };
        for (index, &value) in source.iter().enumerate() {
            let mapped = closure(value);

            if value != mapped {
                self.map_transition(source, index, mapped, closure);
                return;
            }
        }
    }

    /// Maps each element using a fallible `closure`, short-circuiting on failure.
    ///
    /// Allocates an owned buffer only when an element changes. On early exit, elements transformed
    /// before the failure remain updated and elements from the failing position onward keep their
    /// previous values.
    ///
    /// # Example: short-circuiting with `Result`
    ///
    /// ```
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let interned = interner.intern_slice(&[1, 2, 3, 4]);
    /// let mut beef = Beef::new(interned);
    ///
    /// let result: Result<(), &str> = beef.try_map(|value| {
    ///     if value > 3 {
    ///         Err("value too large")
    ///     } else {
    ///         Ok(value * 2)
    ///     }
    /// });
    ///
    /// assert_eq!(result, Err("value too large"));
    /// assert_eq!(beef.as_slice(), &[2, 4, 6, 4]);
    /// ```
    ///
    /// # Example: short-circuiting with `Option`
    ///
    /// ```
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let mut beef = Beef::new(interner.intern_slice(&[2, 4, 6]));
    ///
    /// let result: Option<()> = beef.try_map(|value| (value % 2 == 0).then_some(value / 2));
    ///
    /// assert_eq!(result, Some(()));
    /// assert_eq!(beef.as_slice(), &[1, 2, 3]);
    /// ```
    #[inline]
    pub fn try_map<F, U>(&mut self, mut closure: impl FnMut(T) -> F) -> U
    where
        T: Copy + Eq,
        F: Try<Output = T>,
        U: Try<Output = (), Residual = F::Residual>,
    {
        if self.is_owned() {
            // SAFETY: Branch checked `self.is_owned()`.
            let slice = unsafe { self.owned_slice_mut() };
            for element in slice {
                *element = closure(*element)?;
            }

            return Try::from_output(());
        }

        // SAFETY: Early return above ruled out `self.is_owned()`.
        let source = unsafe { self.interned_slice() };
        for (index, &value) in source.iter().enumerate() {
            let mapped = closure(value)?;

            if value != mapped {
                return self.try_map_transition(source, index, mapped, closure);
            }
        }

        Try::from_output(())
    }

    /// Transforms each element with access to the slice of already-transformed preceding elements.
    ///
    /// `closure` receives the transformed prefix `&[T]` covering indices `0..index` and the
    /// current element at `index`. On early exit, elements before the failing position stay
    /// updated and elements from the failing position onward keep their previous values.
    ///
    /// # Example: accumulating over transformed elements
    ///
    /// ```
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let mut beef = Beef::new(interner.intern_slice(&[1, 2, 3, 4]));
    ///
    /// let result: Result<(), ()> = beef.try_scan(|prefix, current| {
    ///     let sum: i32 = prefix.iter().sum();
    ///     Ok(sum + current)
    /// });
    ///
    /// assert_eq!(result, Ok(()));
    /// assert_eq!(beef.as_slice(), &[1, 3, 7, 15]);
    /// ```
    ///
    /// # Example: rejecting a prefix slice that escapes the closure
    ///
    /// This example fails to compile because the prefix borrow lives only for each call of
    /// `closure`.
    ///
    /// ```compile_fail
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let mut beef = Beef::new(interner.intern_slice(&[1, 2, 3]));
    ///
    /// let mut escaped: &[i32] = &[];
    /// let _: Result<(), ()> = beef.try_scan(|prefix, value| {
    ///     escaped = prefix;
    ///     Ok(value)
    /// });
    /// ```
    #[inline]
    pub fn try_scan<F, U>(&mut self, mut closure: impl FnMut(&[T], T) -> F) -> U
    where
        T: Copy + Eq,
        F: Try<Output = T>,
        U: Try<Output = (), Residual = F::Residual>,
    {
        if self.is_owned() {
            // SAFETY: Branch checked `self.is_owned()`.
            let slice = unsafe { self.owned_slice_mut() };
            for index in 0..slice.len() {
                let next = closure(&slice[..index], slice[index])?;
                slice[index] = next;
            }

            return Try::from_output(());
        }

        // SAFETY: Early return above ruled out `self.is_owned()`.
        let source = unsafe { self.interned_slice() };
        for (index, &value) in source.iter().enumerate() {
            let mapped = closure(&source[..index], value)?;
            if value != mapped {
                return self.try_scan_transition(source, index, mapped, closure);
            }
        }

        Try::from_output(())
    }

    /// Returns the number of elements in the slice.
    #[inline]
    #[must_use]
    pub const fn len(&self) -> usize {
        self.raw_len()
    }

    /// Returns `true` if the slice contains no elements.
    #[inline]
    #[must_use]
    pub const fn is_empty(&self) -> bool {
        self.raw_len() == 0
    }

    /// Returns the current slice contents without copying.
    #[inline]
    #[must_use]
    pub const fn as_slice(&self) -> &[T] {
        // SAFETY: In both borrowed and owned states, `self.ptr` points to `self.raw_len()`
        // initialized elements valid for the lifetime of `&self`.
        unsafe { slice::from_raw_parts(self.ptr.as_ptr(), self.raw_len()) }
    }

    /// Consumes `self` and returns an interned slice from `interner`.
    ///
    /// Returns the original [`Interned`] handle when no element changed, or interns the owned
    /// buffer into `interner` otherwise. See [`InternSet::intern_slice`] for element constraints
    /// enforced when interning.
    ///
    /// # Example
    ///
    /// ```
    /// use core::ptr;
    ///
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let original = interner.intern_slice(&[1, 2, 3]);
    ///
    /// let mut beef = Beef::new(original);
    /// beef.map(|value| value * 2);
    /// assert_eq!(beef.finish(&interner).as_ref(), &[2, 4, 6]);
    ///
    /// let unchanged = Beef::new(original);
    /// assert!(ptr::eq(
    ///     unchanged.finish(&interner).as_ref(),
    ///     original.as_ref()
    /// ));
    /// ```
    #[inline]
    #[must_use]
    pub fn finish<IA>(self, interner: &InternSet<'heap, [T], IA>) -> Interned<'heap, [T]>
    where
        T: Copy + Eq + Hash,
        IA: PhaseAllocator<'heap>,
    {
        if !self.is_owned() {
            // SAFETY: Branch checked `!self.is_owned()`.
            return Interned::new_unchecked(unsafe { self.interned_slice() });
        }

        Self::finish_owned(self, interner)
    }

    /// Consumes `self` and returns an interned slice using `intern` when modified.
    ///
    /// Returns the original [`Interned`] handle without calling `intern` when no element changed.
    /// Otherwise passes mutable access to the owned buffer so `intern` can normalize or reorder
    /// elements in place before interning. Any element constraints belong to `intern`.
    ///
    /// # Example
    ///
    /// ```
    /// use hashql_core::{
    ///     heap::Heap,
    ///     intern::{Beef, InternSet},
    /// };
    ///
    /// let heap = Heap::new();
    /// let interner = InternSet::new(&heap);
    /// let original = interner.intern_slice(&[3, 1, 2]);
    ///
    /// let mut beef = Beef::new(original);
    /// beef.map(|value| value * 2);
    /// let result = beef.finish_with(|slice| {
    ///     slice.sort_unstable();
    ///     interner.intern_slice(slice)
    /// });
    ///
    /// assert_eq!(result.as_ref(), &[2, 4, 6]);
    /// ```
    #[inline]
    #[must_use]
    pub fn finish_with(
        self,
        intern: impl FnOnce(&mut [T]) -> Interned<'heap, [T]>,
    ) -> Interned<'heap, [T]> {
        if !self.is_owned() {
            // SAFETY: Branch checked `!self.is_owned()`.
            return Interned::new_unchecked(unsafe { self.interned_slice() });
        }

        Self::finish_with_owned(self, intern)
    }
}

// SAFETY: A `Beef` either borrows `&'heap [T]` (requiring `T: Sync` to cross threads) or owns a
// `T` buffer allocated from `A` (requiring `T: Send` and `A: Send`).
unsafe impl<T, A> Send for Beef<'_, T, A>
where
    T: Send + Sync,
    A: Allocator + Send,
{
}

// SAFETY: Shared access through `&Beef` reads `&[T]` and shares `&A`, which is sound across
// threads when `T: Sync` and `A: Sync`
unsafe impl<T, A> Sync for Beef<'_, T, A>
where
    T: Sync,
    A: Allocator + Sync,
{
}

impl<T, A> Clone for Beef<'_, T, A>
where
    T: Copy,
    A: Allocator + Clone,
{
    #[inline]
    fn clone(&self) -> Self {
        let alloc = self.alloc.clone();
        if !self.is_owned() {
            return Self {
                ptr: self.ptr,
                tagged_len: self.tagged_len,
                alloc,
                _marker: PhantomData,
            };
        }

        let len = self.raw_len();
        let guard = OwnedBufferGuard::<T, A>::alloc_uninit(len, &alloc);

        if len > 0 {
            // SAFETY: `self.ptr` holds `len` initialized `Copy` elements, and `guard.as_ptr()` is
            // a fresh disjoint buffer of `len` elements.
            unsafe {
                ptr::copy_nonoverlapping(self.ptr.as_ptr(), guard.as_ptr().as_ptr(), len);
            }
        }

        let ptr = guard.into_ptr();
        Self {
            ptr,
            tagged_len: len | OWNED_BIT,
            alloc,
            _marker: PhantomData,
        }
    }
}

impl<T, A: Allocator> Drop for Beef<'_, T, A> {
    #[inline]
    fn drop(&mut self) {
        if self.is_owned() {
            self.drop_owned();
        }
    }
}

impl<T, A: Allocator> Debug for Beef<'_, T, A>
where
    T: Debug,
{
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_tuple("Beef").field(&self.as_slice()).finish()
    }
}
