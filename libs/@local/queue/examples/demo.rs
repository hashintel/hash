//! Consumes jobs from the webhook, Temporal trigger and entity embedding queues, or publishes them
//! when run with `publish`.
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
//! worker runs; Temporal times it out after a minute. The 1,100 entity embedding jobs arrive in
//! batches: two of 500 right away, because they fill up, and one of 100 five seconds later.

use core::{convert::Infallible, time::Duration};
use std::env;

use error_stack::Report;
use futures_util::future::try_join3;
use hash_queue::{
    Broker, Job, QueueError,
    queues::{
        entity_embedding::EntityEmbedding, temporal_trigger::TemporalTrigger,
        webhook_delivery::WebhookDelivery,
    },
};
use hash_temporal_client::{TemporalClient, TemporalClientConfig, WorkflowError};
use type_system::{
    knowledge::entity::{EntityId, id::EntityUuid},
    principal::{actor::ActorEntityUuid, actor_group::WebId},
};
use url::Url;
use uuid::Uuid;

const EMBEDDING_JOBS: usize = 1_100;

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

    let actor_id = ActorEntityUuid::new(Uuid::now_v7());
    for _ in 0..EMBEDDING_JOBS {
        let job = EntityEmbedding {
            entity_id: EntityId {
                web_id: WebId::new(Uuid::now_v7()),
                entity_uuid: EntityUuid::new(Uuid::now_v7()),
                draft_id: None,
            },
            actor_id,
        };
        broker.publish(&job).await?;
    }
    tracing::info!(count = EMBEDDING_JOBS, "published entity embedding jobs");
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

async fn embed_entities(jobs: Vec<Job<EntityEmbedding>>) -> Result<(), Report<Infallible>> {
    tracing::info!(size = jobs.len(), "handling entity embedding batch");
    Ok(())
}

async fn consume(broker: &Broker) -> Result<(), Report<QueueError>> {
    let temporal = TemporalClientConfig::new(
        Url::parse("http://localhost:7233").expect("Temporal address should be a valid URL"),
    )
    .await
    .expect("should connect to the Temporal server");

    try_join3(
        broker.consume(deliver_webhooks),
        broker.consume(|jobs| start_workflows(&temporal, jobs)),
        broker.consume(embed_entities),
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
