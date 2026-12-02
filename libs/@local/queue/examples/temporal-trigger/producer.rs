//! Publishes one Temporal trigger job.

use error_stack::Report;
use hash_queue::{Broker, QueueError, queues::temporal_trigger::TemporalTrigger};

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let broker = Broker::connect("amqp://localhost:5672").await?;
    let job = TemporalTrigger {
        text: "hello".to_owned(),
    };
    let id = broker.publish(&job).await?;
    tracing::info!(%id, "published Temporal trigger job");
    Ok(())
}
