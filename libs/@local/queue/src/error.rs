/// An operation on the broker failed.
#[derive(Debug, Copy, Clone, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum QueueError {
    #[display("could not connect to the broker")]
    Connect,
    #[display("could not declare the queue topology")]
    Declare,
    #[display("could not publish the message")]
    Publish,
    #[display("could not consume the queue")]
    Consume,
    #[display("the queue hands out its jobs in batches")]
    Batched,
    #[display("the job's message ID or body could not be parsed")]
    InvalidJob,
}
