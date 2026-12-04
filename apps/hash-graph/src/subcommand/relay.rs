use core::{future, num::NonZero, time::Duration};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_graph_postgres_store::store::{
    AsClient as _, DatabaseConnectionInfo, DatabasePoolConfig, EntityChangeKind, EntityOutboxEvent,
    PostgresStorePool, PostgresStoreSettings,
};
use hash_graph_relay::{PublishError, Publisher, RelayConfig};
use hash_graph_store::pool::StorePool as _;
use hash_queue::{Broker, queues::entity_embedding::EntityEmbedding};
use tokio::signal;

use crate::error::GraphError;

/// CLI arguments for the `relay` subcommand.
#[derive(Debug, Parser)]
pub struct RelayArgs {
    #[clap(flatten)]
    pub db_info: DatabaseConnectionInfo,

    #[clap(flatten)]
    pub pool_config: DatabasePoolConfig,

    /// The name the relay takes its lock and stores its cursor under.
    ///
    /// Relays of the same name share one cursor, and only one of them publishes at a time.
    #[clap(long, default_value = "log", env = "HASH_GRAPH_RELAY_NAME")]
    pub name: String,

    /// The most events the relay reads from the outbox at once.
    #[clap(long, default_value = "1000", env = "HASH_GRAPH_RELAY_PAGE_SIZE")]
    pub page_size: NonZero<u32>,

    /// How many milliseconds the relay waits before it reads again after it found no event.
    #[clap(
        long,
        default_value_t = 1000,
        env = "HASH_GRAPH_RELAY_POLL_INTERVAL_MS"
    )]
    pub poll_interval_ms: u64,

    /// The URL of the `RabbitMQ` broker the relay publishes jobs to.
    ///
    /// Without it the relay logs every event and publishes nothing.
    #[clap(long, env = "HASH_RABBITMQ_URL", hide_env_values = true)]
    pub rabbitmq_url: Option<String>,
}

/// Logs every event instead of publishing it.
struct LogPublisher;

impl Publisher for LogPublisher {
    fn publish(
        &self,
        event: &EntityOutboxEvent,
    ) -> impl Future<Output = Result<(), Report<PublishError>>> + Send {
        tracing::info!(?event, "read an entity change from the outbox");
        future::ready(Ok(()))
    }
}

/// The embedding job that `event` asks for.
///
/// Embeddings are created for live entities only, so a change to a draft asks for none.
const fn entity_embedding_job(event: &EntityOutboxEvent) -> Option<EntityEmbedding> {
    match event.change_kind {
        EntityChangeKind::Created | EntityChangeKind::Updated => {}
        EntityChangeKind::Archived
        | EntityChangeKind::Unarchived
        | EntityChangeKind::Purged
        | EntityChangeKind::Erased => return None,
    }
    if event.entity_id.draft_id.is_some() {
        return None;
    }

    Some(EntityEmbedding {
        entity_id: event.entity_id,
        actor_id: event.actor_id,
    })
}

/// Publishes the jobs that an event asks for to their queues.
struct QueuePublisher {
    broker: Broker,
}

impl Publisher for QueuePublisher {
    async fn publish(&self, event: &EntityOutboxEvent) -> Result<(), Report<PublishError>> {
        if let Some(job) = entity_embedding_job(event) {
            self.broker
                .publish(&job)
                .await
                .change_context(PublishError)?;
        }
        Ok(())
    }
}

/// Completes once the process is interrupted.
async fn interrupted() {
    if let Err(error) = signal::ctrl_c().await {
        tracing::error!(%error, "could not listen for the interrupt signal");
    }
}

/// Publishes the entity outbox until the process is interrupted.
///
/// # Errors
///
/// Returns an error if the database or the broker cannot be reached or the relay fails.
pub async fn relay(args: RelayArgs) -> Result<(), Report<GraphError>> {
    let pool = PostgresStorePool::new(
        &args.db_info,
        &args.pool_config,
        PostgresStoreSettings::default(),
    )
    .change_context(GraphError)?;
    let store = pool.acquire(None).await.change_context(GraphError)?;

    // The relay's lock lives as long as its connection. Without keepalives the database holds
    // the connection of a host that vanished, and with it the lock, for hours.
    store
        .as_client()
        .batch_execute(
            "SET tcp_keepalives_idle = 10;
             SET tcp_keepalives_interval = 5;
             SET tcp_keepalives_count = 3;",
        )
        .await
        .change_context(GraphError)?;

    let config = RelayConfig {
        name: args.name,
        page_size: args.page_size,
        poll_interval: Duration::from_millis(args.poll_interval_ms),
    };
    match args.rabbitmq_url {
        Some(url) => {
            let broker = Broker::connect(&url).await.change_context(GraphError)?;
            hash_graph_relay::run(&store, &QueuePublisher { broker }, &config, interrupted()).await
        }
        None => hash_graph_relay::run(&store, &LogPublisher, &config, interrupted()).await,
    }
    .change_context(GraphError)
}

#[cfg(test)]
mod tests {
    use hash_graph_postgres_store::store::{
        EntityChangeKind, EntityOutboxCursor, EntityOutboxEvent, TransactionId,
    };
    use hash_graph_temporal_versioning::Timestamp;
    use hash_queue::queues::entity_embedding::EntityEmbedding;
    use rstest::rstest;
    use type_system::{
        knowledge::entity::{
            EntityId,
            id::{DraftId, EntityUuid},
        },
        principal::{actor::ActorEntityUuid, actor_group::WebId},
    };
    use uuid::Uuid;

    use super::entity_embedding_job;

    #[rstest]
    #[case::created(EntityChangeKind::Created, false, true)]
    #[case::updated(EntityChangeKind::Updated, false, true)]
    #[case::created_draft(EntityChangeKind::Created, true, false)]
    #[case::updated_draft(EntityChangeKind::Updated, true, false)]
    #[case::archived(EntityChangeKind::Archived, false, false)]
    #[case::unarchived(EntityChangeKind::Unarchived, false, false)]
    #[case::purged(EntityChangeKind::Purged, false, false)]
    #[case::erased(EntityChangeKind::Erased, false, false)]
    fn embedding_job(
        #[case] change_kind: EntityChangeKind,
        #[case] draft: bool,
        #[case] expects_job: bool,
    ) {
        let event = EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                transaction_id: TransactionId::new(1),
                ordinal: 0,
            },
            change_kind,
            actor_id: ActorEntityUuid::new(Uuid::from_u128(1)),
            entity_id: EntityId {
                web_id: WebId::new(Uuid::from_u128(2)),
                entity_uuid: EntityUuid::new(Uuid::from_u128(3)),
                draft_id: draft.then(|| DraftId::new(Uuid::from_u128(4))),
            },
            transaction_time: Timestamp::UNIX_EPOCH,
            decision_time: Timestamp::UNIX_EPOCH,
        };

        assert_eq!(
            entity_embedding_job(&event),
            expects_job.then_some(EntityEmbedding {
                entity_id: event.entity_id,
                actor_id: event.actor_id,
            })
        );
    }
}
