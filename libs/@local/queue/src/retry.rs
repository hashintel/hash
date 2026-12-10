use core::time::Duration;

use error_stack::Report;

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
/// [`Queue::retry_delays`]: a job that has used them all is parked, whatever its handler asks for.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Retry {
    /// After the queue's next delay in [`Queue::retry_delays`].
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
    /// The `Retry` attached last to `report`, or [`Retry::Backoff`] if it has none.
    pub(crate) fn of<E>(report: &Report<E>) -> Self {
        report
            .downcast_ref::<Self>()
            .copied()
            .unwrap_or(Self::Backoff)
    }

    /// Where a job of queue `Q` goes after failing attempt `attempt`, counted from 0.
    pub(crate) fn next<Q: Queue>(self, attempt: u32) -> Next {
        let Some(backoff) = usize::try_from(attempt)
            .ok()
            .and_then(|index| Q::retry_delays().get(index).copied())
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

#[cfg(test)]
pub(crate) mod tests {
    use core::time::Duration;

    use serde::{Deserialize, Serialize};

    use super::{MAX_RETRY_DELAY, Next, Retry};
    use crate::Queue;

    /// A queue that retries a job twice, after 1 and after 5 seconds.
    #[derive(Debug, Serialize, Deserialize)]
    pub(crate) struct TestJob;

    impl Queue for TestJob {
        fn name() -> &'static str {
            "test.job"
        }

        fn retry_delays() -> Vec<Duration> {
            vec![Duration::from_secs(1), Duration::from_secs(5)]
        }
    }

    const fn retry(attempt: u32, secs: u64) -> Next {
        Next::Retry {
            attempt,
            delay: Duration::from_secs(secs),
        }
    }

    #[test]
    fn next_backoff() {
        let next = |attempt| Retry::Backoff.next::<TestJob>(attempt);
        assert_eq!(
            next(0),
            retry(1, 1),
            "the first retry should wait the first delay"
        );
        assert_eq!(
            next(1),
            retry(2, 5),
            "the second retry should wait the second delay"
        );
        assert_eq!(
            next(2),
            Next::Park,
            "a job should be parked once every delay is used"
        );
    }

    #[test]
    fn next_after() {
        let next = |attempt| Retry::After(Duration::from_secs(30)).next::<TestJob>(attempt);
        assert_eq!(
            next(1),
            retry(2, 30),
            "the handler's delay should replace the queue's"
        );
        assert_eq!(
            next(2),
            Next::Park,
            "the handler's delay should count towards the limit"
        );
    }

    #[test]
    fn next_after_capped() {
        assert_eq!(
            Retry::After(MAX_RETRY_DELAY * 2).next::<TestJob>(0),
            Next::Retry {
                attempt: 1,
                delay: MAX_RETRY_DELAY
            },
            "a delay longer than the maximum should be shortened to it"
        );
    }

    #[test]
    fn next_never() {
        assert_eq!(
            Retry::Never.next::<TestJob>(0),
            Next::Park,
            "a job should be parked at once, even with retries left"
        );
    }
}
