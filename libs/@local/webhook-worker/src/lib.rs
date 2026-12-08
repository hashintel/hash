//! Consumes the `webhook.delivery` queue of `hash-queue` and sends each job as a signed webhook.
//!
//! A [`WebhookWorker`] makes one attempt per job. A job is done once it is delivered or its
//! endpoint is gone. Anything else fails the job, Vault failing included, and the queue retries it
//! after its next delay, or after the delay the endpoint asked for in `retry-after` but at least
//! the queue's first delay, and parks it once every retry is used. A job that no retry can fix is
//! parked at once: its URL is not a webhook URL, its change cannot be written as JSON, or its
//! secret is not a `whsec_` secret or not one of its subscription's. Every attempt of a job
//! carries the same message ID, derived from the job's ID, so the receiver can recognize a retry.
//!
//! The keys that sign live in Vault, as [`VaultSigner`] describes.
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod payload;
mod vault;

use alloc::vec::Vec;

use error_stack::Report;
use hash_queue::{
    Broker, Job, Queue as _, QueueError, Retry, queues::webhook_delivery::WebhookDelivery,
};
use hash_webhook_sender::{Endpoint, Message, Outcome, WebhookSender, WebhookUrl};
use hash_webhooks::{EndpointId, MessageId};

pub use self::vault::{Vault, VaultConfig, VaultError, VaultSignError, VaultSigner};

/// Why a job was not delivered.
///
/// The queue keeps the `Display` of a parked job's error, so it says what happened without the
/// URL.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum DeliveryError {
    #[display("the job's URL is not a webhook URL")]
    InvalidUrl,
    #[display("the change cannot be written as the body of a delivery")]
    Payload,
    #[display("the message could not be signed: {_0}")]
    Sign(#[error(not(source))] VaultSignError),
    #[display("the endpoint did not accept the delivery: {_0:?}")]
    Undelivered(#[error(not(source))] Outcome),
}

/// Sends the jobs of `webhook.delivery`.
#[derive(Debug)]
pub struct WebhookWorker {
    broker: Broker,
    sender: WebhookSender,
    vault: Vault,
}

impl WebhookWorker {
    #[must_use]
    pub const fn new(broker: Broker, sender: WebhookSender, vault: Vault) -> Self {
        Self {
            broker,
            sender,
            vault,
        }
    }

    /// Consumes `webhook.delivery` until the queue stops delivering jobs.
    ///
    /// # Errors
    ///
    /// Returns [`QueueError`] if the queue cannot be consumed or a job cannot be settled.
    pub async fn run(&self) -> Result<(), Report<QueueError>> {
        self.broker.consume(|jobs| self.deliver_all(jobs)).await
    }

    /// Delivers the jobs that the queue hands over, which is one at a time: the queue settles a
    /// batch as a whole, so a failure in a larger batch would send its delivered jobs again.
    async fn deliver_all(
        &self,
        jobs: Vec<Job<WebhookDelivery>>,
    ) -> Result<(), Report<DeliveryError>> {
        for job in jobs {
            let job_id = job.id;
            // The queue keeps only the top context of a failure, so the causes are logged here.
            self.deliver(job).await.inspect_err(|report| {
                tracing::warn!(%job_id, error = ?report, "the job was not delivered");
            })?;
        }
        Ok(())
    }

    #[tracing::instrument(level = "info", skip_all, fields(job_id = %job.id))]
    async fn deliver(&self, job: Job<WebhookDelivery>) -> Result<(), Report<DeliveryError>> {
        let delivery = job.payload;
        let subscription_id = delivery.subscription_id;
        let url = WebhookUrl::try_from(delivery.url).map_err(|error| {
            Report::new(error)
                .change_context(DeliveryError::InvalidUrl)
                .attach_opaque(Retry::Never)
        })?;
        let endpoint = Endpoint {
            id: EndpointId::from_entity(subscription_id.web_id, subscription_id.entity_uuid),
            url,
            signer: self
                .vault
                .signer(subscription_id, &delivery.signature_scheme)
                .map_err(sign_failure)?,
        };
        let message = Message {
            id: MessageId::from_uuid(job.id),
            payload: payload::to_bytes(&delivery.event).map_err(|report| {
                report
                    .change_context(DeliveryError::Payload)
                    .attach_opaque(Retry::Never)
            })?,
        };

        let attempt = self
            .sender
            .send(&endpoint, &message)
            .await
            .map_err(sign_failure)?;

        let retry = match &attempt.outcome {
            Outcome::Delivered { .. } => return Ok(()),
            Outcome::Gone => {
                tracing::warn!(
                    endpoint_id = %endpoint.id,
                    "the endpoint is gone, so its subscription should be disabled"
                );
                return Ok(());
            }
            Outcome::Throttled {
                retry_after: Some(delay),
                ..
            }
            | Outcome::Rejected {
                retry_after: Some(delay),
                ..
            } => {
                // `retry-after` only lengthens the wait, so an endpoint cannot make its retries
                // come sooner than the queue's first delay.
                let first_delay = WebhookDelivery::retry_delays()
                    .first()
                    .copied()
                    .unwrap_or_default();
                Retry::After((*delay).max(first_delay))
            }
            Outcome::Throttled {
                retry_after: None, ..
            }
            | Outcome::Rejected {
                retry_after: None, ..
            }
            | Outcome::TimedOut
            | Outcome::Unreachable { .. } => Retry::Backoff,
        };
        Err(Report::new(DeliveryError::Undelivered(attempt.outcome)).attach_opaque(retry))
    }
}

/// The failure of a job whose message could not be signed, with when the queue tries it again: a
/// secret that no retry can fix parks the job at once.
fn sign_failure(report: Report<VaultSignError>) -> Report<DeliveryError> {
    let error = *report.current_context();
    let retry = match error {
        VaultSignError::InvalidSecret
        | VaultSignError::ForeignSecret
        | VaultSignError::TooManySecrets
        | VaultSignError::LongSecretPath => Retry::Never,
        VaultSignError::ReadSecret | VaultSignError::MissingSecret | VaultSignError::Transit => {
            Retry::Backoff
        }
    };
    report
        .change_context(DeliveryError::Sign(error))
        .attach_opaque(retry)
}
