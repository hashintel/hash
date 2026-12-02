use alloc::{boxed::Box, string::String, vec::Vec};
use core::{fmt::Write as _, str::FromStr};

use hash_crypto::hmac::HmacPurpose;
use time::UtcDateTime;

/// The longest decimal form of an `i64`, sign included.
const MAX_TIMESTAMP_LENGTH: usize = 20;

/// Why a string is not a message ID.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum MessageIdParseError {
    #[display("the message ID is empty")]
    Empty,
    #[display("the message ID has a byte that is not visible ASCII, or a `.`, at byte {position}")]
    Character {
        /// The offset of the first byte that is not allowed.
        position: usize,
    },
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
/// use hash_webhooks::{MessageId, MessageIdParseError};
///
/// let id = "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk".parse::<MessageId>()?;
/// assert_eq!(id.as_str(), "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk");
///
/// assert_matches!(
///     "msg.1".parse::<MessageId>(),
///     Err(MessageIdParseError::Character { position: 3 })
/// );
/// # Ok::<(), MessageIdParseError>(())
/// ```
#[derive(Debug, Clone, PartialEq, Eq, Hash, derive_more::Display)]
pub struct MessageId(Box<str>);

impl MessageId {
    /// The ID as text.
    #[must_use]
    pub const fn as_str(&self) -> &str {
        &self.0
    }
}

impl FromStr for MessageId {
    type Err = MessageIdParseError;

    fn from_str(id: &str) -> Result<Self, Self::Err> {
        if id.is_empty() {
            return Err(MessageIdParseError::Empty);
        }
        if let Some(position) = id
            .bytes()
            .position(|byte| !byte.is_ascii_graphic() || byte == b'.')
        {
            return Err(MessageIdParseError::Character { position });
        }

        Ok(Self(Box::from(id)))
    }
}

impl AsRef<str> for MessageId {
    fn as_ref(&self) -> &str {
        self.as_str()
    }
}

/// One attempt to deliver a message: the ID of the message, when the attempt is sent, and the body
/// of the request.
///
/// The signature covers the timestamp in whole seconds, so the fraction of a second is dropped.
#[derive(Debug, Copy, Clone)]
pub struct WebhookMessage<'message> {
    /// The ID of the message, the same on every attempt.
    pub id: &'message MessageId,
    /// When the attempt is sent. A receiver rejects an attempt whose timestamp is too far from its
    /// clock, so every attempt takes a new timestamp.
    pub timestamp: UtcDateTime,
    /// The body of the request, exactly as it is sent.
    pub payload: &'message [u8],
}

impl WebhookMessage<'_> {
    /// The bytes that the signature of this attempt covers.
    pub(crate) fn signed_content(&self) -> SignedContent {
        let id = self.id.as_str();
        let timestamp = self.timestamp.unix_timestamp();

        let mut content =
            String::with_capacity(id.len() + MAX_TIMESTAMP_LENGTH + 2 + self.payload.len());
        write!(content, "{id}.{timestamp}.").expect("writing to a `String` should not fail");
        let mut content = content.into_bytes();
        content.extend_from_slice(self.payload);

        SignedContent(content)
    }
}

/// The bytes that a signature covers: `{id}.{timestamp}.{payload}`.
///
/// It is also the purpose of the key that signs it, so the key signs nothing else.
pub(crate) struct SignedContent(Vec<u8>);

impl HmacPurpose for SignedContent {
    type Message = Self;

    fn message(message: &Self) -> impl AsRef<[u8]> {
        &message.0
    }
}

#[cfg(test)]
mod tests {
    use core::assert_matches;

    use rstest::rstest;

    use super::{MessageId, MessageIdParseError};

    /// Spec: the unique identifier, in "Webhook metadata" and "Webhook headers".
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

    /// Spec: the unique identifier, in "Webhook metadata".
    #[test]
    fn parse_empty() {
        assert_matches!(
            "".parse::<MessageId>()
                .expect_err("an empty ID should not parse"),
            MessageIdParseError::Empty
        );
    }

    /// Spec: no `.` in the message ID, in "Signature scheme".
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
            MessageIdParseError::Character { position: found } if found == position,
            "{id:?} should not parse at the first byte that is not allowed"
        );
    }
}
