use std::collections::{HashMap, HashSet};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_graph_store::filter::protection::PropertyProtectionFilterConfig;
use hash_queue::{Broker, Job, queues::entity_embedding::EntityEmbedding};
use hash_temporal_client::{TemporalClient, WorkflowError};
use type_system::{
    knowledge::entity::EntityId, ontology::id::BaseUrl, principal::actor::ActorEntityUuid,
};

use crate::{
    error::GraphError,
    subcommand::server::{TemporalConfig, create_temporal_client},
};

/// CLI arguments for the `embedding-worker` subcommand.
#[derive(Debug, Parser)]
pub struct EmbeddingWorkerArgs {
    /// The URL of the `RabbitMQ` broker.
    #[clap(
        long,
        default_value = "amqp://localhost:5672",
        env = "HASH_RABBITMQ_URL"
    )]
    pub rabbitmq_url: String,

    #[clap(flatten)]
    pub temporal: TemporalConfig,
}

/// Consumes the `embedding.entity` queue and starts an `updateEntityEmbeddings` workflow for each
/// batch, one per actor in it.
///
/// A batch's jobs are acknowledged once Temporal has stored the workflow starts, not once the
/// embeddings exist.
///
/// # Errors
///
/// Returns an error if the broker or the Temporal server cannot be reached, or if the queue can
/// no longer be consumed.
pub async fn embedding_worker(args: EmbeddingWorkerArgs) -> Result<(), Report<GraphError>> {
    let Some(temporal) = create_temporal_client(&args.temporal).await? else {
        tracing::error!("the embedding worker needs `--temporal-host` to start workflows");
        return Err(Report::new(GraphError));
    };
    let broker = Broker::connect(&args.rabbitmq_url)
        .await
        .change_context(GraphError)?;
    let exclusions = PropertyProtectionFilterConfig::hash_default()
        .embedding_exclusions()
        .clone();

    broker
        .consume(|jobs| start_embedding_workflows(&temporal, &exclusions, jobs))
        .await
        .change_context(GraphError)
}

/// Starts one `updateEntityEmbeddings` workflow per actor in the batch.
#[tracing::instrument(level = "info", skip_all, fields(jobs = jobs.len()))]
async fn start_embedding_workflows(
    temporal: &TemporalClient,
    exclusions: &HashMap<BaseUrl, Vec<BaseUrl>>,
    jobs: Vec<Job<EntityEmbedding>>,
) -> Result<(), Report<WorkflowError>> {
    let mut entities_by_actor = HashMap::<ActorEntityUuid, HashSet<EntityId>>::new();
    for job in jobs {
        entities_by_actor
            .entry(job.payload.actor_id)
            .or_default()
            .insert(job.payload.entity_id);
    }

    for (actor_id, entity_ids) in entities_by_actor {
        let entity_ids = entity_ids.into_iter().collect::<Vec<_>>();
        temporal
            .start_update_entity_embeddings_workflow(actor_id, &entity_ids, exclusions)
            .await?;
    }
    Ok(())
}
