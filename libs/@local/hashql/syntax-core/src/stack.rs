//! Stack growth for recursive parsers and tree walks across HashQL syntax frontends.

/// Bytes of stack that must be free before a recursive call runs on the current stack segment.
const RED_ZONE: usize = 128 * 1024;

/// Size in bytes of each stack segment allocated once less than [`RED_ZONE`] is free.
const SEGMENT_SIZE: usize = 1024 * 1024;

/// Runs `callback` with at least 128 KiB of stack free.
///
/// Recursion still requires a depth bound of its own, because each segment allocates on the heap
/// and unbounded recursion would exhaust memory in place of the stack.
#[expect(
    clippy::inline_always,
    reason = "forwards directly to stacker::maybe_grow so the stack check runs in the caller's \
              frame"
)]
#[inline(always)]
pub fn ensure_sufficient_stack<T>(callback: impl FnOnce() -> T) -> T {
    stacker::maybe_grow(RED_ZONE, SEGMENT_SIZE, callback)
}
