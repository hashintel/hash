//! Consumes `webhook.delivery`. Jobs for entity IDs that start with
//!
//! - `fail` fail every attempt, are retried after the queue's delays of 1, 5 and 15 seconds, and
//!   are then parked in `webhook.delivery.failed`;
//! - `throttled` fail every attempt with an endpoint that asks for 2 seconds, so they are retried
//!   after 2 seconds each time, and are parked after the same number of attempts;
//! - `gone` fail once and are parked at once.

use core::time::Duration;

use error_stack::Report;
use hash_queue::{Broker, Job, QueueError, Retry, queues::webhook_delivery::WebhookDelivery};

/// The wait a throttled endpoint asks for, as a `retry-after` header would.
const RETRY_AFTER: Duration = Duration::from_secs(2);

#[derive(Debug, derive_more::Display, derive_more::Error)]
enum DeliveryError {
    #[display("the webhook endpoint could not be reached")]
    Unreachable,
    #[display("the webhook endpoint asked to wait before the next attempt")]
    Throttled,
    #[display("the webhook endpoint no longer accepts webhooks")]
    Gone,
}

async fn deliver_webhooks(jobs: Vec<Job<WebhookDelivery>>) -> Result<(), Report<DeliveryError>> {
    for job in jobs {
        let entity_id = job.payload.entity_id.as_str();
        tracing::info!(id = %job.id, entity_id, "delivering webhook");
        if entity_id.starts_with("fail") {
            return Err(Report::new(DeliveryError::Unreachable));
        }
        if entity_id.starts_with("throttled") {
            return Err(
                Report::new(DeliveryError::Throttled).attach_opaque(Retry::After(RETRY_AFTER))
            );
        }
        if entity_id.starts_with("gone") {
            return Err(Report::new(DeliveryError::Gone).attach_opaque(Retry::Never));
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let broker = Broker::connect("amqp://localhost:5672").await?;
    broker.consume(deliver_webhooks).await
}
