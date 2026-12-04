//! Publishes four webhook jobs: one for `entity-1`, which the consumer delivers, and one each for
//! `fail-entity`, `throttled-entity` and `gone-entity`, which end in `webhook.delivery.failed`.

use error_stack::Report;
use hash_queue::{Broker, QueueError, queues::webhook_delivery::WebhookDelivery};

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let broker = Broker::connect("amqp://localhost:5672").await?;
    for entity_id in ["entity-1", "fail-entity", "throttled-entity", "gone-entity"] {
        let job = WebhookDelivery {
            entity_id: entity_id.to_owned(),
        };
        let id = broker.publish(&job).await?;
        tracing::info!(%id, entity_id, "published webhook job");
    }
    Ok(())
}
