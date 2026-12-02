use alloc::{sync::Arc, vec::Vec};
use core::{fmt, time::Duration};
use std::time::{Instant, SystemTime};

use bytes::Bytes;
use error_stack::{Report, ResultExt as _};
use hash_webhooks::{EndpointId, MessageId, SigningKeys, WebhookMessage};
use http::{HeaderValue, header::CONTENT_TYPE};
use reqwest::{Certificate, Client, redirect::Policy};
use time::UtcDateTime;

use crate::{Attempt, Destinations, Outcome, WebhookUrl, destination::PublicResolver};

const USER_AGENT: &str = "HASH-Webhooks";
const JSON: HeaderValue = HeaderValue::from_static("application/json");

/// Why a [`WebhookSender`] could not be set up.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the webhook sender could not be set up")]
pub struct SenderError;

/// The certificates that a sender trusts.
#[derive(Debug, Clone)]
pub enum TrustedCertificates {
    /// The roots that the operating system trusts, checked by its verifier.
    Platform,
    /// Only these roots, for tests against a receiver with its own certificate.
    Only(Vec<Certificate>),
}

/// How a [`WebhookSender`] sends.
///
/// The default has a timeout of 15 seconds, within the 15 to 30 seconds that Standard Webhooks
/// recommends, a connect timeout of 5 seconds, public destinations only, and the roots of the
/// platform.
#[derive(Debug, Clone)]
pub struct SenderConfig {
    /// How long an attempt may take, connecting included, until the response's status and headers
    /// arrive.
    pub timeout: Duration,
    /// How long resolving an endpoint's name, connecting to it and the TLS handshake may take.
    pub connect_timeout: Duration,
    pub destinations: Destinations,
    pub certificates: TrustedCertificates,
}

impl Default for SenderConfig {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(15),
            connect_timeout: Duration::from_secs(5),
            destinations: Destinations::Public,
            certificates: TrustedCertificates::Platform,
        }
    }
}

/// The endpoint that a message is sent to: its ID, its URL, and the keys that sign its messages.
#[derive(Debug)]
pub struct Endpoint {
    pub id: EndpointId,
    pub url: WebhookUrl,
    pub keys: SigningKeys,
}

/// A message to send: its ID, the same on every attempt, and its JSON payload, exactly as it is
/// sent.
///
/// `Debug` shows the length of the payload, not its contents.
#[derive(Clone)]
pub struct Message {
    pub id: MessageId,
    pub payload: Bytes,
}

impl fmt::Debug for Message {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("Message")
            .field("id", &self.id)
            .field("payload_length", &self.payload.len())
            .finish()
    }
}

/// Sends messages to webhook endpoints, one attempt per call.
///
/// One sender serves every endpoint, so build one and share it. It does not follow redirects,
/// ignores proxies from the environment, and sends over HTTPS only.
#[derive(Debug)]
pub struct WebhookSender {
    client: Client,
    destinations: Destinations,
}

impl WebhookSender {
    /// A sender that sends as `config` says.
    ///
    /// # Errors
    ///
    /// Returns [`SenderError`] if a timeout is zero, if `config` trusts an empty list of
    /// certificates, or if the HTTP client cannot be set up, such as when a certificate is not
    /// valid. Each of these would fail every attempt.
    pub fn new(config: SenderConfig) -> Result<Self, Report<SenderError>> {
        if config.timeout.is_zero() {
            return Err(Report::new(SenderError).attach("the timeout is zero"));
        }
        if config.connect_timeout.is_zero() {
            return Err(Report::new(SenderError).attach("the connect timeout is zero"));
        }

        let mut builder = Client::builder()
            .redirect(Policy::none())
            .no_proxy()
            .https_only(true)
            .timeout(config.timeout)
            .connect_timeout(config.connect_timeout)
            .user_agent(USER_AGENT);
        if config.destinations == Destinations::Public {
            builder = builder.dns_resolver(Arc::new(PublicResolver));
        }
        if let TrustedCertificates::Only(certificates) = config.certificates {
            if certificates.is_empty() {
                return Err(Report::new(SenderError).attach("no certificate is trusted"));
            }
            builder = builder.tls_certs_only(certificates);
        }

        Ok(Self {
            client: builder.build().change_context(SenderError)?,
            destinations: config.destinations,
        })
    }

    /// Signs `message` for `endpoint` and sends it, once.
    ///
    /// Every failure is an [`Outcome`]. If the sender may not send to the address of the
    /// endpoint's URL, the outcome is [`Outcome::DestinationRefused`], and nothing is sent.
    #[tracing::instrument(
        level = "debug",
        skip_all,
        fields(endpoint_id = %endpoint.id, message_id = %message.id),
    )]
    pub async fn send(&self, endpoint: &Endpoint, message: &Message) -> Attempt {
        let timestamp = UtcDateTime::now();
        let started = Instant::now();

        let outcome = if self.destinations.permits(&endpoint.url) {
            self.post(endpoint, message, timestamp).await
        } else {
            Outcome::DestinationRefused
        };

        Attempt {
            timestamp,
            duration: started.elapsed(),
            outcome,
        }
    }

    async fn post(
        &self,
        endpoint: &Endpoint,
        message: &Message,
        timestamp: UtcDateTime,
    ) -> Outcome {
        let headers = endpoint.keys.sign(&WebhookMessage {
            endpoint_id: &endpoint.id,
            id: &message.id,
            timestamp,
            payload: &message.payload,
        });

        let response = self
            .client
            .post(endpoint.url.as_url().clone())
            .headers(headers)
            .header(CONTENT_TYPE, JSON)
            .body(message.payload.clone())
            .send()
            .await;

        match response {
            Ok(response) => {
                Outcome::of_response(response.status(), response.headers(), SystemTime::now())
            }
            Err(error) => {
                // The error's `Display` holds the whole URL, whose path or query can hold a token,
                // and leaves out the cause, so it is logged without the URL and with `Debug`.
                let error = error.without_url();
                let outcome = Outcome::of_error(&error);
                tracing::debug!(
                    ?error,
                    ?outcome,
                    "the attempt failed before a response arrived"
                );
                outcome
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;
    use core::time::Duration;

    use rstest::rstest;

    use super::{SenderConfig, TrustedCertificates, WebhookSender};

    #[rstest]
    #[case::zero_timeout(SenderConfig { timeout: Duration::ZERO, ..SenderConfig::default() })]
    #[case::zero_connect_timeout(SenderConfig {
        connect_timeout: Duration::ZERO,
        ..SenderConfig::default()
    })]
    #[case::no_certificates(SenderConfig {
        certificates: TrustedCertificates::Only(Vec::new()),
        ..SenderConfig::default()
    })]
    fn new_rejects_config_that_fails_every_attempt(#[case] config: SenderConfig) {
        let _report = WebhookSender::new(config)
            .expect_err("a config that fails every attempt should be rejected");
    }
}
