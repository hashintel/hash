//! Consumes `embedding.entity` and nothing else. A batch holds up to 500 jobs, or the jobs that
//! arrived within 5 seconds of its first one. Handling a batch takes 2 seconds, which stands in for
//! starting its embedding workflows.
//!
//! The first argument is the worker's consumer priority, 0 if none is given. Running several
//! workers with different priorities fills one worker's batches before the next receives jobs.

use core::{convert::Infallible, time::Duration};
use std::env;

use error_stack::Report;
use hash_queue::{Broker, Job, QueueError, queues::entity_embedding::EntityEmbedding};
use tokio::time::sleep;

const HANDLING_TIME: Duration = Duration::from_secs(2);

async fn handle_batch(
    priority: i32,
    jobs: Vec<Job<EntityEmbedding>>,
) -> Result<(), Report<Infallible>> {
    tracing::info!(priority, size = jobs.len(), "handling batch");
    sleep(HANDLING_TIME).await;
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let priority: i32 = env::args().nth(1).map_or(0, |priority| {
        priority.parse().expect("the priority should be an integer")
    });

    let broker = Broker::connect("amqp://localhost:5672")
        .await?
        .with_consumer_priority(priority);
    broker.consume(|jobs| handle_batch(priority, jobs)).await
}
