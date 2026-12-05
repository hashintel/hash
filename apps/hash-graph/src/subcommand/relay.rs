use core::{future, num::NonZero, time::Duration};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_graph_postgres_store::store::{
    AsClient as _, DatabaseConnectionInfo, DatabasePoolConfig, EntityChangeKind, EntityOutboxEvent,
    PostgresStorePool, PostgresStoreSettings,
};
use hash_graph_relay::{PublishError, Publisher, RelayConfig};
use hash_graph_store::pool::StorePool as _;
use hash_queue::{Broker, Queue, queues::entity_embedding::EntityEmbedding};
use tokio::{
    signal::unix::{SignalKind, signal},
    time::timeout,
};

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
    /// Relays of the same name share one cursor, and only one of them publishes at a time. A
    /// relay that only logs keeps a cursor of its own under this name.
    #[clap(long, default_value = "log", env = "HASH_GRAPH_RELAY_NAME")]
    pub name: String,

    /// The most events the relay reads from the outbox at once.
    #[clap(long, default_value = "1000", env = "HASH_GRAPH_RELAY_PAGE_SIZE")]
    pub page_size: NonZero<u32>,

    /// How many milliseconds the relay waits before it reads again after it found no event.
    #[clap(
        long,
        default_value = "1000",
        env = "HASH_GRAPH_RELAY_POLL_INTERVAL_MS"
    )]
    pub poll_interval_ms: NonZero<u64>,

    /// The URL of the `RabbitMQ` broker the relay publishes jobs to.
    #[clap(
        long,
        env = "HASH_RABBITMQ_URL",
        hide_env_values = true,
        required_unless_present = "log_only"
    )]
    pub rabbitmq_url: Option<String>,

    /// Log every event instead of publishing it, also when a broker URL is set.
    #[clap(long, env = "HASH_GRAPH_RELAY_LOG_ONLY")]
    pub log_only: bool,
}

impl RelayArgs {
    /// The name the relay takes its lock and stores its cursor under.
    ///
    /// A relay that only logs moves its cursor past events that it publishes nowhere. Under the
    /// name of a publishing relay it would make that relay skip them, so it gets a name that no
    /// publishing relay has.
    fn relay_name(&self) -> String {
        if self.log_only {
            format!("log-only:{}", self.name)
        } else {
            self.name.clone()
        }
    }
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
        // The patch that unarchives an entity can change its properties as well.
        EntityChangeKind::Created | EntityChangeKind::Updated | EntityChangeKind::Unarchived => {}
        EntityChangeKind::Archived | EntityChangeKind::Purged | EntityChangeKind::Erased => {
            return None;
        }
    }
    if event.entity_id.draft_id.is_some() {
        return None;
    }

    Some(EntityEmbedding {
        entity_id: event.entity_id,
        actor_id: event.actor_id,
    })
}

/// How long the relay waits for the broker to confirm a job.
///
/// A broker that stops confirming keeps its connection open, and the relay would wait on it
/// forever while it holds the lock that keeps other relays from taking over.
const PUBLISH_TIMEOUT: Duration = Duration::from_secs(30);

/// Publishes the jobs that an event asks for to their queues.
struct QueuePublisher {
    broker: Broker,
}

impl QueuePublisher {
    async fn publish_job<Q: Queue>(&self, job: &Q) -> Result<(), Report<PublishError>> {
        match timeout(PUBLISH_TIMEOUT, self.broker.publish(job)).await {
            Ok(Ok(_job_id)) => Ok(()),
            Ok(Err(report)) => Err(report.change_context(PublishError)),
            Err(_elapsed) => Err(Report::new(PublishError).attach(format!(
                "the broker did not confirm the job within {PUBLISH_TIMEOUT:?}"
            ))),
        }
        .attach_with(|| format!("queue `{}`", Q::name()))
    }
}

impl Publisher for QueuePublisher {
    async fn publish(&self, event: &EntityOutboxEvent) -> Result<(), Report<PublishError>> {
        if let Some(job) = entity_embedding_job(event) {
            self.publish_job(&job).await?;
        }
        Ok(())
    }
}

/// Publishes the entity outbox until the process is interrupted or asked to terminate.
///
/// # Errors
///
/// Returns an error if the process cannot listen for its signals, the database or the broker
/// cannot be reached or the relay fails.
pub async fn relay(args: RelayArgs) -> Result<(), Report<GraphError>> {
    // Container runtimes stop a process with `SIGTERM`. Without a handler the relay would be
    // killed in the middle of a page and publish its start again.
    let mut interrupt = signal(SignalKind::interrupt()).change_context(GraphError)?;
    let mut terminate = signal(SignalKind::terminate()).change_context(GraphError)?;

    let pool = PostgresStorePool::new(
        &args.db_info,
        &args.pool_config,
        PostgresStoreSettings::default(),
    )
    .change_context(GraphError)?;
    let mut store = pool.acquire(None).await.change_context(GraphError)?;

    // The relay's lock lives as long as its connection. Without these settings the database
    // holds the connection of a host that vanished, and with it the lock, for a long time: the
    // keepalives end an idle connection after about 25 seconds, and the user timeout ends one on
    // which the host no longer acknowledges what the database sent.
    store
        .as_client()
        .batch_execute(
            "SET tcp_keepalives_idle = 10;
             SET tcp_keepalives_interval = 5;
             SET tcp_keepalives_count = 3;
             SET tcp_user_timeout = 25000;",
        )
        .await
        .change_context(GraphError)?;

    let config = RelayConfig {
        name: args.relay_name(),
        page_size: args.page_size,
        poll_interval: Duration::from_millis(args.poll_interval_ms.get()),
    };
    let shutdown = async {
        tokio::select! {
            _ = interrupt.recv() => {}
            _ = terminate.recv() => {}
        }
    };
    let outcome = if let Some(url) = args.rabbitmq_url.filter(|_| !args.log_only) {
        let broker = Broker::connect(&url).await.change_context(GraphError)?;
        hash_graph_relay::run(&mut store, &QueuePublisher { broker }, &config, shutdown).await
    } else {
        tracing::warn!(
            relay = %config.name,
            "the relay only logs the entity changes and publishes none of them"
        );
        hash_graph_relay::run(&mut store, &LogPublisher, &config, shutdown).await
    };
    outcome.change_context(GraphError)
}

#[cfg(test)]
mod tests {
    use clap::Parser as _;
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

    use super::{RelayArgs, entity_embedding_job};

    #[rstest]
    #[case::created(EntityChangeKind::Created, false, true)]
    #[case::updated(EntityChangeKind::Updated, false, true)]
    #[case::created_draft(EntityChangeKind::Created, true, false)]
    #[case::updated_draft(EntityChangeKind::Updated, true, false)]
    #[case::archived(EntityChangeKind::Archived, false, false)]
    #[case::unarchived(EntityChangeKind::Unarchived, false, true)]
    #[case::unarchived_draft(EntityChangeKind::Unarchived, true, false)]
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

    #[test]
    fn log_only_relay_keeps_a_cursor_of_its_own() {
        let publishing =
            RelayArgs::try_parse_from(["relay", "--rabbitmq-url", "amqp://localhost:5672"])
                .expect("a relay with a broker URL should start");
        assert_eq!(publishing.relay_name(), "log");

        let log_only = RelayArgs::try_parse_from([
            "relay",
            "--rabbitmq-url",
            "amqp://localhost:5672",
            "--log-only",
        ])
        .expect("a relay that only logs should start");
        assert_ne!(log_only.relay_name(), publishing.relay_name());
    }

    #[test]
    fn relay_without_a_broker_has_to_be_log_only() {
        RelayArgs::try_parse_from(["relay", "--log-only"])
            .expect("a relay that only logs should start without a broker URL");

        // The URL is also read from the environment, which this test does not control.
        if std::env::var_os("HASH_RABBITMQ_URL").is_none() {
            RelayArgs::try_parse_from(["relay"])
                .expect_err("a relay without a broker URL should not start");
        }
    }
}
