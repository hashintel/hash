//! Environment-only credentials. Parse each group only when its service is needed.

use core::pin::Pin;

use clap::{Parser, builder::BoolishValueParser};
use duckdb::{Connection, params};
use error_stack::{Report, ResultExt as _, ensure};
use hash_crypto::Secret;

// Never parse process arguments for credentials or propagate a parser error containing input.
pub(super) fn from_env<T: Parser>() -> Option<T> {
    T::try_parse_from(["hash-integrations"]).ok()
}

#[derive(Parser)]
pub(super) struct GraphConfig {
    #[arg(long, env = "HASH_SERVICE_SECRET", hide_env_values = true)]
    pub secret: Pin<Box<Secret<str>>>,
}

#[derive(Parser)]
pub(super) struct PostgresCatalog {
    #[arg(long, env = "PGHOST", value_parser = clap::builder::NonEmptyStringValueParser::new())]
    pub host: String,
    #[arg(long, env = "PGDATABASE", value_parser = clap::builder::NonEmptyStringValueParser::new())]
    pub database: String,
}

// Snapshot reads use libpq authentication (including .pgpass); the writer lock needs more settings.
#[derive(Parser)]
pub(super) struct PostgresConfig {
    #[command(flatten)]
    pub catalog: PostgresCatalog,
    #[arg(long, env = "PGUSER")]
    pub user: String,
    #[arg(long, env = "PGPASSWORD", hide_env_values = true)]
    pub password: Pin<Box<Secret<str>>>,
    #[arg(long, env = "PGPORT", default_value_t = 5432)]
    pub port: u16,
    #[arg(long, env = "PGSSLMODE")]
    pub ssl_mode: String,
    #[arg(long, env = "PGSSLROOTCERT")]
    pub root_cert: Option<std::path::PathBuf>,
}

#[derive(Parser)]
struct StorageConfig {
    #[arg(long, env = "DBT_ENV_SECRET_S3_KEY", hide_env_values = true)]
    access_key: Option<Pin<Box<Secret<str>>>>,
    #[arg(long, env = "DBT_ENV_SECRET_S3_SECRET", hide_env_values = true)]
    secret_key: Option<Pin<Box<Secret<str>>>>,
    #[arg(long, env = "HASH_MINIO_ENDPOINT")]
    minio_endpoint: Option<String>,
    #[arg(long, env = "HASH_S3_ENDPOINT")]
    endpoint: Option<String>,
    #[arg(long, env = "HASH_S3_USE_SSL", value_parser = BoolishValueParser::new())]
    use_ssl: Option<bool>,
    #[arg(long, env = "AWS_REGION", default_value = "us-east-1")]
    region: String,
    #[arg(long, env = "HASH_S3_BUCKET", default_value = "hash-integrations")]
    bucket: String,
}

#[derive(Debug, derive_more::Display, derive_more::Error)]
pub(super) enum StorageError {
    #[display("invalid object storage settings")]
    Settings,
    #[display("set both DBT_ENV_SECRET_S3_KEY and DBT_ENV_SECRET_S3_SECRET for object storage")]
    Credentials,
    #[display("set HASH_S3_ENDPOINT or HASH_MINIO_ENDPOINT for object storage")]
    Endpoint,
    #[display("cannot load DuckDB httpfs")]
    Extension,
    #[display("cannot create temporary DuckDB S3 secret")]
    Secret,
}

pub(super) fn configure_storage(connection: &Connection) -> Result<(), Report<StorageError>> {
    let settings = from_env::<StorageConfig>().ok_or(StorageError::Settings)?;
    if settings.access_key.is_none() && settings.secret_key.is_none() {
        return Ok(());
    }
    let (Some(key), Some(secret)) = (&settings.access_key, &settings.secret_key) else {
        return Err(StorageError::Credentials.into());
    };
    ensure!(
        !key.is_empty() && !secret.is_empty(),
        StorageError::Credentials
    );
    let s3 = settings
        .endpoint
        .as_deref()
        .filter(|value| !value.is_empty());
    let endpoint = s3
        .or(settings.minio_endpoint.as_deref())
        .filter(|value| !value.is_empty())
        .ok_or(StorageError::Endpoint)?;
    let tls = settings.use_ssl.unwrap_or_else(|| s3.is_some());
    connection
        .execute_batch("LOAD httpfs")
        .change_context(StorageError::Extension)?;
    // Bind directly: neither SQL text nor a session variable should contain credentials.
    let created: bool = connection
        .query_row(
            "CREATE TEMPORARY SECRET hash_minio (
                TYPE s3, KEY_ID (?), SECRET (?), ENDPOINT (?), URL_STYLE 'path',
                USE_SSL (?), REGION (?), SCOPE (?)
            )",
            params![
                key.expose(),
                secret.expose(),
                endpoint,
                tls,
                settings.region,
                format!("s3://{}/", settings.bucket)
            ],
            |row| row.get(0),
        )
        .map_err(|_error| StorageError::Secret)?;
    ensure!(created, StorageError::Secret);
    Ok(())
}
