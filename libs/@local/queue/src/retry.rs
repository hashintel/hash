use core::time::Duration;

use crate::Queue;

/// The longest wait a handler can ask for with [`Retry::After`]. A longer wait is shortened to it.
pub const MAX_RETRY_DELAY: Duration = Duration::from_hours(24);

/// When the jobs of a failed batch are tried again.
///
/// A handler chooses it by attaching it to the report it fails with:
///
/// ```ignore
/// Err(Report::new(DeliveryError::Throttled).attach_opaque(Retry::After(retry_after)))
/// ```
///
/// A report without one retries with [`Retry::Backoff`]. If a report holds several, the one
/// attached last applies.
///
/// Every retry counts towards the queue's limit, which is the number of its
/// [`Queue::RETRY_DELAYS`]: a job that has used them all is parked, whatever its handler asks for.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Retry {
    /// After the queue's next delay in [`Queue::RETRY_DELAYS`].
    Backoff,
    /// After this delay, at most [`MAX_RETRY_DELAY`], for example the `retry-after` of a `429`
    /// response.
    After(Duration),
    /// Never: the jobs are parked at once.
    Never,
}

/// Where a failed job goes next.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum Next {
    /// Back to its queue as attempt `attempt`, once `delay` has passed.
    Retry { attempt: u32, delay: Duration },
    /// To the queue's parking queue.
    Park,
}

impl Retry {
    /// Where a job of queue `Q` goes after failing attempt `attempt`, counted from 0.
    pub(crate) fn next<Q: Queue>(self, attempt: u32) -> Next {
        let Some(&backoff) = usize::try_from(attempt)
            .ok()
            .and_then(|index| Q::RETRY_DELAYS.get(index))
        else {
            return Next::Park;
        };

        let delay = match self {
            Self::Backoff => backoff,
            Self::After(delay) => delay.min(MAX_RETRY_DELAY),
            Self::Never => return Next::Park,
        };
        Next::Retry {
            attempt: attempt + 1,
            delay,
        }
    }
}
