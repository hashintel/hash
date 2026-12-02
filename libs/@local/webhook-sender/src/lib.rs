//! Sends signed [Standard Webhooks] messages over HTTPS, one attempt per call.
//!
//! A [`WebhookSender`] signs a [`Message`] for an [`Endpoint`] with `hash-webhooks`, `POST`s it to
//! the endpoint's URL, and reports the [`Outcome`] of the [`Attempt`]. It never retries: Standard
//! Webhooks leaves retrying to the producer, and whether and when to try again, and what to do
//! about an endpoint that is gone, is up to the caller.
//!
//! A webhook URL comes from a user, so a sender with [`Destinations::Public`] refuses to send to
//! an address that is not on the public internet, whether the URL names it or a name resolves to
//! it.
//!
//! # Examples
//!
//! ```no_run
//! use bytes::Bytes;
//! use hash_webhook_sender::{Endpoint, Message, Outcome, SenderConfig, WebhookSender};
//! use hash_webhooks::{AsymmetricKey, AsymmetricSecret, SigningKey, SigningKeys};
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
//!     url: "https://example.com/hooks"
//!         .parse()
//!         .expect("the URL should be a webhook URL"),
//!     keys: SigningKeys::new(SigningKey::from(AsymmetricKey::from(secret))),
//! };
//! let message = Message {
//!     id: "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W"
//!         .parse()
//!         .expect("the message ID should parse"),
//!     payload: Bytes::from_static(br#"{"type":"entity.created"}"#),
//! };
//!
//! match sender.send(&endpoint, &message).await.outcome {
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
#![feature(ip)]

extern crate alloc;

mod destination;
mod outcome;
mod sender;
mod url;

pub use self::{
    destination::Destinations,
    outcome::{Attempt, MAX_RETRY_AFTER, Outcome},
    sender::{Endpoint, Message, SenderConfig, SenderError, TrustedCertificates, WebhookSender},
    url::{WebhookUrl, WebhookUrlParseError},
};
