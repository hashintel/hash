mod hash_map;
pub mod pool;
mod work_queue;

use alloc::alloc::Global;
use core::alloc::Allocator;

use hashbrown::{HashMap, HashSet};

pub use self::{hash_map::HashMapExt, work_queue::WorkQueue};

pub type FastHasher = foldhash::fast::RandomState;

pub type FastHashMap<K, V, A = Global> = HashMap<K, V, FastHasher, A>;
pub type FastHashMapEntry<'map, K, V, A = Global> =
    hashbrown::hash_map::Entry<'map, K, V, FastHasher, A>;
pub type FastHashMapIntoIter<K, V, A = Global> = hashbrown::hash_map::IntoIter<K, V, A>;
pub type FastHashMapIter<'map, K, V> = hashbrown::hash_map::Iter<'map, K, V>;
pub type FastHashSet<T, A = Global> = HashSet<T, FastHasher, A>;
pub type FastHashSetEntry<'map, T, A = Global> = hashbrown::hash_set::Entry<'map, T, FastHasher, A>;

#[inline]
#[must_use]
pub fn fast_hash_map_in<K, V, A: Allocator>(allocator: A) -> FastHashMap<K, V, A> {
    FastHashMap::with_hasher_in(foldhash::fast::RandomState::default(), allocator)
}

#[inline]
#[must_use]
pub fn fast_hash_map<K, V>() -> FastHashMap<K, V> {
    fast_hash_map_in(Global)
}

#[inline]
#[must_use]
pub fn fast_hash_map_with_capacity_in<K, V, A: Allocator>(
    capacity: usize,
    allocator: A,
) -> FastHashMap<K, V, A> {
    FastHashMap::with_capacity_and_hasher_in(
        capacity,
        foldhash::fast::RandomState::default(),
        allocator,
    )
}

#[inline]
#[must_use]
pub fn fast_hash_map_with_capacity<K, V>(capacity: usize) -> FastHashMap<K, V> {
    fast_hash_map_with_capacity_in(capacity, Global)
}

#[inline]
#[must_use]
pub fn fast_hash_set_with_capacity_in<T, A: Allocator>(
    capacity: usize,
    allocator: A,
) -> FastHashSet<T, A> {
    FastHashSet::with_capacity_and_hasher_in(
        capacity,
        foldhash::fast::RandomState::default(),
        allocator,
    )
}

#[inline]
#[must_use]
pub fn fast_hash_set_in<T, A: Allocator>(allocator: A) -> FastHashSet<T, A> {
    FastHashSet::with_hasher_in(foldhash::fast::RandomState::default(), allocator)
}

#[inline]
#[must_use]
pub fn fast_hash_set_with_capacity<T>(capacity: usize) -> FastHashSet<T> {
    fast_hash_set_with_capacity_in(capacity, Global)
}

#[inline]
#[must_use]
pub fn fast_hash_set<T>() -> FastHashSet<T> {
    fast_hash_set_in(Global)
}

pub type TinyVec<T, A = Global> = smallvec::SmallVec<T, 4, A>;
pub type SmallVec<T, A = Global> = smallvec::SmallVec<T, 16, A>;
pub type InlineVec<T, const N: usize, A = Global> = smallvec::SmallVec<T, N, A>;

pub fn small_vec_from_elem<T: Clone, const N: usize>(length: usize, value: T) -> InlineVec<T, N> {
    smallvec::from_elem(value, length)
}
