use alloc::alloc::Global;
use core::{
    alloc::{AllocError, Allocator, Layout},
    cell::Cell,
    fmt::{self, Debug},
    marker::PhantomData,
    num::NonZero,
    ptr::{self, NonNull},
    sync::atomic::{AtomicPtr, Ordering},
};

const SLAB_SIZE: usize = 8192;
const SLAB_ALIGN: usize = 64;
const SLAB_DATA_OFFSET: usize = SLAB_ALIGN;
const SLAB_END: usize = SLAB_DATA_OFFSET + SLAB_SIZE;
const SLAB_LAYOUT: Layout = match Layout::from_size_align(SLAB_END, SLAB_ALIGN) {
    Ok(layout) => layout,
    Err(_) => panic!("slab layout is valid"),
};

/// Intrusive link stored at offset 0 of every slab allocation so a slab leaked at thread exit
/// joins `LEAKED_SLABS` without allocating or locking.
struct SlabHeader {
    next_leaked: AtomicPtr<Self>,
}

const _: () = {
    assert!(size_of::<SlabHeader>() <= SLAB_DATA_OFFSET);
    assert!(align_of::<SlabHeader>() <= SLAB_ALIGN);
};

/// Lock-free list of slabs kept alive across thread exit because blocks inside them were still
/// live when their owning `SlabState` dropped.
static LEAKED_SLABS: AtomicPtr<SlabHeader> = AtomicPtr::new(ptr::null_mut());

fn push_leaked_slab(base: NonNull<u8>) {
    let node = base.cast::<SlabHeader>().as_ptr();
    // SAFETY: `alloc_base` initialized `SlabHeader` at offset 0 of `base`, which lies in
    // `[0..SLAB_DATA_OFFSET)` disjoint from all user blocks, and `base` is never deallocated once
    // published here.
    let header = unsafe { &*node };
    let mut head = LEAKED_SLABS.load(Ordering::Relaxed);
    loop {
        header.next_leaked.store(head, Ordering::Relaxed);
        match LEAKED_SLABS.compare_exchange_weak(head, node, Ordering::Release, Ordering::Relaxed) {
            Ok(_) => return,
            Err(current) => head = current,
        }
    }
}

#[cold]
#[inline(never)]
fn is_in_leaked_slab_slow(ptr: NonNull<u8>, mut current: *mut SlabHeader) -> bool {
    let address = ptr.addr().get();
    while !current.is_null() {
        let start = current.addr();
        if address >= start && address - start < SLAB_END {
            return true;
        }
        // SAFETY: Every pointer in `LEAKED_SLABS` refers to an initialized `SlabHeader` published
        // with `Release` ordering whose backing allocation stays live forever.
        current = unsafe { (*current).next_leaked.load(Ordering::Acquire) };
    }
    false
}

#[inline]
fn is_in_leaked_slab(ptr: NonNull<u8>) -> bool {
    let head = LEAKED_SLABS.load(Ordering::Acquire);
    if head.is_null() {
        return false;
    }
    is_in_leaked_slab_slow(ptr, head)
}

struct SlabState {
    base: Cell<Option<NonNull<u8>>>,
    top: Cell<usize>,
    active: Cell<usize>,
    initializing: Cell<bool>,
}

impl SlabState {
    const fn new() -> Self {
        Self {
            base: Cell::new(None),
            top: Cell::new(SLAB_DATA_OFFSET),
            active: Cell::new(0),
            initializing: Cell::new(false),
        }
    }

    #[cold]
    #[inline(never)]
    fn alloc_base(&self) -> Option<NonNull<u8>> {
        struct ResetInitializing<'slab>(&'slab Cell<bool>);
        impl Drop for ResetInitializing<'_> {
            fn drop(&mut self) {
                self.0.set(false);
            }
        }

        if self.initializing.replace(true) {
            return None;
        }
        let _reset = ResetInitializing(&self.initializing);

        let block = Global.allocate(SLAB_LAYOUT).ok()?;
        let base = block.cast::<u8>();
        // SAFETY: `Global.allocate` returned `SLAB_END >= SLAB_DATA_OFFSET >=
        // size_of::<SlabHeader>()` bytes aligned to `SLAB_ALIGN >= align_of::<SlabHeader>()`, owned
        // exclusively before publication to `self.base`.
        unsafe {
            base.cast::<SlabHeader>().write(SlabHeader {
                next_leaked: AtomicPtr::new(ptr::null_mut()),
            });
        }
        debug_assert!(self.base.get().is_none());
        self.base.set(Some(base));
        Some(base)
    }

    #[inline]
    fn try_alloc(&self, layout: Layout) -> Option<NonNull<[u8]>> {
        debug_assert!(layout.size() > 0);
        if layout.size() > SLAB_SIZE || layout.align() > SLAB_ALIGN {
            return None;
        }

        let base = match self.base.get() {
            Some(base) => base,
            None => self.alloc_base()?,
        };
        let top = self.top.get();
        debug_assert!((SLAB_DATA_OFFSET..=SLAB_END).contains(&top));
        let align_mask = layout.align() - 1;
        // `top <= SLAB_END`, `align_mask < SLAB_ALIGN`, and `layout.size() <= SLAB_SIZE`. Neither
        // addition can overflow `usize`.
        let aligned = (top + align_mask) & !align_mask;
        let end = aligned + layout.size();
        if end > SLAB_END {
            return None;
        }

        self.top.set(end);
        self.active.set(self.active.get() + 1);

        // SAFETY: `base` points to an immovable `SLAB_END`-byte allocation aligned to
        // `SLAB_ALIGN >= layout.align()`, and `SLAB_DATA_OFFSET <= aligned < end <= SLAB_END`.
        // Every previously active allocation ends at or before `top <= aligned`, ensuring
        // `[aligned..end)` is disjoint from both `SlabHeader` and every live allocation.
        let ptr = unsafe { NonNull::new_unchecked(base.as_ptr().add(aligned)) };
        Some(NonNull::slice_from_raw_parts(ptr, layout.size()))
    }

    #[inline]
    fn try_dealloc(&self, ptr: NonNull<u8>, layout: Layout) -> bool {
        let Some(base) = self.base.get() else {
            return false;
        };

        let start = base.addr().get();
        let address = ptr.addr().get();
        if address < start || address - start >= SLAB_END {
            return false;
        }

        let offset = address - start;
        debug_assert!(offset >= SLAB_DATA_OFFSET);
        debug_assert!(self.active.get() > 0);
        let remaining = self.active.get() - 1;
        self.active.set(remaining);

        if remaining == 0 {
            self.top.set(SLAB_DATA_OFFSET);
        } else if offset + layout.size() == self.top.get() {
            self.top.set(offset);
        } else {
            // out-of-order deallocation leaves a gap until every active block drops
        }

        true
    }
}

impl Drop for SlabState {
    fn drop(&mut self) {
        let Some(base) = self.base.take() else {
            return;
        };

        if self.active.get() == 0 {
            // SAFETY: `Global.allocate` produced `base` with `SLAB_LAYOUT`, and `active == 0`
            // ensures no live allocation still points into the slab.
            unsafe {
                Global.deallocate(base, SLAB_LAYOUT);
            }
        } else {
            push_leaked_slab(base);
        }
    }
}

std::thread_local! {
    static BEEF_SLAB: SlabState = const { SlabState::new() };
}

/// Thread-local LIFO slab allocator used by [`Beef::new`].
///
/// Small owned buffers (up to 8 KiB and 64-byte alignment) come from a lazily allocated,
/// immovable per-thread bump slab. Freeing the most recent allocation rewinds the bump pointer to
/// that block's aligned start, while any inter-block alignment padding and out-of-order gaps
/// reclaim once every active block in the slab drops. Larger buffers, stricter alignments, and
/// allocations that exceed the remaining slab capacity fall back to [`Global`].
///
/// Each thread owns an independent slab instance, and `BeefAllocator` is `!Send` and `!Sync` so
/// handles stay on the thread whose slab allocated their memory.
///
/// [`Beef::new`]: super::Beef::new
#[derive(Copy, Clone, Default)]
pub struct BeefAllocator {
    // `!Send + !Sync` ties every handle to the thread that owns its slab.
    _marker: PhantomData<*const ()>,
}

impl BeefAllocator {
    /// Creates a handle to the current thread's slab allocator.
    #[inline]
    #[must_use]
    pub const fn new() -> Self {
        Self {
            _marker: PhantomData,
        }
    }
}

impl Debug for BeefAllocator {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str("BeefAllocator")
    }
}

// SAFETY: Every `BeefAllocator` handle is `!Send + !Sync`. All clones of one handle therefore
// operate on the same thread's `BEEF_SLAB` (or `Global`). `allocate` returns properly aligned,
// disjoint blocks that stay at fixed addresses until `deallocate` (with `SlabState::initializing`
// preventing re-entrant backing allocation from replacing a live base). If a thread exits with
// active slab blocks, `SlabState::drop` leaks the backing block and records it in `LEAKED_SLABS`.
// `deallocate` routes only blocks outside both the live thread slab and `LEAKED_SLABS` to
// `Global::deallocate`, remaining sound even if a target re-initializes TLS after teardown.
unsafe impl Allocator for BeefAllocator {
    #[inline]
    fn allocate(&self, layout: Layout) -> Result<NonNull<[u8]>, AllocError> {
        if layout.size() == 0 {
            let align = NonZero::new(layout.align()).expect("layout alignment is non-zero");
            return Ok(NonNull::slice_from_raw_parts(
                NonNull::without_provenance(align),
                0,
            ));
        }

        if let Ok(Some(block)) = BEEF_SLAB.try_with(|slab| slab.try_alloc(layout)) {
            return Ok(block);
        }

        Global.allocate(layout)
    }

    #[inline]
    unsafe fn deallocate(&self, ptr: NonNull<u8>, layout: Layout) {
        if layout.size() == 0 {
            return;
        }

        if BEEF_SLAB.try_with(|slab| slab.try_dealloc(ptr, layout)) == Ok(false)
            && !is_in_leaked_slab(ptr)
        {
            // SAFETY: `BEEF_SLAB` is still live on this thread, `ptr` lies outside its slab, and
            // `ptr` lies outside every slab leaked during earlier thread exits. `Global` therefore
            // allocated `ptr` with `layout`.
            unsafe {
                Global.deallocate(ptr, layout);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use core::alloc::{Allocator as _, Layout};

    use super::{
        BEEF_SLAB, BeefAllocator, SLAB_ALIGN, SLAB_DATA_OFFSET, SLAB_END, SLAB_SIZE, SlabState,
    };

    #[test]
    fn lifo_reuse() {
        let alloc = BeefAllocator::new();
        let layout = Layout::from_size_align(64, 8).expect("valid layout");

        let first = alloc.allocate(layout).expect("first alloc");
        let first_addr = first.as_ptr().cast::<u8>().addr();
        // SAFETY: `alloc.allocate` produced `first` with `layout`.
        unsafe {
            alloc.deallocate(first.cast::<u8>(), layout);
        }

        let second = alloc.allocate(layout).expect("second alloc");
        let second_addr = second.as_ptr().cast::<u8>().addr();
        assert_eq!(first_addr, second_addr);

        // SAFETY: `alloc.allocate` produced `second` with `layout`.
        unsafe {
            alloc.deallocate(second.cast::<u8>(), layout);
        }
    }

    #[test]
    fn out_of_order_deallocation() {
        let alloc = BeefAllocator::new();
        let layout_a = Layout::from_size_align(32, 8).expect("valid layout");
        let layout_b = Layout::from_size_align(48, 16).expect("valid layout");
        let layout_c = Layout::from_size_align(16, 4).expect("valid layout");

        let block_a = alloc.allocate(layout_a).expect("alloc a");
        let block_b = alloc.allocate(layout_b).expect("alloc b");
        let block_c = alloc.allocate(layout_c).expect("alloc c");

        // Drop middle block first (out of order), then top block, then bottom block.
        // SAFETY: `alloc.allocate` produced each block with its paired layout.
        unsafe {
            alloc.deallocate(block_b.cast::<u8>(), layout_b);
            alloc.deallocate(block_c.cast::<u8>(), layout_c);
            alloc.deallocate(block_a.cast::<u8>(), layout_a);
        }

        BEEF_SLAB.with(|slab| {
            assert_eq!(slab.active.get(), 0);
            assert_eq!(slab.top.get(), SLAB_DATA_OFFSET);
        });
    }

    #[test]
    fn oversized_and_overaligned_fallback() {
        let alloc = BeefAllocator::new();

        let oversized = Layout::from_size_align(SLAB_SIZE + 64, 8).expect("valid layout");
        let overaligned = Layout::from_size_align(128, SLAB_ALIGN * 2).expect("valid layout");

        let big = alloc.allocate(oversized).expect("oversized alloc");
        let aligned = alloc.allocate(overaligned).expect("overaligned alloc");
        assert!(
            aligned
                .as_ptr()
                .cast::<u8>()
                .addr()
                .is_multiple_of(SLAB_ALIGN * 2)
        );

        // SAFETY: `alloc.allocate` produced both blocks with their respective layouts.
        unsafe {
            alloc.deallocate(aligned.cast::<u8>(), overaligned);
            alloc.deallocate(big.cast::<u8>(), oversized);
        }
    }

    #[test]
    fn slab_exhaustion_fallback() {
        let alloc = BeefAllocator::new();
        let chunk = Layout::from_size_align(2048, 16).expect("valid layout");

        let mut blocks = Vec::new();
        for _ in 0..6 {
            blocks.push(alloc.allocate(chunk).expect("chunk alloc"));
        }

        // First four fit in the 8 KiB slab. The last two spill to `Global`.
        BEEF_SLAB.with(|slab| {
            assert_eq!(slab.active.get(), 4);
            assert_eq!(slab.top.get(), SLAB_END);
        });

        for block in blocks.into_iter().rev() {
            // SAFETY: `alloc.allocate` produced each block with `chunk`.
            unsafe {
                alloc.deallocate(block.cast::<u8>(), chunk);
            }
        }

        BEEF_SLAB.with(|slab| {
            assert_eq!(slab.active.get(), 0);
            assert_eq!(slab.top.get(), SLAB_DATA_OFFSET);
        });
    }

    #[test]
    fn zero_sized_allocation() {
        let alloc = BeefAllocator::new();
        let layout = Layout::from_size_align(0, SLAB_ALIGN * 4).expect("valid layout");

        let block = alloc.allocate(layout).expect("zst alloc");
        assert!(
            block
                .as_ptr()
                .cast::<u8>()
                .addr()
                .is_multiple_of(SLAB_ALIGN * 4)
        );
        // SAFETY: `alloc.allocate` produced `block` with `layout`.
        unsafe {
            alloc.deallocate(block.cast::<u8>(), layout);
        }
    }

    #[test]
    fn reentrant_init_fallback() {
        let slab = SlabState::new();
        let layout = Layout::from_size_align(32, 8).expect("valid layout");

        slab.initializing.set(true);
        assert!(slab.try_alloc(layout).is_none());
        assert!(slab.base.get().is_none());
        slab.initializing.set(false);

        let block = slab.try_alloc(layout).expect("alloc after init finishes");
        assert!(slab.try_dealloc(block.cast::<u8>(), layout));
    }

    #[test]
    #[cfg(not(miri))] // intentionally leaks one slab into LEAKED_SLABS to verify origin tracking
    fn leaked_slab_origin_tracking() {
        let layout = Layout::from_size_align(64, 8).expect("valid layout");

        let slab = SlabState::new();
        let block = slab.try_alloc(layout).expect("slab alloc");
        let ptr = block.cast::<u8>();
        drop(slab);

        // A freshly initialized slab (as on TLS re-initialization) rejects `ptr`, while
        // `is_in_leaked_slab` identifies its origin and prevents `Global::deallocate`.
        let fresh = SlabState::new();
        assert!(!fresh.try_dealloc(ptr, layout));
        assert!(super::is_in_leaked_slab(ptr));
    }
}
