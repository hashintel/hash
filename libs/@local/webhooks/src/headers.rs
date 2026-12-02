use alloc::string::String;
use core::fmt::Write as _;

use base64::{display::Base64Display, engine::general_purpose::STANDARD};
use hash_crypto::hmac::HmacSha256Tag;
use http::{HeaderName, HeaderValue};

use crate::{MessageId, message::SignedContent};

/// The header that carries the ID of a message.
pub const WEBHOOK_ID: HeaderName = HeaderName::from_static("webhook-id");

/// The header that carries when an attempt was sent, in seconds since the Unix epoch.
pub const WEBHOOK_TIMESTAMP: HeaderName = HeaderName::from_static("webhook-timestamp");

/// The header that carries the signatures of an attempt.
pub const WEBHOOK_SIGNATURE: HeaderName = HeaderName::from_static("webhook-signature");

/// The version of a signature made with HMAC-SHA-256.
const SIGNATURE_VERSION: &str = "v1";

impl From<&MessageId> for HeaderValue {
    fn from(id: &MessageId) -> Self {
        Self::from_str(id.as_str()).expect("a message ID should be visible ASCII")
    }
}

/// The value of `webhook-signature` for the tags `signatures`: each as `v1,` and its padded
/// standard base64, separated by spaces.
pub(crate) fn signature_value(
    signatures: impl IntoIterator<Item = HmacSha256Tag<SignedContent>>,
) -> HeaderValue {
    let mut value = String::new();
    for signature in signatures {
        if !value.is_empty() {
            value.push(' ');
        }
        write!(
            value,
            "{SIGNATURE_VERSION},{}",
            Base64Display::new(signature.as_bytes(), &STANDARD)
        )
        .expect("writing to a `String` should not fail");
    }
    HeaderValue::try_from(value).expect("the signatures should be a valid header value")
}
