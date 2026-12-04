//! Every [`Queue`] is declared as two quorum queues. For `webhook.delivery`:
//!
//! ```text
//! hash ──webhook.delivery────────► webhook.delivery          consumers take jobs here
//! hash ──failed.webhook.delivery─► webhook.delivery.failed   jobs that failed every attempt
//! ```
//!
//! A consumer publishes a failed job with retries left back to its queue through the default
//! exchange `""`, which routes by queue name, so the job returns only to the queue that failed it.
//! Its `x-opt-delivery-time` header keeps it from consumers until its delay has passed. Quorum
//! queues hold such delayed jobs from `RabbitMQ` 4.4 on; an older broker hands them out at once.

use core::{num::NonZeroU16, time::Duration};

use lapin::{
    Channel, ExchangeKind,
    options::{ExchangeDeclareOptions, QueueBindOptions, QueueDeclareOptions},
    types::{AMQPValue, FieldTable},
};
use serde::{Serialize, de::DeserializeOwned};

/// The topic exchange every job and failed job is published to.
pub(crate) const EXCHANGE: &str = "hash";

/// A queue's job type. Each module in [`crate::queues`] defines one.
///
/// The job type is the queue: publishing a value of it sends a job to this queue, and a
/// consumer of the queue receives values of it.
pub trait Queue: Serialize + DeserializeOwned + Send + Sync {
    /// The queue's name, which is also the routing key its jobs are published under.
    fn name() -> &'static str;

    /// The wait before each retry, unless the handler asks for another with
    /// [`Retry::After`](crate::Retry::After). A job is attempted at most once more than there are
    /// delays.
    fn retry_delays() -> Vec<Duration>;

    /// When a consumer of this queue hands jobs to its handler.
    #[must_use]
    fn batch() -> BatchPolicy {
        BatchPolicy::SINGLE
    }
}

/// When a consumer hands jobs to its handler: once a batch holds `max_size` jobs, or once
/// `max_wait` has passed since its first job arrived, whichever comes first.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct BatchPolicy {
    /// The most jobs in a batch. The consumer's prefetch is set to it.
    pub max_size: NonZeroU16,
    /// The longest a batch waits after its first job arrives.
    pub max_wait: Duration,
}

impl BatchPolicy {
    /// One job at a time.
    pub const SINGLE: Self = Self {
        max_size: NonZeroU16::MIN,
        max_wait: Duration::ZERO,
    };
}

pub(crate) fn failed_key<Q: Queue>() -> String {
    format!("failed.{}", Q::name())
}

/// Declares the `hash` exchange. Declaring is idempotent, so every service runs it when it
/// connects.
pub(crate) async fn declare_exchange(channel: &Channel) -> Result<(), lapin::Error> {
    let options = ExchangeDeclareOptions {
        durable: true,
        ..ExchangeDeclareOptions::default()
    };
    channel
        .exchange_declare(
            EXCHANGE.into(),
            ExchangeKind::Topic,
            options,
            FieldTable::default(),
        )
        .await
}

/// Declares the work and parking queues of `Q`. Declaring is idempotent, so every service runs it
/// when it connects.
pub(crate) async fn declare<Q: Queue>(channel: &Channel) -> Result<(), lapin::Error> {
    let failed_key = failed_key::<Q>();

    // <name>: consumers take jobs here, and retried jobs wait here for their delay. Jobs that keep
    // crashing the consumer are parked.
    declare_queue(channel, Q::name(), dead_letter_to(EXCHANGE, &failed_key)).await?;
    bind_queue(channel, Q::name(), Q::name()).await?;

    // <name>.failed: keeps jobs that failed every attempt. Other queues can bind
    // `failed.<name>` too.
    let parking = format!("{}.failed", Q::name());
    declare_queue(channel, &parking, FieldTable::default()).await?;
    bind_queue(channel, &parking, &failed_key).await
}

fn string(value: &str) -> AMQPValue {
    AMQPValue::LongString(value.into())
}

/// Arguments that send a queue's rejected messages to `routing_key` on `exchange`.
fn dead_letter_to(exchange: &str, routing_key: &str) -> FieldTable {
    let mut arguments = FieldTable::default();
    arguments
        .insert("x-dead-letter-exchange".into(), string(exchange))
        .insert("x-dead-letter-routing-key".into(), string(routing_key));
    arguments
}

/// Declares a durable quorum queue. Its dead-lettering is at-least-once, so the broker never
/// drops a job while moving it to another queue.
async fn declare_queue(
    channel: &Channel,
    name: &str,
    mut arguments: FieldTable,
) -> Result<(), lapin::Error> {
    arguments
        .insert("x-queue-type".into(), string("quorum"))
        .insert("x-dead-letter-strategy".into(), string("at-least-once"))
        .insert("x-overflow".into(), string("reject-publish"));
    channel
        .queue_declare(name.into(), QueueDeclareOptions::durable(), arguments)
        .await
        .map(drop)
}

async fn bind_queue(channel: &Channel, queue: &str, routing_key: &str) -> Result<(), lapin::Error> {
    channel
        .queue_bind(
            queue.into(),
            EXCHANGE.into(),
            routing_key.into(),
            QueueBindOptions::default(),
            FieldTable::default(),
        )
        .await
}
