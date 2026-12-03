use core::{future, num::NonZero, time::Duration};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_graph_postgres_store::store::{
    AsClient as _, DatabaseConnectionInfo, DatabasePoolConfig, EntityOutboxEvent,
    PostgresStorePool, PostgresStoreSettings,
};
use hash_graph_relay::{PublishError, Publisher, RelayConfig};
use hash_graph_store::pool::StorePool as _;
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

/// Publishes the entity outbox until the process is interrupted.
///
/// # Errors
///
/// Returns an error if the database cannot be reached or the relay fails.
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

    hash_graph_relay::run(
        &store,
        &LogPublisher,
        &RelayConfig {
            name: args.name,
            page_size: args.page_size,
            poll_interval: Duration::from_millis(args.poll_interval_ms),
        },
        async {
            if let Err(error) = signal::ctrl_c().await {
                tracing::error!(%error, "could not listen for the interrupt signal");
            }
        },
    )
    .await
    .change_context(GraphError)
}
