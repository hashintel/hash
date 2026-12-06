use alloc::alloc::Global;
use core::{
    alloc::{AllocError, Allocator, Layout},
    cell::Cell,
    panic::AssertUnwindSafe,
    ptr::{self, NonNull},
};
use std::panic::catch_unwind;

use super::Beef;
use crate::{
    heap::{Heap, ScopeAllocator as _, Scratch},
    intern::{InternSet, Interned},
};

struct TrackingAllocator {
    alloc_count: Cell<usize>,
    dealloc_count: Cell<usize>,
    last_layout: Cell<Option<Layout>>,
}

impl TrackingAllocator {
    const fn new() -> Self {
        Self {
            alloc_count: Cell::new(0),
            dealloc_count: Cell::new(0),
            last_layout: Cell::new(None),
        }
    }
}

// SAFETY: Delegates directly to `Global` while recording allocation counts and layouts.
unsafe impl Allocator for &TrackingAllocator {
    fn allocate(&self, layout: Layout) -> Result<NonNull<[u8]>, AllocError> {
        self.alloc_count.set(self.alloc_count.get() + 1);
        self.last_layout.set(Some(layout));
        Global.allocate(layout)
    }

    unsafe fn deallocate(&self, ptr: NonNull<u8>, layout: Layout) {
        self.dealloc_count.set(self.dealloc_count.get() + 1);
        // SAFETY: Caller passes a block allocated from `Global` with `layout`.
        unsafe {
            Global.deallocate(ptr, layout);
        }
    }
}

#[test]
fn layout_size_and_send_sync() {
    const fn assert_send<T: Send>() {}
    const fn assert_sync<T: Sync>() {}

    assert_send::<Beef<'_, u32>>();
    assert_sync::<Beef<'_, u32>>();

    assert_eq!(size_of::<Beef<'_, u32>>(), 2 * size_of::<usize>());
    assert_eq!(size_of::<Option<Beef<'_, u32>>>(), 2 * size_of::<usize>());
    assert_eq!(size_of::<Beef<'_, [u64; 6]>>(), 2 * size_of::<usize>());
    assert_eq!(size_of::<Beef<'_, u32, &Scratch>>(), 3 * size_of::<usize>());
}

#[test]
fn minimal_bounds() {
    struct NonCopy(u32);

    #[derive(Copy, Clone, Eq, PartialEq, Debug)]
    struct NoHash(i32);

    let data = [NonCopy(1), NonCopy(2)];
    let interned = Interned::new_unchecked(&data[..]);
    let beef = Beef::new(interned);
    assert_eq!(beef.len(), 2);
    assert!(!beef.is_empty());
    assert_eq!(beef.as_slice()[0].0, 1);
    let finished = beef.finish_with(|_| panic!("unchanged slice must not invoke callback"));
    assert!(ptr::eq(finished.as_ref(), interned.as_ref()));

    let slice = [NoHash(1), NoHash(2)];
    let interned = Interned::new_unchecked(&slice[..]);
    let mut beef = Beef::new(interned);
    beef.map(|item| NoHash(item.0 + 10));
    assert_eq!(beef.as_slice(), &[NoHash(11), NoHash(12)]);
}

#[test]
fn finish_no_modifications() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3]);

    let beef = Beef::new(original);
    let result = beef.finish(&interner);

    assert_eq!(result.as_ref(), original.as_ref());
    assert!(ptr::eq(result.as_ref(), original.as_ref()));
}

#[test]
fn finish_modifications() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3]);

    let mut beef = Beef::new(original);
    beef.map(|value| value + 10);
    let result = beef.finish(&interner);

    assert_eq!(result.as_ref(), &[11, 12, 13]);
    assert!(!ptr::eq(result.as_ref(), original.as_ref()));
}

#[test]
fn finish_with_scratch_intern_set() {
    let scratch = Scratch::new();
    let interner = InternSet::new_in(&scratch);
    let original = interner.intern_slice(&[1, 2, 3]);

    let mut beef = Beef::new_in(original, &scratch);
    beef.map(|value| value * 5);
    let result = beef.finish(&interner);

    assert_eq!(result.as_ref(), &[5, 10, 15]);
}

#[test]
fn finish_with_no_modifications() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3]);

    let beef = Beef::new(original);
    let result = beef.finish_with(|_| panic!("no modification should occur"));

    assert_eq!(result.as_ref(), original.as_ref());
    assert!(ptr::eq(result.as_ref(), original.as_ref()));
}

#[test]
fn finish_with_modifications() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[3, 1, 2]);

    let mut beef = Beef::new(original);
    beef.map(|value| value * 2);
    let result = beef.finish_with(|slice| {
        slice.sort_unstable();
        interner.intern_slice(slice)
    });

    assert_eq!(result.as_ref(), &[2, 4, 6]);
}

#[test]
fn map() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    beef.map(|value| value);
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 5]);
    let _: Interned<'_, [i32]> = beef.finish_with(|_| panic!("no modification = no interning"));

    let mut beef = Beef::new(original);
    beef.map(|value| if value == 3 { 30 } else { value });
    assert_eq!(beef.as_slice(), &[1, 2, 30, 4, 5]);
    assert_eq!(beef.finish(&interner).as_ref(), &[1, 2, 30, 4, 5]);

    let mut beef = Beef::new(original);
    beef.map(|value| if value == 1 { 100 } else { value });
    assert_eq!(beef.as_slice(), &[100, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    beef.map(|value| if value == 5 { 500 } else { value });
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 500]);
}

#[test]
#[expect(clippy::integer_division_remainder_used)]
fn map_repeat() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    beef.map(|value| if value % 2 == 0 { value * 2 } else { value });
    assert_eq!(beef.as_slice(), &[1, 4, 3, 8, 5]);

    beef.map(|value| value + 1);
    assert_eq!(beef.as_slice(), &[2, 5, 4, 9, 6]);

    let result = beef.finish(&interner);
    assert_eq!(result.as_ref(), &[2, 5, 4, 9, 6]);
}

#[test]
fn map_edge_cases() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);

    let empty = interner.intern_slice(&[]);
    let mut empty_beef = Beef::new(empty);
    empty_beef.map(|value| value + 1);
    assert_eq!(empty_beef.as_slice(), &[] as &[i32]);

    let single = interner.intern_slice(&[42]);
    let mut single_beef = Beef::new(single);
    single_beef.map(|value| value + 1);
    assert_eq!(single_beef.as_slice(), &[43]);
}

#[test]
fn try_map_success() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_map(|value| Ok(value * 2));
    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[2, 4, 6, 8, 10]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_map(Ok);
    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 5]);
    let _: Interned<'_, [i32]> = beef.finish_with(|_| panic!("no modification = no interning"));
}

#[test]
fn try_map_failure() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_map(|value| {
        if value == 3 {
            Err("error on 3")
        } else {
            Ok(value * 10)
        }
    });
    assert_eq!(result, Err("error on 3"));
    assert_eq!(beef.as_slice(), &[10, 20, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_map(|value| {
        if value == 1 {
            Err("error on 1")
        } else {
            Ok(value)
        }
    });
    assert_eq!(result, Err("error on 1"));
    assert_eq!(beef.as_slice(), original.as_ref());
}

#[test]
fn try_map_empty_and_edge_cases() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);

    let empty = interner.intern_slice(&[]);
    let mut empty_beef = Beef::new(empty);
    let result: Result<(), &str> = empty_beef.try_map(|value| Ok(value + 1));
    assert_eq!(result, Ok(()));
    assert_eq!(empty_beef.as_slice(), &[] as &[i32]);

    let single = interner.intern_slice(&[42]);
    let mut single_beef = Beef::new(single);
    let result: Result<(), &str> = single_beef.try_map(|value| Ok(value + 1));
    assert_eq!(result, Ok(()));
    assert_eq!(single_beef.as_slice(), &[43]);

    let mut single_beef = Beef::new(single);
    let result: Result<(), &str> = single_beef.try_map(|_| Err("failed"));
    assert_eq!(result, Err("failed"));
    assert_eq!(single_beef.as_slice(), single.as_ref());
}

#[test]
#[expect(clippy::integer_division_remainder_used)]
fn try_map_with_option() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Option<()> = beef.try_map(|value| Some(value * 3));
    assert!(result.is_some());
    assert_eq!(beef.as_slice(), &[3, 6, 9, 12, 15]);

    let mut beef = Beef::new(original);
    let result: Option<()> = beef.try_map(|value| {
        if value % 2 == 0 {
            None
        } else {
            Some(value * 10)
        }
    });
    assert!(result.is_none());
    assert_eq!(beef.as_slice(), &[10, 2, 3, 4, 5]);
}

#[test]
fn try_map_multiple_calls() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);

    let result1: Result<(), &str> = beef.try_map(|value| Ok(value * 2));
    assert_eq!(result1, Ok(()));
    assert_eq!(beef.as_slice(), &[2, 4, 6, 8, 10]);

    let result2: Result<(), &str> = beef.try_map(|value| Ok(value + 5));
    assert_eq!(result2, Ok(()));
    assert_eq!(beef.as_slice(), &[7, 9, 11, 13, 15]);

    let result3: Result<(), &str> = beef.try_map(|value| {
        if value > 10 {
            Err("value too large")
        } else {
            Ok(value - 5)
        }
    });
    assert_eq!(result3, Err("value too large"));
    assert_eq!(beef.as_slice(), &[2, 4, 11, 13, 15]);
}

#[test]
fn try_map_last_element() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> =
        beef.try_map(|value| if value == 5 { Ok(value * 2) } else { Ok(value) });
    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 10]);
}

#[test]
fn try_scan_empty() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[] as &[i32]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_scan(|_prefix, value| Ok(value * 2));

    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[] as &[i32]);
}

#[test]
fn try_scan_cumulative_sum() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_scan(|prefix, current| {
        let sum: i32 = prefix.iter().sum();
        Ok(sum + current)
    });

    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[1, 3, 7, 15, 31]);
}

#[test]
fn try_scan_no_changes() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_scan(|_prefix, value| Ok(value));

    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 5]);
    let _: Interned<'_, [i32]> = beef.finish_with(|_| panic!("no modification = no interning"));
}

#[test]
fn try_scan_last_element_changes() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Result<(), &str> = beef.try_scan(|prefix, value| {
        if prefix.len() == 4 {
            Ok(value * 100)
        } else {
            Ok(value)
        }
    });

    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 500]);
}

#[test]
fn try_scan_verify_prefix_contents() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[10, 20, 30, 40]);

    let mut beef = Beef::new(original);
    let mut expected_prefixes = vec![vec![], vec![100], vec![100, 200], vec![100, 200, 300]];

    let result: Result<(), &str> = beef.try_scan(|prefix, current| {
        let expected = expected_prefixes.remove(0);
        assert_eq!(prefix, expected.as_slice());
        Ok(current * 10)
    });

    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[100, 200, 300, 400]);
    assert_eq!(expected_prefixes, [] as [Vec<i32>; 0]);
}

#[test]
fn try_scan_early_termination() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new(original);
    let result: Option<()> = beef.try_scan(|prefix, current| {
        if prefix.iter().sum::<i32>() > 6 {
            None
        } else {
            Some(current * 2)
        }
    });

    assert_eq!(result, None);
    assert_eq!(beef.as_slice(), &[2, 4, 6, 4, 5]);
}

#[test]
fn try_scan_already_owned() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4]);

    let mut beef = Beef::new(original);
    beef.map(|value| value * 2);
    assert_eq!(beef.as_slice(), &[2, 4, 6, 8]);

    let result: Result<(), &str> = beef.try_scan(|prefix, current| {
        let sum: i32 = prefix.iter().sum();
        Ok(sum + current)
    });

    assert_eq!(result, Ok(()));
    assert_eq!(beef.as_slice(), &[2, 6, 14, 30]);
}

#[test]
fn nested_recursive_and_out_of_order_drops() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let outer_source = interner.intern_slice(&[1, 2, 3, 4]);
    let inner_source = interner.intern_slice(&[10, 20, 30]);

    let mut outer = Beef::new(outer_source);
    outer.map(|outer_value| {
        let mut inner = Beef::new(inner_source);
        inner.map(|inner_value| inner_value + outer_value);
        let done = inner.finish(&interner);
        done[0]
    });
    assert_eq!(outer.as_slice(), &[11, 12, 13, 14]);

    let mut first = Beef::new(outer_source);
    first.map(|value| value + 100);
    let cloned = first.clone();
    let mut second = Beef::new(inner_source);
    second.map(|value| value + 200);
    drop(first);
    assert_eq!(cloned.as_slice(), &[101, 102, 103, 104]);
    assert_eq!(second.as_slice(), &[210, 220, 230]);
    drop(cloned);
    drop(second);
}

#[test]
fn clone_borrowed() {
    let tracker = TrackingAllocator::new();
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4]);

    let beef = Beef::new_in(original, &tracker);
    let cloned = beef.clone();
    assert_eq!(tracker.alloc_count.get(), 0);
    assert!(ptr::eq(
        cloned.finish(&interner).as_ref(),
        original.as_ref()
    ));
    assert!(ptr::eq(beef.finish(&interner).as_ref(), original.as_ref()));
    assert_eq!(tracker.alloc_count.get(), 0);
    assert_eq!(tracker.dealloc_count.get(), 0);
}

#[test]
fn tracking_allocator_counts() {
    let tracker = TrackingAllocator::new();
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1_u64, 2, 3, 4, 5]);

    {
        let mut beef = Beef::new_in(original, &tracker);
        beef.map(|value| value);
        assert_eq!(tracker.alloc_count.get(), 0);

        beef.map(|value| value + 1);
        assert_eq!(tracker.alloc_count.get(), 1);
        assert_eq!(tracker.dealloc_count.get(), 0);
        assert_eq!(
            tracker.last_layout.get(),
            Some(Layout::array::<u64>(5).expect("valid layout"))
        );

        let cloned = beef.clone();
        assert_eq!(tracker.alloc_count.get(), 2);
        assert_eq!(cloned.as_slice(), &[2, 3, 4, 5, 6]);
    }

    assert_eq!(tracker.dealloc_count.get(), 2);
}

#[test]
fn unwind_during_transition() {
    let tracker = TrackingAllocator::new();
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4, 5]);

    let mut beef = Beef::new_in(original, &tracker);
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        beef.map(|value| {
            assert_ne!(value, 4, "boom in map");
            value * 10
        });
    }));
    assert!(outcome.is_err());
    assert_eq!(tracker.alloc_count.get(), 1);
    assert_eq!(tracker.dealloc_count.get(), 1);
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 5]);
    assert!(ptr::eq(beef.finish(&interner).as_ref(), original.as_ref()));

    let mut beef = Beef::new_in(original, &tracker);
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let _: Result<(), ()> = beef.try_map(|value| {
            assert_ne!(value, 4, "boom in try_map");
            Ok(value * 10)
        });
    }));
    assert!(outcome.is_err());
    assert_eq!(tracker.alloc_count.get(), 2);
    assert_eq!(tracker.dealloc_count.get(), 2);
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 5]);

    let mut beef = Beef::new_in(original, &tracker);
    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let _: Result<(), ()> = beef.try_scan(|prefix, value| {
            assert_ne!(prefix.len(), 3, "boom in try_scan");
            Ok(value * 10)
        });
    }));
    assert!(outcome.is_err());
    assert_eq!(tracker.alloc_count.get(), 3);
    assert_eq!(tracker.dealloc_count.get(), 3);
    assert_eq!(beef.as_slice(), &[1, 2, 3, 4, 5]);
}

#[test]
fn unwind_while_owned() {
    let tracker = TrackingAllocator::new();
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4]);

    let mut beef = Beef::new_in(original, &tracker);
    beef.map(|value| value * 2);
    assert_eq!(tracker.alloc_count.get(), 1);

    let outcome = catch_unwind(AssertUnwindSafe(|| {
        let _: Result<(), ()> = beef.try_scan(|prefix, value| {
            assert_ne!(prefix.len(), 2, "boom while owned");
            Ok(value + 1)
        });
    }));
    assert!(outcome.is_err());
    assert_eq!(beef.as_slice(), &[3, 5, 6, 8]);
    drop(beef);
    assert_eq!(tracker.dealloc_count.get(), 1);
}

#[test]
fn zst_transition() {
    #[derive(Copy, Clone, Debug)]
    struct UnequalZst;

    impl PartialEq for UnequalZst {
        fn eq(&self, _other: &Self) -> bool {
            false
        }
    }

    impl Eq for UnequalZst {}

    let tracker = TrackingAllocator::new();
    let slice = [UnequalZst, UnequalZst, UnequalZst];
    let interned = Interned::new_unchecked(&slice[..]);

    let mut beef = Beef::new_in(interned, &tracker);
    beef.map(|value| value);
    let cloned = beef.clone();
    assert_eq!(beef.len(), 3);
    assert_eq!(cloned.len(), 3);
    drop(cloned);
    drop(beef);

    assert_eq!(tracker.alloc_count.get(), 0);
    assert_eq!(tracker.dealloc_count.get(), 0);
}

#[test]
#[should_panic(expected = "slice length exceeds isize::MAX")]
fn zst_len_overflow() {
    let huge = [(); (isize::MAX as usize) + 1];
    let _: Beef<'_, ()> = Beef::new(Interned::new_unchecked(&huge[..]));
}

#[test]
fn large_slice_map() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let data: Vec<i32> = (0..4096).collect();
    let original = interner.intern_slice(&data);

    let mut beef = Beef::new(original);
    beef.map(|value| value + 1);
    assert_eq!(beef.as_slice()[0], 1);
    assert_eq!(beef.as_slice()[4095], 4096);
    let finished = beef.finish(&interner);
    assert_eq!(finished[4095], 4096);
}

#[test]
fn scratch_and_scoped_allocators() {
    let heap = Heap::new();
    let mut scratch = Scratch::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3, 4]);

    let mut beef = Beef::new_in(original, &scratch);
    beef.map(|value| value * 3);
    assert_eq!(beef.finish(&interner).as_ref(), &[3, 6, 9, 12]);

    let scoped_result = scratch.as_mut_scope().scoped(|scope| {
        let mut scoped_beef = Beef::new_in(original, &scope);
        scoped_beef.map(|value| value + 5);
        scoped_beef.finish(&interner)
    });
    assert_eq!(scoped_result.as_ref(), &[6, 7, 8, 9]);
}

#[test]
fn drop_allocator_on_finish() {
    struct DropAllocator<'counter>(&'counter Cell<usize>);

    impl Drop for DropAllocator<'_> {
        fn drop(&mut self) {
            self.0.set(self.0.get() + 1);
        }
    }

    // SAFETY: Delegates directly to `Global` without altering allocation contracts.
    unsafe impl Allocator for DropAllocator<'_> {
        fn allocate(&self, layout: Layout) -> Result<NonNull<[u8]>, AllocError> {
            Global.allocate(layout)
        }

        unsafe fn deallocate(&self, ptr: NonNull<u8>, layout: Layout) {
            // SAFETY: Caller passes a block allocated from `Global` with `layout`.
            unsafe {
                Global.deallocate(ptr, layout);
            }
        }
    }

    let drops = Cell::new(0);
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3]);

    let borrowed = Beef::new_in(original, DropAllocator(&drops));
    assert!(ptr::eq(
        borrowed.finish(&interner).as_ref(),
        original.as_ref()
    ));
    assert_eq!(drops.get(), 1);

    let borrowed = Beef::new_in(original, DropAllocator(&drops));
    assert!(ptr::eq(
        borrowed
            .finish_with(|_| panic!("unchanged slice must not invoke callback"))
            .as_ref(),
        original.as_ref()
    ));
    assert_eq!(drops.get(), 2);

    let mut owned = Beef::new_in(original, DropAllocator(&drops));
    owned.map(|value| value + 1);
    assert_eq!(owned.finish(&interner).as_ref(), &[2, 3, 4]);
    assert_eq!(drops.get(), 3);

    let mut owned = Beef::new_in(original, DropAllocator(&drops));
    owned.map(|value| value + 1);
    assert_eq!(
        owned
            .finish_with(|slice| interner.intern_slice(slice))
            .as_ref(),
        &[2, 3, 4]
    );
    assert_eq!(drops.get(), 4);
}

#[test]
fn debug_format() {
    let heap = Heap::new();
    let interner = InternSet::new(&heap);
    let original = interner.intern_slice(&[1, 2, 3]);

    let mut beef = Beef::new(original);
    assert_eq!(format!("{beef:?}"), "Beef([1, 2, 3])");

    beef.map(|value| value * 2);
    assert_eq!(format!("{beef:?}"), "Beef([2, 4, 6])");
}
