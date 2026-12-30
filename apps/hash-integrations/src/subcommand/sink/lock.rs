//! One writer for the entire destination, including administrative commands.
//! A local lock survives catalog detach. The shared lock is session-scoped, not
//! a transaction on a pooled `DuckLake` metadata connection.

use alloc::sync::Arc;
use core::time::Duration;
use std::{fs::File, path::Path};

use error_stack::{ResultExt as _, ensure};
use rustls::{
    ClientConfig, RootCertStore,
    crypto::aws_lc_rs,
    pki_types::{CertificateDer, pem::PemObject as _},
};
use tokio_postgres::{Client, Config, config::SslMode};
use tokio_postgres_rustls::MakeRustlsConnect;

use super::{Failure, Result};
use crate::subcommand::config::{self, PostgresConfig};

pub(super) struct Writer {
    _file: Option<File>,
    session: Option<Client>,
}

impl Writer {
    pub(super) async fn acquire(path: &Path) -> Result<Self> {
        if path != Path::new("postgres:") {
            let mut name = path
                .canonicalize()
                .change_context(Failure("catalog not found"))?
                .into_os_string();
            name.push(".sink.lock");
            let file = File::options()
                .create(true)
                .truncate(false)
                .write(true)
                .open(name)
                .change_context(Failure("cannot open sink lock"))?;
            file.try_lock()
                .change_context(Failure("sink writer already running"))?;
            return Ok(Self {
                _file: Some(file),
                session: None,
            });
        }
        let settings = config::from_env::<PostgresConfig>()
            .ok_or(Failure("missing or invalid PostgreSQL environment setting"))?;
        let mut config = Config::new();
        ensure!(
            !settings.catalog.host.contains(','),
            Failure("expected one catalog host and database")
        );
        config
            .host(&settings.catalog.host)
            .dbname(&settings.catalog.database)
            .user(&settings.user)
            .password(settings.password.expose())
            .port(settings.port)
            .connect_timeout(Duration::from_secs(10));
        let mut roots = RootCertStore::empty();
        match settings.ssl_mode.as_str() {
            "disable" => config.ssl_mode(SslMode::Disable),
            "verify-full" => {
                let error = Failure("invalid PGSSLROOTCERT");
                for cert in CertificateDer::pem_file_iter(settings.root_cert.as_ref().ok_or(error)?)
                    .change_context(error)?
                {
                    roots
                        .add(cert.change_context(error)?)
                        .change_context(error)?;
                }
                ensure!(!roots.is_empty(), error);
                config.ssl_mode(SslMode::Require)
            }
            _ => {
                return Err(Failure(
                    "use PGSSLMODE=verify-full or explicitly disable TLS in development",
                )
                .into());
            }
        };
        drop(settings);
        let tls = ClientConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .change_context(Failure("invalid TLS configuration"))?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let (client, connection) = config
            .connect(MakeRustlsConnect::new(tls))
            .await
            .change_context(Failure("cannot connect to catalog for writer lock"))?;
        tokio::spawn(async move {
            if connection.await.is_err() {
                tracing::error!("writer lock session disconnected");
            }
        });
        let locked: bool = client
            .query_one("SELECT pg_try_advisory_lock(1212240712, 1)", &[])
            .await
            .change_context(Failure("catalog writer lock unavailable"))?
            .get(0);
        ensure!(locked, Failure("sink writer already running"));
        Ok(Self {
            _file: None,
            session: Some(client),
        })
    }

    // Abort outstanding workers if the dedicated session dies mid-wave. Already
    // transmitted requests remain ambiguous and must be read back on restart.
    pub(super) async fn supervise(&self) -> Result<()> {
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            self.check().await?;
        }
    }

    pub(super) async fn check(&self) -> Result<()> {
        if let Some(session) = &self.session {
            let error = Failure("lost catalog writer session");
            tokio::time::timeout(Duration::from_secs(5), session.simple_query("SELECT 1"))
                .await
                .change_context(error)?
                .change_context(error)?;
        }
        Ok(())
    }
}
