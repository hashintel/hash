use alloc::string::String;
use core::fmt::Write as _;

use base64::{display::Base64Display, engine::general_purpose::STANDARD};
use hash_crypto::{ed25519::Ed25519Signature, hmac::HmacSha256Tag};
use http::{HeaderName, HeaderValue};

use crate::{
    MessageId,
    message::{AsymmetricScheme, SymmetricScheme},
};

/// The header that carries the ID of a message.
pub const WEBHOOK_ID: HeaderName = HeaderName::from_static("webhook-id");

/// The header that carries when an attempt was sent, in seconds since the Unix epoch.
pub const WEBHOOK_TIMESTAMP: HeaderName = HeaderName::from_static("webhook-timestamp");

/// The header that carries the signatures of an attempt.
pub const WEBHOOK_SIGNATURE: HeaderName = HeaderName::from_static("webhook-signature");

impl From<&MessageId> for HeaderValue {
    fn from(id: &MessageId) -> Self {
        Self::from_str(id.as_str()).expect("a message ID should be visible ASCII")
    }
}

/// One signature of an attempt, of either scheme.
pub(crate) enum Signature {
    Symmetric(HmacSha256Tag<SymmetricScheme>),
    Asymmetric(Ed25519Signature<AsymmetricScheme>),
}

impl Signature {
    /// The version that names the scheme of the signature in `webhook-signature`.
    const fn version(&self) -> &'static str {
        match self {
            Self::Symmetric(_) => "v1",
            Self::Asymmetric(_) => "v2a",
        }
    }

    const fn as_bytes(&self) -> &[u8] {
        match self {
            Self::Symmetric(tag) => tag.as_bytes(),
            Self::Asymmetric(signature) => signature.as_bytes(),
        }
    }
}

/// The value of `webhook-signature` for `signatures`: each as its version, a `,` and its padded
/// standard base64, separated by spaces.
pub(crate) fn signature_value(signatures: impl IntoIterator<Item = Signature>) -> HeaderValue {
    let mut value = String::new();
    for signature in signatures {
        if !value.is_empty() {
            value.push(' ');
        }
        write!(
            value,
            "{},{}",
            signature.version(),
            Base64Display::new(signature.as_bytes(), &STANDARD)
        )
        .expect("writing to a `String` should not fail");
    }
    HeaderValue::try_from(value).expect("the signatures should be a valid header value")
}
