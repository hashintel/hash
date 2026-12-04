//! Signs webhook deliveries as [Standard Webhooks] specifies.
//!
//! Two schemes sign a message:
//!
//! - `v1`: HMAC-SHA-256 under a [`SymmetricSecret`] that each endpoint is told.
//! - `v2a`: Ed25519 under an [`AsymmetricSecret`] that every endpoint of an environment shares.
//!   Consumers verify it with its [`PublicKey`] and the [`EndpointId`] they were given.
//!
//! [`SigningKeys`] signs a [`WebhookMessage`], one attempt to deliver a message, into the headers
//! of its request as an [`http::HeaderMap`]. It signs with the current key of the endpoint and,
//! while a key is rotated, the keys that the current one replaced. The caller adds the headers to a
//! request of its HTTP client, with the payload as the body.
//!
//! # Examples
//!
//! ```
//! use hash_webhooks::{
//!     AsymmetricKey, AsymmetricSecret, EndpointId, MessageId, SigningKey, SigningKeys,
//!     WEBHOOK_ID, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP, WebhookMessage,
//! };
//! use time::UtcDateTime;
//!
//! let secret = "whsk_4uKPjji/dhB8w6GW3YYDnIMYvXcdHrvH6lidTr4Z+EY="
//!     .parse::<AsymmetricSecret>()
//!     .expect("the secret should parse");
//! let keys = SigningKeys::new(SigningKey::from(AsymmetricKey::from(secret)));
//! let endpoint_id = "ep_2fVZdC8Kx9TR4ZoCqHWt3NnLgRb"
//!     .parse::<EndpointId>()
//!     .expect("the endpoint ID should parse");
//! let id = "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W"
//!     .parse::<MessageId>()
//!     .expect("the ID should parse");
//! let payload = br#"{"type":"contact.created","timestamp":"2022-11-03T20:26:10.344522Z","data":{"id":"1f81eb52-5198-4599-803e-771906343485"}}"#;
//!
//! let headers = keys.sign(&WebhookMessage {
//!     endpoint_id: &endpoint_id,
//!     id: &id,
//!     timestamp: UtcDateTime::from_unix_timestamp(1_674_087_231)
//!         .expect("the timestamp should be in range"),
//!     payload,
//! });
//!
//! assert_eq!(headers[WEBHOOK_ID], "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W");
//! assert_eq!(headers[WEBHOOK_TIMESTAMP], "1674087231");
//! assert_eq!(
//!     headers[WEBHOOK_SIGNATURE],
//!     "v2a,kG9XaxZjAEpKB8KeQQb5G1Xp73YH5Rf5gxoWe7cg1kYMiyspdtZXe9w+dAwKeOurAwxfqmlOG/QR4m9s37DzAg=="
//! );
//! ```
//!
//! [Standard Webhooks]: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod asymmetric;
mod headers;
mod keys;
mod message;
mod secret;
mod symmetric;

pub use self::{
    asymmetric::{AsymmetricKey, AsymmetricSecret, AsymmetricSignature, PublicKey},
    headers::{WEBHOOK_ID, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP},
    keys::{SigningKey, SigningKeys},
    message::{EndpointId, IdParseError, MessageId, WebhookMessage},
    secret::{SecretGenerationError, SecretParseError},
    symmetric::{SymmetricKey, SymmetricSecret},
};
