mod array;
pub mod array_vec;
pub mod bit_vec;
mod chunk_vec;
mod index;
mod matrix;
pub mod ranged;
mod slice;
pub mod snapshot_vec;
#[cfg(test)]
mod tests;
mod union_find;
mod vec;

use core::{
    cell::Cell,
    fmt::{self, Debug, Display},
    hash::Hash,
    marker::PhantomData,
    sync::atomic::Atomic,
};

use ::core::sync::atomic;
pub use hashql_macros::{Id, define_id as newtype};

pub use self::{
    array::IdArray, array_vec::IdArrayVec, chunk_vec::IdLocalChunkVec, index::IntoSliceIndex,
    matrix::IdMatrix, slice::IdSlice, snapshot_vec::IdSnapshotVec, union_find::IdUnionFind,
    vec::IdVec,
};

/// Panics unless every index in `0..length` is in `I`'s range, and zero as well.
///
/// Once it returns, [`Id::from_usize_unchecked`] is sound for each of those indices.
#[inline]
const fn check_indices<I>(length: usize)
where
    I: [const] Id,
{
    // The numbers in `I`'s range are an interval. The first and the last index therefore decide for
    // every index between them.
    let _: I = I::from_usize(0);
    let _: I = I::from_usize(length.saturating_sub(1));
}

/// Represents errors that can occur when converting values to an [`Id`].
///
/// This error is returned by the `TryFrom` implementations for `Id` types when
/// a value is outside the valid range for the identifier.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum IdError {
    /// The provided value is outside the valid range for the identifier.
    ///
    /// Contains the value that was provided, along with the minimum and maximum
    /// allowed values.
    OutOfRange { value: u64, min: u64, max: u64 },
}

impl Display for IdError {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OutOfRange { value, min, max } => {
                write!(fmt, "Value {value} is out of range [{min}..={max}]!")
            }
        }
    }
}

/// Common interface for domain-specific identifiers.
///
/// Provides type safety for IDs of different domains (nodes, users, etc.)
/// while maintaining a consistent conversion API.
///
/// [`newtype!`] implements this trait for a struct and [`#[derive(Id)]`](derive@Id) for a unit enum.
/// The derive also implements [`PartialEq`], [`Eq`], [`PartialOrd`], [`Ord`] and [`Hash`] for the
/// enum, each over the position of the variant:
///
/// ```
/// # use hashql_core::id::Id;
/// #[derive(Debug, Copy, Clone, Id)]
/// enum Axis {
///     Horizontal,
///     Vertical,
/// }
///
/// assert!(Axis::Horizontal < Axis::Vertical);
/// ```
///
/// An enum that implements one of them itself does not compile, because such an impl could compare
/// something other than the variant:
///
/// ```compile_fail,E0119
/// # use hashql_core::id::Id;
/// #[derive(Debug, Copy, Clone, Id)]
/// enum Axis {
///     Horizontal,
///     Vertical,
/// }
///
/// impl PartialEq for Axis {
///     fn eq(&self, _: &Self) -> bool {
///         true
///     }
/// }
/// ```
///
/// `newtype!` refuses `u128` as the scalar of a struct. The conversions and the arithmetic of this
/// trait compute in [`u64`] and [`usize`], which cannot hold every `u128`:
///
/// ```compile_fail
/// hashql_core::id::newtype!(struct Wide(u128));
/// ```
///
/// # Safety
///
/// An ID stands for one number, fixed when the ID is created. Every operation this trait and its
/// supertraits provide, other than formatting through [`Debug`] and [`Display`], must be pure: its
/// result depends only on that number and on the operation's other arguments, and it has no other
/// effect. Two IDs must be equal exactly when they stand for the same number. The numbers a type's
/// IDs stand for must be exactly those from [`Self::MIN`] to [`Self::MAX`], and a conversion from a
/// number must accept exactly those.
///
/// Unsafe code relies on this for any of these operations without checking it. It may repeat an
/// operation and expect the result it got before.
#[expect(
    unsafe_code,
    reason = "implementors guarantee that an id behaves as the number it stands for"
)]
pub const unsafe trait Id:
    Copy
    + [const] PartialEq
    + [const] Eq
    + [const] PartialOrd
    + [const] Ord
    + Hash
    + Debug
    + Display
    + Send
    + Sync
    + [const] TryFrom<u32, Error = IdError>
    + [const] TryFrom<u64, Error = IdError>
    + [const] TryFrom<usize, Error = IdError>
    + 'static
{
    /// The maximum value this ID type can represent.
    const MAX: Self;

    /// The minimum value this ID type can represent.
    const MIN: Self;

    /// Creates an ID from a [`u32`] value.
    ///
    /// # Panics
    ///
    /// Panics if the value is outside the valid range for this ID type.
    /// If you need to handle such cases without panicking, use `try_from` instead.
    #[inline]
    #[must_use]
    fn from_u32(index: u32) -> Self {
        match Self::try_from(index) {
            Ok(id) => id,
            Err(_) => panic!("Cannot create ID: value outside valid range"),
        }
    }

    /// Creates an ID from a [`u64`] value.
    ///
    /// # Panics
    ///
    /// Panics if the value is outside the valid range for this ID type.
    /// If you need to handle such cases without panicking, use `try_from` instead.
    #[inline]
    #[must_use]
    fn from_u64(index: u64) -> Self {
        match Self::try_from(index) {
            Ok(id) => id,
            Err(_) => panic!("Cannot create ID: value outside valid range"),
        }
    }

    /// Creates an ID from a [`usize`] value.
    ///
    /// # Panics
    ///
    /// Panics if the value is outside the valid range for this ID type.
    /// If you need to handle such cases without panicking, use `try_from` instead.
    #[inline]
    #[must_use]
    fn from_usize(index: usize) -> Self {
        match Self::try_from(index) {
            Ok(id) => id,
            Err(_) => panic!("Cannot create ID: value outside valid range"),
        }
    }

    /// Creates an ID from a [`usize`] value without checking that it is in range.
    ///
    /// # Safety
    ///
    /// `index` must be a number from [`Self::MIN`] to [`Self::MAX`].
    #[must_use]
    unsafe fn from_usize_unchecked(index: usize) -> Self;

    /// Converts this ID to a [`u32`] value.
    fn as_u32(self) -> u32;

    /// Converts this ID to a [`u64`] value.
    fn as_u64(self) -> u64;

    /// Converts this ID to a [`usize`] value.
    fn as_usize(self) -> usize;

    /// Adds the given amount to this ID.
    ///
    /// # Panics
    ///
    /// Panics if the resulting ID is outside the valid range.
    #[inline]
    #[must_use = "Use `increment_by` to modify the id in place"]
    fn plus(self, amount: usize) -> Self {
        Self::from_usize(self.as_usize() + amount)
    }

    /// Subtracts the given amount from this ID.
    ///
    /// # Panics
    ///
    /// Panics if the resulting ID is outside the valid range.
    #[inline]
    #[must_use = "Use `decrement_by` to modify the id in place"]
    fn minus(self, amount: usize) -> Self {
        Self::from_usize(self.as_usize() - amount)
    }

    /// Mutably adds the given amount to this ID.
    ///
    /// # Panics
    ///
    /// Panics if the resulting ID is outside the valid range.
    #[inline]
    fn increment_by(&mut self, amount: usize) {
        *self = self.plus(amount);
    }

    /// Mutably subtracts the given amount from this ID.
    ///
    /// # Panics
    ///
    /// Panics if the resulting ID is outside the valid range.
    #[inline]
    fn decrement_by(&mut self, amount: usize) {
        *self = self.minus(amount);
    }

    #[inline]
    fn next(self) -> Option<Self> {
        match self.as_u64().checked_add(1) {
            Some(next) => match Self::try_from(next) {
                Ok(next) => Some(next),
                Err(_) => None,
            },
            None => None,
        }
    }

    /// Returns the previous ID in sequence, if it exists.
    ///
    /// Returns `None` if this ID is already at the minimum value.
    fn prev(self) -> Option<Self>;
}

/// Marker trait for types that have an associated ID.
///
/// This trait allows types to expose their identifier in a uniform way.
///
/// # Examples
///
/// ```
/// # use hashql_core::id::{HasId, Id, newtype};
/// # newtype!(struct UserId(u32 is 0..=100));
/// struct User {
///     id: UserId,
///     name: String,
/// }
///
/// impl HasId for User {
///     type Id = UserId;
///
///     fn id(&self) -> Self::Id {
///         self.id
///     }
/// }
/// ```
pub const trait HasId {
    type Id: Id;

    /// Returns the ID of this entity.
    fn id(&self) -> Self::Id;
}

const impl<T> HasId for &T
where
    T: [const] HasId,
{
    type Id = T::Id;

    fn id(&self) -> Self::Id {
        (**self).id()
    }
}

const impl<I, T> HasId for (I, T)
where
    I: Id,
{
    type Id = I;

    fn id(&self) -> Self::Id {
        self.0
    }
}

/// Thread-safe ID generator that produces unique IDs.
///
/// Uses an atomic counter to generate sequential IDs, making it safe to use
/// across multiple threads without external synchronization. IDs are generated
/// starting from 0 and incrementing by 1 for each call to [`next`].
///
/// # Examples
///
/// ```
/// # use hashql_core::id::{IdProducer, newtype};
/// # newtype!(struct NodeId(u32 is 0..=1000));
/// let producer = IdProducer::<NodeId>::new();
/// let id1 = producer.next();
/// let id2 = producer.next();
/// assert_ne!(id1, id2);
/// ```
///
/// [`next`]: IdProducer::next
#[derive(Debug)]
pub struct IdProducer<I> {
    next: Atomic<u32>,
    _marker: PhantomData<fn() -> I>,
}

impl<I> IdProducer<I> {
    /// Creates a new `IdProducer` starting from ID 0.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            next: Atomic::<u32>::new(0),
            _marker: PhantomData,
        }
    }

    /// Generates and returns the next unique ID.
    ///
    /// This method is thread-safe and can be called concurrently from multiple
    /// threads. Each call returns a unique ID in sequential order.
    ///
    /// # Panics
    ///
    /// Panics if the counter overflows the valid range for the ID type.
    #[inline]
    pub fn next(&self) -> I
    where
        I: Id,
    {
        // Relaxed ordering is sufficient, as this is the only place where interact with the atomic
        // counter and ordering is of no concern.
        let value = self.next.fetch_add(1, atomic::Ordering::Relaxed);

        I::from_u32(value)
    }
}

impl<I> Default for IdProducer<I> {
    fn default() -> Self {
        Self::new()
    }
}

/// Single-threaded ID generator that starts at zero.
///
/// Like [`IdProducer`], it generates sequential IDs through a shared reference.
/// It uses a [`Cell`] instead of an atomic counter, so it is not [`Sync`].
///
/// # Examples
///
/// ```
/// # use hashql_core::id::{Id, IdLocalProducer, newtype};
/// # newtype!(struct NodeId(u32 is 0..=1000));
/// let producer = IdLocalProducer::<NodeId>::new();
/// assert_eq!(producer.next().as_u32(), 0);
/// assert_eq!(producer.next().as_u32(), 1);
/// ```
#[derive(Debug)]
pub struct IdLocalProducer<I> {
    next: Cell<u32>,
    _marker: PhantomData<fn() -> I>,
}

impl<I> IdLocalProducer<I> {
    /// Creates a new [`IdLocalProducer`] starting from ID 0.
    #[must_use]
    pub const fn new() -> Self {
        Self {
            next: Cell::new(0),
            _marker: PhantomData,
        }
    }

    /// Generates and returns the next sequential ID.
    ///
    /// # Panics
    ///
    /// Panics if the current counter value is outside the valid range for the ID type.
    #[inline]
    pub const fn next(&self) -> I
    where
        I: [const] Id,
    {
        let value = self.next.get();
        self.next.set(value.wrapping_add(1));

        I::from_u32(value)
    }
}

impl<I> Default for IdLocalProducer<I> {
    fn default() -> Self {
        Self::new()
    }
}

/// Non-thread-safe ID counter that generates sequential IDs.
///
/// Unlike [`IdProducer`], this counter is not thread-safe but provides a simpler
/// interface for single-threaded scenarios. IDs are generated starting from
/// [`Id::MIN`] and incrementing by 1 for each call to [`next`].
///
/// # Examples
///
/// ```
/// # use hashql_core::id::{IdCounter, newtype};
/// # newtype!(struct NodeId(u32 is 0..=1000));
/// let mut counter = IdCounter::<NodeId>::new();
/// let id1 = counter.next();
/// let id2 = counter.next();
/// assert_eq!(counter.size(), 2);
/// ```
///
/// [`next`]: IdCounter::next
#[derive(Debug)]
pub struct IdCounter<I> {
    next: I,
}

impl<I> IdCounter<I> {
    /// Creates a new `IdCounter` starting from [`Id::MIN`].
    #[must_use]
    pub const fn new() -> Self
    where
        I: Id,
    {
        Self { next: I::MIN }
    }

    /// Returns the number of IDs that have been generated so far.
    ///
    /// This is equal to the value of the next ID that will be generated.
    #[must_use]
    pub fn size(&self) -> usize
    where
        I: Id,
    {
        self.next.as_usize()
    }

    /// Returns the next ID that will be generated without incrementing the counter.
    ///
    /// This represents the upper bound (exclusive) of IDs that have been generated.
    #[must_use]
    pub const fn bound(&self) -> I
    where
        I: Id,
    {
        self.next
    }

    /// Generates and returns the next sequential ID.
    ///
    /// Increments the internal counter and returns the previous value.
    ///
    /// # Panics
    ///
    /// Panics if the counter overflows the valid range for the ID type.
    #[inline]
    #[expect(
        clippy::should_implement_trait,
        reason = "We return `I` instead of `Option<I>`, while similar we don't want to confuse \
                  users."
    )]
    pub fn next(&mut self) -> I
    where
        I: Id,
    {
        let value = self.next;
        self.next.increment_by(1);

        value
    }
}

impl<I> Default for IdCounter<I>
where
    I: Id,
{
    fn default() -> Self {
        Self::new()
    }
}

/// Creates a type alias for an [`IdProducer`] for the given ID type.
///
/// # Examples
///
/// ```
/// # use hashql_core::id::{newtype, newtype_producer};
/// # newtype!(struct NodeId(u32 is 0..=1000));
/// newtype_producer!(pub struct NodeIdProducer(NodeId));
/// ```
#[macro_export]
macro_rules! newtype_producer {
    ($vis:vis struct $name:ident($id:ty)) => {
        $vis type $name = $crate::id::IdProducer<$id>;
    };
}

/// Creates a type alias for an [`IdCounter`] for the given ID type.
///
/// # Examples
///
/// ```
/// # use hashql_core::id::{newtype, newtype_counter};
/// # newtype!(struct NodeId(u32 is 0..=1000));
/// newtype_counter!(pub struct NodeIdCounter(NodeId));
/// ```
#[macro_export]
macro_rules! newtype_counter {
    ($vis:vis struct $name:ident($id:ty)) => {
        $vis type $name = $crate::id::IdCounter<$id>;
    };
}

/// Creates type aliases for ID-indexed collections for the given ID type.
///
/// This macro generates a family of collection types that use the specified ID
/// type for indexing, including slices, vectors, union-find structures, sets,
/// and maps.
///
/// # Generated Types
///
/// For an ID type `Foo`, this generates:
/// - `{Name}Slice<T>` - ID-indexed slice
/// - `{Name}Vec<T, A>` - ID-indexed vector
/// - `{Name}UnionFind<A>` - Union-find data structure
/// - `{Name}Set<A>` - Hash set of IDs
/// - `{Name}SetEntry<'set, A>` - Entry in the hash set
/// - `{Name}Map<V, A>` - Hash map from IDs to values
/// - `{Name}MapEntry<'map, V, A>` - Entry in the hash map
///
/// # Examples
///
/// ```
/// # #![feature(macro_metavar_expr_concat)]
/// # extern crate alloc;
/// # use hashql_core::id::{newtype, newtype_collections};
/// # newtype!(struct NodeId(u32 is 0..=1000));
/// newtype_collections!(pub type Node* from NodeId);
/// // Creates: NodeSlice, NodeVec, NodeUnionFind, NodeSet, NodeMap, etc.
/// ```
#[macro_export]
macro_rules! newtype_collections {
    ($vis:vis type $name:ident* from $id:ty) => {
        $vis type ${concat($name, Slice)}<T> = $crate::id::IdSlice<$id, T>;
        $vis type ${concat($name, Vec)}<T, A = ::alloc::alloc::Global> = $crate::id::IdVec<$id, T, A>;
        $vis type ${concat($name, SnapshotVec)}<T, S = $crate::id::snapshot_vec::AppendOnly, A = ::alloc::alloc::Global> = $crate::id::IdSnapshotVec<$id, T, S, A>;
        $vis type ${concat($name, UnionFind)}<A = ::alloc::alloc::Global> = $crate::id::IdUnionFind<$id, A>;

        $vis type ${concat($name, Set)}<A = ::alloc::alloc::Global> = $crate::collections::FastHashSet<$id, A>;
        $vis type ${concat($name, SetEntry)}<'set, A = ::alloc::alloc::Global> = $crate::collections::FastHashSetEntry<'set, $id, A>;

        $vis type ${concat($name, Map)}<V, A = ::alloc::alloc::Global> = $crate::collections::FastHashMap<$id, V, A>;
        $vis type ${concat($name, MapEntry)}<'map, V, A = ::alloc::alloc::Global> = $crate::collections::FastHashMapEntry<'map, $id, V, A>;
    };
}

pub use newtype_collections;
pub use newtype_counter;
pub use newtype_producer;
