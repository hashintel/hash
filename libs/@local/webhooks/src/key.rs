//! The secret of a webhook endpoint and the key that signs its messages.
//!
//! A secret reads `whsec_<base64>`, where `<base64>` is 24 to 64 random bytes as padded standard
//! base64.
//!
//! [`SigningSecret`] holds the secret, [`SigningKey`] only the HMAC-SHA-256 key made from it.

use alloc::{boxed::Box, string::String, vec::Vec};
use core::{
    iter,
    ops::RangeInclusive,
    pin::{Pin, pin},
    str::{self, FromStr},
};

use base64::{
    DecodeError, DecodeSliceError, Engine as _, encoded_len, engine::general_purpose::STANDARD,
};
use error_stack::{Report, ResultExt as _};
use hash_crypto::{Secret, hmac::HmacSha256Key};
use http::{HeaderMap, HeaderValue};

use crate::{
    WEBHOOK_ID, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP, WebhookMessage, headers::signature_value,
    message::SignedContent,
};

const PREFIX: &str = "whsec_";
const MIN_SECRET_LENGTH: usize = 24;
const MAX_SECRET_LENGTH: usize = 64;
const SECRET_LENGTH: RangeInclusive<usize> = MIN_SECRET_LENGTH..=MAX_SECRET_LENGTH;
const GENERATED_SECRET_LENGTH: usize = 32;
const MIN_ENCODED_SECRET_LENGTH: usize = encoded_length(MIN_SECRET_LENGTH);
const MAX_ENCODED_SECRET_LENGTH: usize = encoded_length(MAX_SECRET_LENGTH);
const ENCODED_SECRET_LENGTH: RangeInclusive<usize> =
    MIN_ENCODED_SECRET_LENGTH..=MAX_ENCODED_SECRET_LENGTH;
const MAX_TEXT_LENGTH: usize = PREFIX.len() + MAX_ENCODED_SECRET_LENGTH;
/// The buffer that a secret of [`ENCODED_SECRET_LENGTH`] digits decodes into: base64 decodes four
/// digits into three bytes, before the padding is taken off.
const DECODED_BUFFER_LENGTH: usize = MAX_ENCODED_SECRET_LENGTH.div_ceil(4) * 3;

/// The number of digits of `length` bytes as padded base64.
const fn encoded_length(length: usize) -> usize {
    match encoded_len(length, true) {
        Some(length) => length,
        None => unreachable!(),
    }
}

/// Why a string is not a signing secret.
///
/// None of the variants carries a character of the secret.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum SigningSecretParseError {
    #[display("the signing secret does not start with `{PREFIX}`")]
    Prefix,
    #[display(
        "the signing secret does not have {MIN_ENCODED_SECRET_LENGTH} to \
         {MAX_ENCODED_SECRET_LENGTH} characters after `{PREFIX}`"
    )]
    EncodedLength,
    #[display(
        "the signing secret has a character that is not padded standard base64 at byte {position}"
    )]
    Character {
        /// The offset of the character in the signing secret, `whsec_` included.
        position: usize,
    },
    #[display("the signing secret is not padded standard base64")]
    Padding,
    #[display("the signing secret is not {MIN_SECRET_LENGTH} to {MAX_SECRET_LENGTH} bytes long")]
    Length,
}

impl SigningSecretParseError {
    /// The error for decoding the base64 of a secret.
    ///
    /// The character that `error` names is left out, because it is a character of the secret.
    const fn from_decode(error: &DecodeSliceError) -> Self {
        match error {
            DecodeSliceError::DecodeError(
                DecodeError::InvalidByte(offset, _) | DecodeError::InvalidLastSymbol(offset, _),
            ) => Self::Character {
                position: PREFIX.len() + *offset,
            },
            DecodeSliceError::DecodeError(
                DecodeError::InvalidLength(_) | DecodeError::InvalidPadding,
            ) => Self::Padding,
            DecodeSliceError::OutputSliceTooSmall => Self::Length,
        }
    }
}

/// Why no signing secret could be generated.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the signing secret could not be generated")]
pub struct SigningSecretGenerationError;

/// The secret of a webhook endpoint, which the endpoint verifies the signatures of its messages
/// with.
///
/// `Debug` leaves out the secret.
///
/// # Examples
///
/// ```
/// use hash_webhooks::{SigningKey, SigningSecret};
///
/// let secret = SigningSecret::generate()?;
/// let exposed = secret.to_secret();
/// let parsed = exposed
///     .expose()
///     .parse::<SigningSecret>()
///     .expect("the secret should parse");
/// let key = SigningKey::from(&parsed);
/// # Ok::<(), error_stack::Report<hash_webhooks::SigningSecretGenerationError>>(())
/// ```
#[derive(Debug)]
pub struct SigningSecret {
    secret: Pin<Box<Secret<[u8]>>>,
}

impl SigningSecret {
    /// Generates a secret of 32 random bytes.
    ///
    /// # Errors
    ///
    /// Returns [`SigningSecretGenerationError`] if the random number generator fails.
    pub fn generate() -> Result<Self, Report<SigningSecretGenerationError>> {
        let mut secret = Secret::zeroed_slice(GENERATED_SECRET_LENGTH);
        secret
            .as_mut()
            .fill_random()
            .change_context(SigningSecretGenerationError)?;

        Ok(Self { secret })
    }

    /// The complete secret as the endpoint is told it, `whsec_` included.
    #[must_use]
    #[expect(
        clippy::missing_panics_doc,
        reason = "the buffer holds the text of the longest secret, and base64 is ASCII"
    )]
    pub fn to_secret(&self) -> Pin<Box<Secret<str>>> {
        // Encoding into a `String` goes through a buffer on the stack that is not zeroed, so the
        // text is put together in a secret instead.
        let mut text = pin!(Secret::<[u8; MAX_TEXT_LENGTH]>::zeroed());
        let (prefix, encoded) = text.as_mut().expose_mut().split_at_mut(PREFIX.len());
        prefix.copy_from_slice(PREFIX.as_bytes());
        let length = PREFIX.len()
            + STANDARD
                .encode_slice(self.secret.expose(), encoded)
                .expect("the buffer should hold the text of a secret of at most 64 bytes");

        let (text, _) = text.expose().split_at(length);
        Secret::from_string(String::from(
            str::from_utf8(text).expect("padded standard base64 should be ASCII"),
        ))
    }
}

impl FromStr for SigningSecret {
    type Err = SigningSecretParseError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let encoded = text
            .strip_prefix(PREFIX)
            .ok_or(SigningSecretParseError::Prefix)?;
        if !ENCODED_SECRET_LENGTH.contains(&encoded.len()) {
            return Err(SigningSecretParseError::EncodedLength);
        }

        let mut decoded = pin!(Secret::<[u8; DECODED_BUFFER_LENGTH]>::zeroed());
        let length = STANDARD
            .decode_slice(encoded, decoded.as_mut().expose_mut())
            .map_err(|error| SigningSecretParseError::from_decode(&error))?;
        if !SECRET_LENGTH.contains(&length) {
            return Err(SigningSecretParseError::Length);
        }

        let (bytes, _) = decoded.expose().split_at(length);
        let mut secret = Secret::zeroed_slice(length);
        secret.as_mut().expose_mut().copy_from_slice(bytes);

        Ok(Self { secret })
    }
}

/// The HMAC-SHA-256 key made from a [`SigningSecret`].
///
/// `Debug` leaves out the key.
#[derive(Debug)]
pub struct SigningKey {
    key: HmacSha256Key<SignedContent>,
}

impl From<&SigningSecret> for SigningKey {
    fn from(secret: &SigningSecret) -> Self {
        Self {
            key: HmacSha256Key::from_secret(&secret.secret),
        }
    }
}

impl From<SigningSecret> for SigningKey {
    fn from(secret: SigningSecret) -> Self {
        Self::from(&secret)
    }
}

/// The keys that sign the messages to an endpoint: its current key and, while its secret is
/// rotated, the keys that the current one replaced.
///
/// Every key adds a signature to `webhook-signature`, the current key's first. A consumer that
/// still holds a replaced secret keeps verifying messages until it moves to the current one.
#[derive(Debug)]
pub struct SigningKeys {
    current: SigningKey,
    previous: Vec<SigningKey>,
}

impl SigningKeys {
    /// The keys of an endpoint that signs with `current` alone.
    #[must_use]
    pub const fn new(current: SigningKey) -> Self {
        Self {
            current,
            previous: Vec::new(),
        }
    }

    /// Also signs with `previous`, a key that the current one replaced.
    ///
    /// Its signature follows those of the keys added before it.
    #[must_use]
    pub fn with_previous(mut self, previous: SigningKey) -> Self {
        self.previous.push(previous);
        self
    }

    /// The `webhook-id`, `webhook-timestamp` and `webhook-signature` headers of `message`.
    ///
    /// `HeaderMap::extend` adds them to the headers of a request, replacing those of an earlier
    /// attempt. The payload is copied once, into the content that is signed.
    #[must_use]
    pub fn sign(&self, message: &WebhookMessage<'_>) -> HeaderMap {
        let content = message.signed_content();
        let signatures = iter::once(&self.current)
            .chain(&self.previous)
            .map(|key| key.key.sign(&content));

        HeaderMap::from_iter([
            (WEBHOOK_ID, HeaderValue::from(message.id)),
            (
                WEBHOOK_TIMESTAMP,
                HeaderValue::from(message.timestamp.unix_timestamp()),
            ),
            (WEBHOOK_SIGNATURE, signature_value(signatures)),
        ])
    }
}

impl From<SigningKey> for SigningKeys {
    fn from(current: SigningKey) -> Self {
        Self::new(current)
    }
}

#[cfg(test)]
mod tests {
    use alloc::{format, string::String, vec};
    use core::assert_matches;

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use hash_crypto::Secret;
    use rstest::rstest;

    use super::{PREFIX, SigningKey, SigningSecret, SigningSecretParseError};

    /// A secret of fixed bytes.
    fn fixed_secret() -> SigningSecret {
        let mut secret = Secret::zeroed_slice(32);
        secret
            .as_mut()
            .expose_mut()
            .copy_from_slice(b"0123456789ABCDEFGHIJKLMNOPQRSTUV");
        SigningSecret { secret }
    }

    /// The text of a secret of `length` zero bytes.
    fn zeroes(length: usize) -> String {
        format!("{PREFIX}{}", STANDARD.encode(vec![0; length]))
    }

    /// Spec: the secret serialization, in "Signature scheme".
    #[test]
    fn to_secret_fixed_secret() {
        // Computed independently with Python's `base64` module.
        assert_eq!(
            fixed_secret().to_secret().expose(),
            "whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY=",
            "the secret should be its bytes as padded standard base64 after the prefix"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    fn parse_fixed_secret() {
        let parsed = "whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY="
            .parse::<SigningSecret>()
            .expect("the secret should parse");

        assert_eq!(
            parsed.secret.expose(),
            fixed_secret().secret.expose(),
            "the parsed secret should have the fixed bytes"
        );
    }

    /// Spec: treating the signing key as a secret, in "Signature scheme".
    #[test]
    fn debug_redacts_secret() {
        assert_eq!(
            format!("{:?}", fixed_secret()),
            "SigningSecret { secret: Secret { .. } }",
            "the debug output should leave out the secret"
        );
        assert_eq!(
            format!("{:?}", SigningKey::from(fixed_secret())),
            "SigningKey { key: HmacSha256Key { .. } }",
            "the debug output should leave out the key"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn parse_exposed() {
        let secret =
            SigningSecret::generate().expect("the random number generator should provide bytes");
        let parsed = secret
            .to_secret()
            .expose()
            .parse::<SigningSecret>()
            .expect("the secret should parse");

        assert_eq!(
            parsed.secret.expose(),
            secret.secret.expose(),
            "the parsed secret should be the generated secret"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn generate_distinct() {
        let first =
            SigningSecret::generate().expect("the random number generator should provide bytes");
        let second =
            SigningSecret::generate().expect("the random number generator should provide bytes");

        assert_ne!(
            first.secret.expose(),
            second.secret.expose(),
            "two secrets should have different bytes"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    fn parse_wrong_prefix() {
        let text = fixed_secret()
            .to_secret()
            .expose()
            .replacen("whsec", "whsex", 1);

        assert_matches!(
            text.parse::<SigningSecret>()
                .expect_err("a secret with another prefix should not parse"),
            SigningSecretParseError::Prefix,
            "the prefix should be checked first"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[rstest]
    #[case::shortest(24)]
    #[case::longest(64)]
    fn parse_length_in_range(#[case] length: usize) {
        let parsed = zeroes(length)
            .parse::<SigningSecret>()
            .expect("the secret should parse");

        assert_eq!(
            parsed.secret.len(),
            length,
            "the secret should keep its length"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[rstest]
    #[case::too_short(23)]
    #[case::too_long(65)]
    fn parse_length_out_of_range(#[case] length: usize) {
        assert_matches!(
            zeroes(length)
                .parse::<SigningSecret>()
                .expect_err("the secret should not parse"),
            SigningSecretParseError::Length,
            "a secret of {length} bytes should not parse"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[rstest]
    #[case::empty(zeroes(0))]
    #[case::far_too_long(zeroes(100))]
    // A 64-byte secret, read from a file with its line break.
    #[case::longest_with_line_break(format!("{}\n", zeroes(64)))]
    fn parse_encoded_length_out_of_range(#[case] text: String) {
        assert_matches!(
            text.parse::<SigningSecret>()
                .expect_err("the secret should not parse"),
            SigningSecretParseError::EncodedLength,
            "{text:?} should not have an encoded length in range"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[rstest]
    #[case::url_safe_alphabet("MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVV-=", 48)]
    // A 32-byte secret, read from a file with its line break.
    #[case::line_break("MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY=\n", 50)]
    fn parse_character(#[case] encoded: &str, #[case] position: usize) {
        assert_matches!(
            format!("{PREFIX}{encoded}")
                .parse::<SigningSecret>()
                .expect_err("the secret should not parse"),
            SigningSecretParseError::Character { position: found } if found == position,
            "{encoded:?} should not parse at the character that is not base64"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    fn parse_missing_padding() {
        assert_matches!(
            "whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY"
                .parse::<SigningSecret>()
                .expect_err("a secret without its padding should not parse"),
            SigningSecretParseError::Padding
        );
    }
}
