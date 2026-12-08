//! Runs a [`WebhookWorker`] until the queue stops delivering jobs.

use core::{pin::Pin, time::Duration};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_crypto::Secret;
use hash_queue::Broker;
use hash_webhook_sender::{SenderConfig, WebhookSender};
use hash_webhook_worker::{ATTEMPT_TIMEOUT, Vault, VaultConfig, WebhookWorker};
use tracing_subscriber::{EnvFilter, filter::LevelFilter};
use url::Url;

#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the webhook worker stopped")]
struct WorkerError;

#[derive(Debug, Parser)]
struct Args {
    /// The URL of the `RabbitMQ` broker.
    #[arg(
        long,
        default_value = "amqp://localhost:5672",
        env = "HASH_RABBITMQ_URL",
        hide_env_values = true
    )]
    rabbitmq_url: String,

    /// The scheme and host of Vault.
    #[arg(long, default_value = "http://127.0.0.1", env = "HASH_VAULT_HOST")]
    vault_host: Url,

    /// The port of Vault.
    #[arg(long, default_value_t = 8200, env = "HASH_VAULT_PORT")]
    vault_port: u16,

    /// The token the worker signs in to Vault with.
    #[arg(long, env = "HASH_VAULT_ROOT_TOKEN", hide_env_values = true)]
    vault_token: Pin<Box<Secret<str>>>,

    /// How many seconds a request to Vault may take.
    #[arg(long, default_value_t = 10, env = "HASH_VAULT_TIMEOUT_SECONDS")]
    vault_timeout_seconds: u64,

    /// The mount of the key-value engine, version 2, that holds the secrets of `v1`.
    #[arg(long, default_value = "secret", env = "HASH_VAULT_MOUNT_PATH")]
    vault_secret_mount: String,

    /// The mount of the Transit engine that holds the key of `v2a`.
    #[arg(long, default_value = "transit", env = "HASH_VAULT_TRANSIT_MOUNT_PATH")]
    vault_transit_mount: String,

    /// The Transit key that makes `v2a` signatures, of type `ed25519`.
    #[arg(long, default_value = "webhooks", env = "HASH_WEBHOOK_TRANSIT_KEY")]
    vault_transit_key: String,
}

#[tokio::main]
async fn main() -> Result<(), Report<WorkerError>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::builder()
                .with_default_directive(LevelFilter::INFO.into())
                .from_env_lossy(),
        )
        .init();
    let args = Args::parse();

    let mut vault_address = args.vault_host;
    vault_address
        .set_port(Some(args.vault_port))
        .map_err(|()| {
            Report::new(WorkerError).attach("the Vault host should be a URL that takes a port")
        })?;
    let vault = Vault::connect(VaultConfig {
        address: vault_address,
        token: args.vault_token,
        timeout: Duration::from_secs(args.vault_timeout_seconds),
        secret_mount: args.vault_secret_mount,
        transit_mount: args.vault_transit_mount,
        transit_key: args.vault_transit_key,
    })
    .await
    .change_context(WorkerError)?;
    let broker = Broker::connect(&args.rabbitmq_url)
        .await
        .change_context(WorkerError)?;
    let sender = WebhookSender::new(SenderConfig {
        timeout: ATTEMPT_TIMEOUT,
        ..SenderConfig::default()
    })
    .change_context(WorkerError)?;

    WebhookWorker::new(broker, sender, vault)
        .run()
        .await
        .change_context(WorkerError)?;
    Err(Report::new(WorkerError).attach("the queue stopped delivering jobs"))
}
