//! # Temporal Client
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![feature(
    // Language Features
    impl_trait_in_assoc_type,
)]

use core::fmt;
use std::process;

pub use self::{
    error::{ConnectionError, WorkflowError, WorkflowResultError},
    workflow::{WorkflowRun, WorkflowStart},
};

mod ai;
mod error;
mod workflow;

use error_stack::{Report, ResultExt as _};
use temporalio_client::{
    Client, ClientOptions, Connection, ConnectionOptions, NamespacedClient as _,
};
use url::Url;

pub struct TemporalClient {
    client: Client,
}

impl fmt::Debug for TemporalClient {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("TemporalClient")
            .field("namespace", &self.client.namespace())
            .field("identity", &self.client.identity())
            .finish()
    }
}

pub struct TemporalClientConfig {
    options: ConnectionOptions,
}

impl IntoFuture for TemporalClientConfig {
    type Output = Result<TemporalClient, Report<ConnectionError>>;

    type IntoFuture = impl Future<Output = Self::Output>;

    fn into_future(self) -> Self::IntoFuture {
        async move {
            let connection = Connection::connect(self.options)
                .await
                .change_context(ConnectionError)?;
            Ok(TemporalClient {
                client: Client::new(connection, ClientOptions::new("HASH").build())
                    .change_context(ConnectionError)?,
            })
        }
    }
}

/// Returns the client identity in Temporal's conventional `pid@hostname` format, falling back to
/// just the process ID if the hostname is unavailable.
fn client_identity() -> String {
    let pid = process::id();
    hostname::get().map_or_else(
        |_| pid.to_string(),
        |hostname| format!("{pid}@{}", hostname.to_string_lossy()),
    )
}

impl TemporalClientConfig {
    pub fn new(url: impl Into<Url>) -> Self {
        // The SDK's default-on DNS load balancing pins every resolved address as a separate
        // endpoint, including the ECS Service Connect IPv6 VIP that is unreachable in our
        // IPv4-only VPCs. Disabling it (`dns_load_balancing(None)`) restores hostname dialing
        // with address fallback.
        Self {
            options: ConnectionOptions::new(url)
                .client_name("HASH Temporal client")
                .client_version(env!("CARGO_PKG_VERSION"))
                .identity(client_identity())
                .dns_load_balancing(None)
                .build(),
        }
    }
}
