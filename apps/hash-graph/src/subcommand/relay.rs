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
use tokio::signal::unix::{SignalKind, signal};
use uuid::Uuid;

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

    /// The URL of the `RabbitMQ` broker the relay publishes jobs to. The relay does not start
    /// without it unless it only logs.
    #[clap(long, env = "HASH_RABBITMQ_URL", hide_env_values = true)]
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

    /// The URL of the broker the relay publishes to, or [`None`] if it only logs.
    ///
    /// # Errors
    ///
    /// - if the relay is to publish and has no broker URL. It must not fall back to logging: under
    ///   the name of a publishing relay it would move that relay's cursor past events that were
    ///   published nowhere.
    fn broker_url(&self) -> Result<Option<&str>, Report<GraphError>> {
        match (self.log_only, self.rabbitmq_url.as_deref()) {
            (true, _) => Ok(None),
            (false, Some(url)) => Ok(Some(url)),
            (false, None) => Err(Report::new(GraphError).attach(
                "the relay needs `--rabbitmq-url` (`HASH_RABBITMQ_URL`) unless it only logs \
                 (`--log-only`)",
            )),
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

/// The namespace of the IDs that the relay publishes its jobs under.
const JOB_ID_NAMESPACE: Uuid = Uuid::from_u128(0xCF89_527C_2B02_41C2_BEB5_F2F1_FC60_8A08);

/// The ID that the job for `event` is published under on the queue of `Q`.
///
/// It follows from the queue and from where the event sits in the outbox. A job that the relay
/// publishes a second time, because it could not store its cursor after the first, therefore has
/// the ID it had before, and its handler can tell that it is the same job.
fn job_id<Q: Queue>(event: &EntityOutboxEvent) -> Uuid {
    Uuid::new_v5(
        &JOB_ID_NAMESPACE,
        format!(
            "{}/{}/{}",
            Q::name(),
            event.cursor.transaction_id.get(),
            event.cursor.ordinal
        )
        .as_bytes(),
    )
}

/// Publishes the jobs that an event asks for to their queues.
struct QueuePublisher {
    broker: Broker,
}

impl QueuePublisher {
    async fn publish_job<Q: Queue>(&self, id: Uuid, job: &Q) -> Result<(), Report<PublishError>> {
        self.broker
            .publish(id, job)
            .await
            .change_context(PublishError)
            .attach_with(|| format!("queue `{}`", Q::name()))
    }
}

impl Publisher for QueuePublisher {
    async fn publish(&self, event: &EntityOutboxEvent) -> Result<(), Report<PublishError>> {
        if let Some(job) = entity_embedding_job(event) {
            self.publish_job(job_id::<EntityEmbedding>(event), &job)
                .await?;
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
    let broker_url = args.broker_url()?.map(str::to_owned);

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
    let outcome = if let Some(url) = broker_url {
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

    use super::{RelayArgs, entity_embedding_job, job_id};

    fn event(change_kind: EntityChangeKind, draft: bool) -> EntityOutboxEvent {
        EntityOutboxEvent {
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
        }
    }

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
        let event = event(change_kind, draft);

        assert_eq!(
            entity_embedding_job(&event),
            expects_job.then_some(EntityEmbedding {
                entity_id: event.entity_id,
                actor_id: event.actor_id,
            })
        );
    }

    /// The arguments of a relay named `relay`. The other arguments are parsed, and a value that
    /// the environment of the test sets for one of these does not reach the test.
    fn args(log_only: bool, rabbitmq_url: Option<&str>) -> RelayArgs {
        RelayArgs {
            name: "relay".to_owned(),
            log_only,
            rabbitmq_url: rabbitmq_url.map(str::to_owned),
            ..RelayArgs::try_parse_from(["relay"])
                .expect("the relay should parse without arguments")
        }
    }

    #[rstest]
    #[case::publishing(false, Some("amqp://localhost:5672"), "relay", true)]
    #[case::log_only(true, None, "log-only:relay", false)]
    #[case::log_only_with_a_broker(true, Some("amqp://localhost:5672"), "log-only:relay", false)]
    fn relay_that_only_logs_keeps_a_cursor_of_its_own(
        #[case] log_only: bool,
        #[case] rabbitmq_url: Option<&str>,
        #[case] relay_name: &str,
        #[case] publishes: bool,
    ) {
        let args = args(log_only, rabbitmq_url);

        assert_eq!(args.relay_name(), relay_name);
        assert_eq!(
            args.broker_url().expect("the relay should start").is_some(),
            publishes
        );
    }

    #[test]
    fn job_id_follows_from_the_queue_and_the_place_in_the_outbox() {
        let event = event(EntityChangeKind::Updated, false);
        let next = EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                ordinal: event.cursor.ordinal + 1,
                ..event.cursor
            },
            ..event
        };
        let later = EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                transaction_id: TransactionId::new(event.cursor.transaction_id.get() + 1),
                ..event.cursor
            },
            ..event
        };

        let id = job_id::<EntityEmbedding>(&event);
        assert_eq!(job_id::<EntityEmbedding>(&event), id);
        assert_ne!(job_id::<EntityEmbedding>(&next), id);
        assert_ne!(job_id::<EntityEmbedding>(&later), id);
    }

    #[test]
    fn relay_without_a_broker_does_not_fall_back_to_logging() {
        let _report = args(false, None)
            .broker_url()
            .expect_err("a relay that is to publish should not start without a broker URL");
    }
}
