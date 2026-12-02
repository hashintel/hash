//! Signs webhook deliveries as [Standard Webhooks] specifies.
//!
//! A [`SigningSecret`] is the secret an endpoint is told, and a [`SigningKey`] is made from it.
//! [`SigningKeys`] signs a [`WebhookMessage`], one attempt to deliver a message, into the headers
//! of its request as an [`http::HeaderMap`]. It signs with the current key of the endpoint and,
//! while its secret is rotated, the keys that the current one replaced. The caller adds the headers
//! to a request of its HTTP client, with the payload as the body.
//!
//! # Examples
//!
//! ```
//! use hash_webhooks::{
//!     MessageId, SigningKey, SigningKeys, SigningSecret, WEBHOOK_ID, WEBHOOK_SIGNATURE,
//!     WEBHOOK_TIMESTAMP, WebhookMessage,
//! };
//! use time::UtcDateTime;
//!
//! let secret = "whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD"
//!     .parse::<SigningSecret>()
//!     .expect("the secret should parse");
//! let keys = SigningKeys::new(SigningKey::from(secret));
//! let id = "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk"
//!     .parse::<MessageId>()
//!     .expect("the ID should parse");
//! let payload = br#"{"email":"test@example.com","username":"test_user"}"#;
//!
//! let headers = keys.sign(&WebhookMessage {
//!     id: &id,
//!     timestamp: UtcDateTime::from_unix_timestamp(1_649_367_553)
//!         .expect("the timestamp should be in range"),
//!     payload,
//! });
//!
//! assert_eq!(headers[WEBHOOK_ID], "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk");
//! assert_eq!(headers[WEBHOOK_TIMESTAMP], "1649367553");
//! assert_eq!(
//!     headers[WEBHOOK_SIGNATURE],
//!     "v1,tZ1I4/hDygAJgO5TYxiSd6Sd0kDW6hPenDe+bTa3Kkw="
//! );
//! ```
//!
//! [Standard Webhooks]: https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod headers;
mod key;
mod message;

pub use self::{
    headers::{WEBHOOK_ID, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP},
    key::{
        SigningKey, SigningKeys, SigningSecret, SigningSecretGenerationError,
        SigningSecretParseError,
    },
    message::{MessageId, MessageIdParseError, WebhookMessage},
};
