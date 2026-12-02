//! Consumes `temporal.trigger` and starts a placeholder workflow for each job. No worker runs the
//! workflow, so Temporal times it out after a minute.

use core::time::Duration;

use error_stack::Report;
use hash_queue::{Broker, Job, QueueError, queues::temporal_trigger::TemporalTrigger};
use hash_temporal_client::{TemporalClient, TemporalClientConfig, WorkflowError};
use url::Url;

async fn start_workflows(
    temporal: &TemporalClient,
    jobs: Vec<Job<TemporalTrigger>>,
) -> Result<(), Report<WorkflowError>> {
    for job in jobs {
        let start = temporal
            .start_workflow_with_id(
                job.id.to_string(),
                "queue-placeholder",
                "queuePlaceholder",
                &job.payload,
                Some(Duration::from_secs(60)),
            )
            .await?;
        tracing::info!(id = %job.id, ?start, "started workflow");
    }
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let temporal = TemporalClientConfig::new(
        Url::parse("http://localhost:7233").expect("Temporal address should be a valid URL"),
    )
    .await
    .expect("should connect to the Temporal server");

    let broker = Broker::connect("amqp://localhost:5672").await?;
    broker
        .consume(|jobs| start_workflows(&temporal, jobs))
        .await
}
