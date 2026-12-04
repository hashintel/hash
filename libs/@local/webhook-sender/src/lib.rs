//! Sends signed [Standard Webhooks] messages over HTTPS, one attempt per call.
//!
//! A [`WebhookSender`] signs a [`Message`] with the [`Signer`] of an [`Endpoint`], `POST`s it to
//! the endpoint's URL, and reports the [`Outcome`] of the [`Attempt`]. It never retries: Standard
//! Webhooks leaves retrying to the producer, and whether and when to try again, and what to do
//! about an endpoint that is gone, is up to the caller.
//!
//! The sender sends to whichever address a webhook URL resolves to. A webhook URL comes from a
//! user, so the network the sender runs in has to keep it away from internal services.
//!
//! # Examples
//!
//! ```no_run
//! use bytes::Bytes;
//! use hash_webhook_sender::{
//!     Endpoint, Message, Outcome, SenderConfig, WebhookSender, WebhookUrl,
//! };
//! use hash_webhooks::{AsymmetricKey, AsymmetricSecret, SigningKey, SigningKeys};
//! use url::Url;
//!
//! # async fn deliver() {
//! let sender = WebhookSender::new(SenderConfig::default()).expect("the sender should be set up");
//! let secret = "whsk_4uKPjji/dhB8w6GW3YYDnIMYvXcdHrvH6lidTr4Z+EY="
//!     .parse::<AsymmetricSecret>()
//!     .expect("the secret should parse");
//! let endpoint = Endpoint {
//!     id: "0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4e~0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c50"
//!         .parse()
//!         .expect("the endpoint ID should parse"),
//!     url: WebhookUrl::try_from(
//!         Url::parse("https://example.com/hooks").expect("the URL should parse"),
//!     )
//!     .expect("the URL should be a webhook URL"),
//!     signer: SigningKeys::new(SigningKey::from(AsymmetricKey::from(secret))),
//! };
//! let message = Message {
//!     id: "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W"
//!         .parse()
//!         .expect("the message ID should parse"),
//!     payload: Bytes::from_static(br#"{"type":"entity.created"}"#),
//! };
//!
//! let attempt = sender
//!     .send(&endpoint, &message)
//!     .await
//!     .expect("keys in this process should sign");
//! match attempt.outcome {
//!     Outcome::Delivered { .. } => {}
//!     Outcome::Gone => { /* disable the endpoint */ }
//!     _ => { /* try again later */ }
//! }
//! # }
//! ```
//!
//! [Standard Webhooks]: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod outcome;
mod sender;
mod url;

pub use self::{
    outcome::{Attempt, MAX_RETRY_AFTER, Outcome},
    sender::{
        Endpoint, Message, SenderConfig, SenderError, Signer, TrustedCertificates, WebhookSender,
    },
    url::{WebhookUrl, WebhookUrlParseError},
};
