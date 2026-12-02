//! Consumes `webhook.delivery`. Jobs for entity IDs that start with `fail` fail every attempt, so
//! they are retried after 1, 5 and 15 seconds and then parked in `webhook.delivery.failed`.

use error_stack::Report;
use hash_queue::{Broker, Job, QueueError, queues::webhook_delivery::WebhookDelivery};

#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the webhook endpoint could not be reached")]
struct EndpointUnreachable;

async fn deliver_webhooks(
    jobs: Vec<Job<WebhookDelivery>>,
) -> Result<(), Report<EndpointUnreachable>> {
    for job in jobs {
        tracing::info!(id = %job.id, entity_id = job.payload.entity_id, "delivering webhook");
        if job.payload.entity_id.starts_with("fail") {
            return Err(Report::new(EndpointUnreachable));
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
