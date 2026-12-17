use alloc::{string::String, vec, vec::Vec};
use core::{
    panic::AssertUnwindSafe,
    sync::atomic::{AtomicUsize, Ordering},
};

use super::IdArrayVec;

hashql_macros::define_id! {
    #[id(crate = crate, const)]
    struct Slot(u8 is 0..=3)
}

hashql_macros::define_id! {
    #[id(crate = crate)]
    struct WideSlot(u8 is 0..=31)
}

hashql_macros::define_id! {
    #[id(crate = crate)]
    struct NarrowSlot(u8 is 0..=1)
}

struct DropCounter<'count> {
    value: u32,
    drops: &'count AtomicUsize,
}

impl<'count> DropCounter<'count> {
    const fn new(value: u32, drops: &'count AtomicUsize) -> Self {
        Self { value, drops }
    }
}

impl Drop for DropCounter<'_> {
    fn drop(&mut self) {
        self.drops.fetch_add(1, Ordering::Relaxed);
    }
}

#[test]
fn push_index_and_overflow() {
    let mut vec = IdArrayVec::<Slot, u32, 4>::new();
    assert!(vec.is_empty());
    assert!(!vec.is_full());
    assert_eq!(vec.capacity(), 4);
    assert_eq!(vec.remaining_capacity(), 4);

    let id0 = vec.try_push(10).expect("slot 0");
    let id1 = vec.try_push(20).expect("slot 1");
    let id2 = vec.try_push(30).expect("slot 2");
    let id3 = vec.try_push(40).expect("slot 3");

    assert!(vec.is_full());
    assert_eq!(vec.remaining_capacity(), 0);
    assert_eq!(vec.try_push(50), Err(50));

    assert_eq!(vec[id0], 10);
    assert_eq!(vec[id1], 20);
    assert_eq!(vec[id2], 30);
    assert_eq!(vec[id3], 40);

    vec[id2] = 35;
    assert_eq!(vec.as_slice().as_raw(), &[10, 20, 35, 40]);
}

#[test]
fn pop_and_pop_front_order() {
    let drops = AtomicUsize::new(0);
    let mut vec = IdArrayVec::<Slot, DropCounter<'_>, 4>::new();

    vec.push(DropCounter::new(1, &drops));
    vec.push(DropCounter::new(2, &drops));
    vec.push(DropCounter::new(3, &drops));
    vec.push(DropCounter::new(4, &drops));

    let first = vec.pop_front().expect("first");
    assert_eq!(first.value, 1);
    drop(first);
    assert_eq!(drops.load(Ordering::Relaxed), 1);

    let last = vec.pop().expect("last");
    assert_eq!(last.value, 4);
    drop(last);
    assert_eq!(drops.load(Ordering::Relaxed), 2);

    let second = vec.pop_front().expect("second");
    assert_eq!(second.value, 2);
    drop(second);
    assert_eq!(drops.load(Ordering::Relaxed), 3);

    let third = vec.pop_front().expect("third");
    assert_eq!(third.value, 3);
    drop(third);
    assert_eq!(drops.load(Ordering::Relaxed), 4);

    assert!(vec.pop_front().is_none());
    assert!(vec.pop().is_none());
    drop(vec);
    assert_eq!(drops.load(Ordering::Relaxed), 4);
}

#[test]
fn zero_and_single_capacity() {
    let mut empty = IdArrayVec::<Slot, String, 0>::new();
    assert!(empty.is_empty());
    assert!(empty.is_full());
    assert_eq!(empty.try_push(String::from("x")), Err(String::from("x")));
    assert!(empty.pop().is_none());
    assert!(empty.pop_front().is_none());
    assert_eq!(empty.into_iter().next(), None);

    let mut single = IdArrayVec::<Slot, String, 1>::new();
    single.push(String::from("only"));
    assert_eq!(single.pop_front().as_deref(), Some("only"));
    assert!(single.is_empty());
}

#[test]
fn into_iter_partial_drop_and_double_ended() {
    let drops = AtomicUsize::new(0);
    let mut vec = IdArrayVec::<Slot, DropCounter<'_>, 4>::new();
    vec.push(DropCounter::new(10, &drops));
    vec.push(DropCounter::new(20, &drops));
    vec.push(DropCounter::new(30, &drops));
    vec.push(DropCounter::new(40, &drops));

    let mut iter = vec.into_iter();
    assert_eq!(iter.len(), 4);

    let front = iter.next().expect("front");
    assert_eq!(front.value, 10);
    drop(front);
    assert_eq!(drops.load(Ordering::Relaxed), 1);

    let back = iter.next_back().expect("back");
    assert_eq!(back.value, 40);
    drop(back);
    assert_eq!(drops.load(Ordering::Relaxed), 2);
    assert_eq!(iter.len(), 2);

    drop(iter);
    assert_eq!(drops.load(Ordering::Relaxed), 4);
}

#[test]
fn into_iter_clone_drops_independently() {
    let mut vec = IdArrayVec::<Slot, String, 4>::new();
    vec.push(String::from("a"));
    vec.push(String::from("b"));
    vec.push(String::from("c"));

    let mut iter = vec.into_iter();
    assert_eq!(iter.next().as_deref(), Some("a"));
    let cloned = iter.clone();
    assert_eq!(iter.collect::<Vec<_>>(), vec!["b", "c"]);
    assert_eq!(cloned.collect::<Vec<_>>(), vec!["b", "c"]);
}

#[test]
fn into_iter_enumerated_and_truncate() {
    let mut vec = IdArrayVec::<Slot, &str, 4>::new();
    vec.push("a");
    vec.push("b");
    vec.push("c");
    vec.truncate(Slot::new(2));

    let pairs: Vec<_> = vec.into_iter_enumerated().collect();
    assert_eq!(pairs, vec![(Slot::new(0), "a"), (Slot::new(1), "b")]);
}

#[test]
fn clone_and_clone_from_unwind_safety() {
    static DROPS: AtomicUsize = AtomicUsize::new(0);

    struct PanicsOnThird(u8);

    impl Clone for PanicsOnThird {
        fn clone(&self) -> Self {
            assert_ne!(self.0, 3, "third clone panics");
            Self(self.0)
        }
    }

    impl Drop for PanicsOnThird {
        fn drop(&mut self) {
            DROPS.fetch_add(1, Ordering::Relaxed);
        }
    }

    DROPS.store(0, Ordering::Relaxed);
    let mut source = IdArrayVec::<Slot, PanicsOnThird, 4>::new();
    source.push(PanicsOnThird(1));
    source.push(PanicsOnThird(2));
    source.push(PanicsOnThird(3));

    let outcome = std::panic::catch_unwind(|| source.clone());
    assert!(outcome.is_err());
    assert_eq!(DROPS.load(Ordering::Relaxed), 2);

    let mut target = IdArrayVec::<Slot, PanicsOnThird, 4>::new();
    target.push(PanicsOnThird(10));
    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| {
        target.clone_from(&source);
    }));
    assert!(outcome.is_err());
    // Original `target` element was cleared before cloning, and the 2 cloned prefix elements
    // remain owned by `target` until it drops.
    assert_eq!(DROPS.load(Ordering::Relaxed), 3);
    assert_eq!(target.len(), 2);

    drop(target);
    assert_eq!(DROPS.load(Ordering::Relaxed), 5);

    drop(source);
    assert_eq!(DROPS.load(Ordering::Relaxed), 8);
}

#[test]
fn drop_unwind_safety_in_clear_truncate_and_into_iter() {
    static DROPS: AtomicUsize = AtomicUsize::new(0);

    struct PanicsOnSecond(u8);

    impl Drop for PanicsOnSecond {
        fn drop(&mut self) {
            DROPS.fetch_add(1, Ordering::Relaxed);
            assert_ne!(self.0, 2, "second drop panics");
        }
    }

    DROPS.store(0, Ordering::Relaxed);
    let outcome = std::panic::catch_unwind(|| {
        let mut vec = IdArrayVec::<Slot, PanicsOnSecond, 4>::new();
        vec.push(PanicsOnSecond(1));
        vec.push(PanicsOnSecond(2));
        vec.push(PanicsOnSecond(3));
        vec.clear();
    });
    assert!(outcome.is_err());
    assert_eq!(DROPS.load(Ordering::Relaxed), 3);

    DROPS.store(0, Ordering::Relaxed);
    let outcome = std::panic::catch_unwind(|| {
        let mut vec = IdArrayVec::<Slot, PanicsOnSecond, 4>::new();
        vec.push(PanicsOnSecond(1));
        vec.push(PanicsOnSecond(2));
        vec.push(PanicsOnSecond(3));
        vec.truncate(Slot::new(1));
    });
    assert!(outcome.is_err());
    // Tail elements 2 and 3 drop during truncate unwind, then prefix element 1 drops with `vec`.
    assert_eq!(DROPS.load(Ordering::Relaxed), 3);

    DROPS.store(0, Ordering::Relaxed);
    let outcome = std::panic::catch_unwind(|| {
        let mut vec = IdArrayVec::<Slot, PanicsOnSecond, 4>::new();
        vec.push(PanicsOnSecond(1));
        vec.push(PanicsOnSecond(2));
        vec.push(PanicsOnSecond(3));
        let mut iter = vec.into_iter();
        let first = iter.next().expect("first");
        drop(first);
        drop(iter);
    });
    assert!(outcome.is_err());
    assert_eq!(DROPS.load(Ordering::Relaxed), 3);
}

#[test]
fn zst_and_over_aligned_elements() {
    static ZST_DROPS: AtomicUsize = AtomicUsize::new(0);

    #[repr(align(64))]
    struct AlignedZst;

    impl Drop for AlignedZst {
        fn drop(&mut self) {
            ZST_DROPS.fetch_add(1, Ordering::Relaxed);
        }
    }

    #[repr(align(64))]
    #[derive(Debug, PartialEq, Eq)]
    struct Aligned(u32);

    ZST_DROPS.store(0, Ordering::Relaxed);
    let mut zsts = IdArrayVec::<Slot, AlignedZst, 4>::new();
    zsts.push(AlignedZst);
    zsts.push(AlignedZst);
    zsts.push(AlignedZst);
    assert!(zsts.pop_front().is_some());
    assert_eq!(ZST_DROPS.load(Ordering::Relaxed), 1);
    drop(zsts);
    assert_eq!(ZST_DROPS.load(Ordering::Relaxed), 3);

    let mut aligned = IdArrayVec::<Slot, Aligned, 4>::new();
    aligned.push(Aligned(7));
    aligned.push(Aligned(11));
    assert_eq!(aligned.pop_front(), Some(Aligned(7)));
    assert_eq!(aligned.pop(), Some(Aligned(11)));
}

#[test]
fn narrow_id_panic_leaves_vec_consistent() {
    let drops = AtomicUsize::new(0);
    let mut vec = IdArrayVec::<NarrowSlot, DropCounter<'_>, 4>::new();
    vec.push(DropCounter::new(1, &drops));
    vec.push(DropCounter::new(2, &drops));

    let outcome = std::panic::catch_unwind(AssertUnwindSafe(|| {
        let _: Result<_, _> = vec.try_push(DropCounter::new(3, &drops));
    }));
    assert!(outcome.is_err());
    assert_eq!(vec.len(), 2);
    assert_eq!(drops.load(Ordering::Relaxed), 1);

    drop(vec);
    assert_eq!(drops.load(Ordering::Relaxed), 3);
}

#[test]
fn pop_front_large_capacity_prefix_shift() {
    let drops = AtomicUsize::new(0);
    // 32 * size_of::<DropCounter>() exceeds the 128-byte full-array shift threshold.
    let mut vec = IdArrayVec::<WideSlot, DropCounter<'_>, 32>::new();
    vec.push(DropCounter::new(10, &drops));
    vec.push(DropCounter::new(20, &drops));
    vec.push(DropCounter::new(30, &drops));

    let first = vec.pop_front().expect("first");
    assert_eq!(first.value, 10);
    drop(first);
    assert_eq!(drops.load(Ordering::Relaxed), 1);

    let second = vec.pop_front().expect("second");
    assert_eq!(second.value, 20);
    drop(second);
    assert_eq!(drops.load(Ordering::Relaxed), 2);
    assert_eq!(vec.len(), 1);
    assert_eq!(vec[WideSlot::new(0)].value, 30);

    drop(vec);
    assert_eq!(drops.load(Ordering::Relaxed), 3);
}

#[test]
fn const_operations() {
    const RESULT: (Option<u32>, Option<u32>, usize) = {
        let mut vec = IdArrayVec::<Slot, u32, 4>::new();
        vec.push(10);
        vec.push(20);
        vec.push(30);
        let first = vec.pop_front();
        let last = vec.pop();
        let remaining = vec.len();
        vec.clear();
        (first, last, remaining)
    };
    assert_eq!(RESULT, (Some(10), Some(30), 1));
}
