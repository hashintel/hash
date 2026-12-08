//! Consumes the `webhook.delivery` queue of `hash-queue` and sends each job as a signed webhook.
//!
//! A [`WebhookWorker`] makes one attempt per job. A job is done once it is delivered or its
//! endpoint is gone. Anything else fails the job, Vault failing included, and the queue retries it
//! after its next delay, or after the delay the endpoint asked for in `retry-after` within the
//! queue's first delay and [`MAX_RETRY_PAUSE`], and parks it once every retry is used. A job that
//! no retry can fix is parked at once: its URL is not a webhook URL, its change cannot be written
//! as JSON, or its secret is not a `whsec_` secret or not one of its subscription's. Every attempt
//! of a job carries the same message ID, derived from the job's ID, so the receiver can recognize
//! a retry.
//!
//! The relay checks a subscription and its permissions when it creates the job, and the job is not
//! checked again. Every attempt of a job therefore happens within a minute of that check. In the
//! worst case every attempt runs for [`ATTEMPT_TIMEOUT`], and every endpoint asks for the longest
//! pause, so each pause takes the longer of its queue delay and [`MAX_RETRY_PAUSE`]. With two
//! delays, that is two pauses of 10 seconds and three attempts of 10 seconds, 50 seconds in all.
//! Time a job waits in the queue for a free worker comes on top. A job that is not delivered by
//! then is parked.
//!
//! The keys that sign live in Vault, as [`VaultSigner`] describes.
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod payload;
mod vault;

use alloc::vec::Vec;
use core::time::Duration;

use error_stack::Report;
use hash_queue::{
    Broker, Job, Queue as _, QueueError, Retry, queues::webhook_delivery::WebhookDelivery,
};
use hash_webhook_sender::{Endpoint, Message, Outcome, WebhookSender, WebhookUrl};
use hash_webhooks::{EndpointId, MessageId};

pub use self::vault::{Vault, VaultConfig, VaultError, VaultSignError, VaultSigner};

/// How long an attempt may take. The worker's [`WebhookSender`] should be set up with it, so that
/// every attempt of a job happens within a minute of the relay's check.
pub const ATTEMPT_TIMEOUT: Duration = Duration::from_secs(10);

/// The longest pause before a retry that an endpoint's `retry-after` can ask for.
pub const MAX_RETRY_PAUSE: Duration = Duration::from_secs(10);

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
                // An endpoint cannot make its retries come sooner than the queue's first delay, or
                // later than the minute after the relay's check allows.
                let first_delay = WebhookDelivery::retry_delays()
                    .first()
                    .copied()
                    .unwrap_or_default();
                Retry::After((*delay).max(first_delay).min(MAX_RETRY_PAUSE))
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

#[cfg(test)]
mod tests {
    use core::time::Duration;

    use hash_queue::{Queue as _, queues::webhook_delivery::WebhookDelivery};

    use super::{ATTEMPT_TIMEOUT, MAX_RETRY_PAUSE};

    /// Fails when the queue's delays, the pause cap or the attempt timeout grow past the minute.
    #[test]
    fn every_attempt_within_a_minute_of_the_check() {
        let delays = WebhookDelivery::retry_delays();
        let pauses: Duration = delays
            .iter()
            .map(|delay| (*delay).max(MAX_RETRY_PAUSE))
            .sum();
        let attempts = u32::try_from(delays.len() + 1).expect("the attempts should fit `u32`");

        assert!(
            pauses + ATTEMPT_TIMEOUT * attempts < Duration::from_mins(1),
            "the pauses ({pauses:?}) and {attempts} attempts of {ATTEMPT_TIMEOUT:?} should take \
             less than a minute"
        );
    }
}
