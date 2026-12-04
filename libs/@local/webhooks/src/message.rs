use alloc::{boxed::Box, format, string::String, vec::Vec};
use core::{fmt::Write as _, str::FromStr};

use hash_crypto::{digest::Sha256Digest, ed25519::Ed25519Purpose, hmac::HmacPurpose};
use http::HeaderMap;
use time::UtcDateTime;
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};
use uuid::Uuid;

use crate::{
    AsymmetricSignature,
    headers::{Signature, signed_headers},
};

/// The longest decimal form of an `i64`, sign included.
const MAX_TIMESTAMP_LENGTH: usize = 20;

/// Why a string is not a message ID or an endpoint ID.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum IdParseError {
    #[display("the ID is empty")]
    Empty,
    #[display("the ID has a byte that is not visible ASCII, or a `.`, at byte {position}")]
    Character {
        /// The offset of the first byte that is not allowed.
        position: usize,
    },
}

/// `id` as the text of an ID: not empty, and visible ASCII without a `.`.
fn parse_id(id: &str) -> Result<Box<str>, IdParseError> {
    if id.is_empty() {
        return Err(IdParseError::Empty);
    }
    if let Some(position) = id
        .bytes()
        .position(|byte| !byte.is_ascii_graphic() || byte == b'.')
    {
        return Err(IdParseError::Character { position });
    }
    Ok(Box::from(id))
}

/// The `webhook-id` of a message: visible ASCII without a `.`.
///
/// A receiver uses the ID to recognize a message it has already processed, so every attempt to
/// deliver a message carries its ID.
///
/// The signature covers `{id}.{timestamp}.{payload}`. With a `.` allowed in the ID, two messages
/// could sign the same bytes: the ID `a.1` with the timestamp 2 and the payload `p`, and the ID
/// `a` with the timestamp 1 and the payload `2.p`.
///
/// # Examples
///
/// ```
/// use core::assert_matches;
///
/// use hash_webhooks::{IdParseError, MessageId};
///
/// let id = "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk".parse::<MessageId>()?;
/// assert_eq!(id.as_str(), "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk");
///
/// assert_matches!(
///     "msg.1".parse::<MessageId>(),
///     Err(IdParseError::Character { position: 3 })
/// );
/// # Ok::<(), IdParseError>(())
/// ```
#[derive(Debug, Clone, PartialEq, Eq, derive_more::Display)]
pub struct MessageId(Box<str>);

impl MessageId {
    /// The ID `msg_<uuid>`.
    #[must_use]
    pub fn from_uuid(uuid: Uuid) -> Self {
        Self(format!("msg_{uuid}").into_boxed_str())
    }

    /// The ID as text.
    #[must_use]
    pub const fn as_str(&self) -> &str {
        &self.0
    }
}

impl FromStr for MessageId {
    type Err = IdParseError;

    fn from_str(id: &str) -> Result<Self, Self::Err> {
        parse_id(id).map(Self)
    }
}

/// The ID of the endpoint a message is delivered to: visible ASCII without a `.`.
///
/// An asymmetric signature covers it, so a message signed for one endpoint does not verify at
/// another that trusts the same public key. It is not sent with the message: the consumer gets it
/// together with the public key, and it never changes.
#[derive(Debug, Clone, PartialEq, Eq, derive_more::Display)]
pub struct EndpointId(Box<str>);

impl EndpointId {
    /// The ID of an endpoint that is an entity: its web ID and entity UUID joined by `~`.
    #[must_use]
    pub fn from_entity(web_id: WebId, entity_uuid: EntityUuid) -> Self {
        Self(format!("{}~{}", Uuid::from(web_id), Uuid::from(entity_uuid)).into_boxed_str())
    }

    /// The ID as text.
    #[must_use]
    pub const fn as_str(&self) -> &str {
        &self.0
    }
}

impl FromStr for EndpointId {
    type Err = IdParseError;

    fn from_str(id: &str) -> Result<Self, Self::Err> {
        parse_id(id).map(Self)
    }
}

/// One attempt to deliver a message to an endpoint: the IDs of the endpoint and of the message,
/// when the attempt is sent, and the body of the request.
///
/// The signature covers the timestamp in whole seconds, so the fraction of a second is dropped.
#[derive(Debug, Copy, Clone)]
pub struct WebhookMessage<'message> {
    /// The endpoint the message is delivered to.
    pub endpoint_id: &'message EndpointId,
    /// The ID of the message, the same on every attempt.
    pub id: &'message MessageId,
    /// When the attempt is sent. A receiver rejects an attempt whose timestamp is too far from its
    /// clock, so every attempt takes a new timestamp.
    pub timestamp: UtcDateTime,
    /// The body of the request, exactly as it is sent.
    pub payload: &'message [u8],
}

impl WebhookMessage<'_> {
    /// The SHA-256 of `{endpoint_id}.{id}.{timestamp}.{payload}`, which a `v2a` signature signs.
    ///
    /// A key that this process does not hold, such as one in a key management service, signs it
    /// with Ed25519, and [`headers`](Self::headers) takes the signature.
    #[must_use]
    pub fn asymmetric_digest(&self) -> [u8; 32] {
        self.signed_content().asymmetric_digest()
    }

    /// The `webhook-id`, `webhook-timestamp` and `webhook-signature` headers of this attempt, with
    /// `signature` made over [`asymmetric_digest`](Self::asymmetric_digest).
    ///
    /// [`SigningKeys::sign`](crate::SigningKeys::sign) gives the same headers for keys that this
    /// process holds.
    #[must_use]
    pub fn headers(&self, signature: AsymmetricSignature) -> HeaderMap {
        signed_headers(self, [Signature::Asymmetric(signature)])
    }

    /// The bytes that the signatures of this attempt cover.
    pub(crate) fn signed_content(&self) -> SignedContent {
        let endpoint_id = self.endpoint_id.as_str();
        let id = self.id.as_str();
        let timestamp = self.timestamp.unix_timestamp();

        let mut content = String::with_capacity(
            endpoint_id.len() + id.len() + MAX_TIMESTAMP_LENGTH + 3 + self.payload.len(),
        );
        write!(content, "{endpoint_id}.{id}.{timestamp}.")
            .expect("writing to a `String` should not fail");
        let mut bytes = content.into_bytes();
        bytes.extend_from_slice(self.payload);

        SignedContent {
            bytes,
            message_start: endpoint_id.len() + 1,
        }
    }
}

/// The bytes that the signatures of an attempt cover: `{endpoint_id}.{id}.{timestamp}.{payload}`.
///
/// A symmetric signature covers the part from `{id}` on, an asymmetric one the SHA-256 of all of
/// it.
pub(crate) struct SignedContent {
    bytes: Vec<u8>,
    message_start: usize,
}

impl SignedContent {
    fn asymmetric_digest(&self) -> [u8; 32] {
        Sha256Digest::of(&self.bytes).to_bytes()
    }
}

/// The purpose of the key that makes `v1` signatures.
pub(crate) struct SymmetricScheme;

impl HmacPurpose for SymmetricScheme {
    type Message = SignedContent;

    fn message(message: &SignedContent) -> impl AsRef<[u8]> {
        let (_, content) = message.bytes.split_at(message.message_start);
        content
    }
}

/// The purpose of the key that makes `v2a` signatures.
pub(crate) struct AsymmetricScheme;

impl Ed25519Purpose for AsymmetricScheme {
    type Message = SignedContent;

    fn message(message: &SignedContent) -> impl AsRef<[u8]> {
        message.asymmetric_digest()
    }
}

#[cfg(test)]
mod tests {
    use core::assert_matches;

    use rstest::rstest;

    use super::{EndpointId, IdParseError, MessageId};

    #[test]
    fn parse_visible_ascii() {
        let id = "!#$%&'()*+,-/0123456789:;<=>?@AZ[\\]^_`az{|}~";

        assert_eq!(
            id.parse::<MessageId>()
                .expect("visible ASCII without a '.' should parse")
                .as_str(),
            id,
            "the ID should keep its text"
        );
    }

    #[test]
    fn parse_empty() {
        assert_matches!(
            "".parse::<MessageId>()
                .expect_err("an empty ID should not parse"),
            IdParseError::Empty
        );
    }

    #[rstest]
    #[case::dot("a.b", 1)]
    #[case::space("a b", 1)]
    #[case::tab("a\tb", 1)]
    #[case::non_ascii("ab\u{e9}", 2)]
    #[case::delete("\u{7f}", 0)]
    fn parse_other_bytes(#[case] id: &str, #[case] position: usize) {
        assert_matches!(
            id.parse::<MessageId>()
                .expect_err("the ID should not parse"),
            IdParseError::Character { position: found } if found == position,
            "{id:?} should not parse at the first byte that is not allowed"
        );
    }

    #[test]
    fn parse_endpoint_id() {
        let id = "0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4e~0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4f";

        assert_eq!(
            id.parse::<EndpointId>()
                .expect("a web ID and an entity UUID joined by `~` should parse")
                .as_str(),
            id
        );
        assert_matches!(
            "ep.1".parse::<EndpointId>(),
            Err(IdParseError::Character { position: 2 })
        );
    }
}
