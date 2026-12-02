//! Consumes jobs from the webhook and Temporal trigger queues, or publishes them when run with
//! `publish`.
//!
//! Start the consumer, then publish from a second terminal:
//!
//! ```text
//! cargo run -p hash-queue --example demo
//! cargo run -p hash-queue --example demo -- publish
//! ```
//!
//! Webhook jobs for entity IDs that start with `fail` fail every attempt, so they retry and then
//! land in `webhook.delivery.failed`. Temporal trigger jobs start a placeholder workflow that no
//! worker runs; Temporal times it out after a minute.

use core::time::Duration;
use std::env;

use error_stack::Report;
use futures_util::future::try_join;
use hash_queue::{
    Broker, Job, QueueError,
    queues::{temporal_trigger::TemporalTrigger, webhook_delivery::WebhookDelivery},
};
use hash_temporal_client::{TemporalClient, TemporalClientConfig, WorkflowError};
use url::Url;

async fn publish(broker: &Broker) -> Result<(), Report<QueueError>> {
    for entity_id in ["entity-1", "fail-entity"] {
        let job = WebhookDelivery {
            entity_id: entity_id.to_owned(),
        };
        let id = broker.publish(&job).await?;
        tracing::info!(%id, entity_id, "published webhook job");
    }

    let job = TemporalTrigger {
        text: "hello".to_owned(),
    };
    let id = broker.publish(&job).await?;
    tracing::info!(%id, "published Temporal trigger job");
    Ok(())
}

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

async fn consume(broker: &Broker) -> Result<(), Report<QueueError>> {
    let temporal = TemporalClientConfig::new(
        Url::parse("http://localhost:7233").expect("Temporal address should be a valid URL"),
    )
    .await
    .expect("should connect to the Temporal server");

    try_join(
        broker.consume(deliver_webhooks),
        broker.consume(|jobs| start_workflows(&temporal, jobs)),
    )
    .await?;
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let broker = Broker::connect("amqp://localhost:5672").await?;
    if env::args().any(|argument| argument == "publish") {
        publish(&broker).await
    } else {
        consume(&broker).await
    }
}
