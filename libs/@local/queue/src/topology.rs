//! Every [`Queue`] is declared as three kinds of quorum queue. For `webhook.delivery`:
//!
//! ```text
//! hash ──webhook.delivery─────────► webhook.delivery            consumers take jobs here
//! ""   ──webhook.delivery.retry.5s► webhook.delivery.retry.5s   holds a job 5s, then the broker
//!                                                               moves it back to webhook.delivery
//! hash ──failed.webhook.delivery──► webhook.delivery.failed     jobs that failed every attempt
//! ```
//!
//! A consumer only publishes to a retry queue or to `failed.<name>`; the broker moves jobs back
//! from a retry queue when its delay expires. Retries go through the default exchange `""`, which
//! routes by queue name, so a retried job returns only to the queue that failed it.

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
    const NAME: &'static str;
    /// The wait before each retry. A job is attempted once more than there are delays.
    const RETRY_DELAYS: &'static [Duration];
    /// When a consumer of this queue hands jobs to its handler.
    const BATCH: BatchPolicy = BatchPolicy::SINGLE;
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

pub(crate) fn retry_queue<Q: Queue>(delay: Duration) -> String {
    format!("{}.retry.{}s", Q::NAME, delay.as_secs())
}

pub(crate) fn failed_key<Q: Queue>() -> String {
    format!("failed.{}", Q::NAME)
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

/// Declares the work, retry and parking queues of `Q`. Declaring is idempotent, so every
/// service runs it when it connects.
pub(crate) async fn declare<Q: Queue>(channel: &Channel) -> Result<(), lapin::Error> {
    let failed_key = failed_key::<Q>();

    // <name>: consumers take jobs here. Jobs that keep crashing the consumer are parked.
    declare_queue(channel, Q::NAME, dead_letter_to(EXCHANGE, &failed_key)).await?;
    bind_queue(channel, Q::NAME, Q::NAME).await?;

    // <name>.retry.<delay>: holds a failed job for <delay>, then hands it back to <name>.
    for &delay in Q::RETRY_DELAYS {
        let ttl = i64::try_from(delay.as_millis())
            .expect("retry delay should fit into an i64 of milliseconds");
        let mut arguments = dead_letter_to("", Q::NAME);
        arguments.insert("x-message-ttl".into(), AMQPValue::LongLongInt(ttl));
        declare_queue(channel, &retry_queue::<Q>(delay), arguments).await?;
    }

    // <name>.failed: keeps jobs that failed every attempt. Other queues can bind
    // `failed.<name>` too.
    let parking = format!("{}.failed", Q::NAME);
    declare_queue(channel, &parking, FieldTable::default()).await?;
    bind_queue(channel, &parking, &failed_key).await
}

fn string(value: &str) -> AMQPValue {
    AMQPValue::LongString(value.into())
}

/// Arguments that send a queue's expired and rejected messages to `routing_key` on `exchange`.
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
