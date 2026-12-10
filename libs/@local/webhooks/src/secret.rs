//! The text of a signing secret: a prefix that names its scheme, then its bytes as padded standard
//! base64.

use alloc::{boxed::Box, string::String};
use core::{
    fmt,
    pin::{Pin, pin},
    str,
};

use base64::{
    DecodeError, DecodeSliceError, Engine as _, encoded_len, engine::general_purpose::STANDARD,
};
use error_stack::{Report, ResultExt as _};
use hash_crypto::Secret;

/// The bytes of a secret, zeroed on drop.
pub(crate) type SecretBytes = Pin<Box<Secret<[u8]>>>;

/// The length of a generated secret in bytes, which both schemes allow.
const GENERATED_SECRET_LENGTH: usize = 32;
/// The longest secret of any scheme in bytes.
const MAX_SECRET_LENGTH: usize = 64;
/// The longest prefix of any scheme.
const MAX_PREFIX_LENGTH: usize = 6;
const MAX_ENCODED_SECRET_LENGTH: usize = encoded_length(MAX_SECRET_LENGTH);
const MAX_TEXT_LENGTH: usize = MAX_PREFIX_LENGTH + MAX_ENCODED_SECRET_LENGTH;
/// The buffer that the longest encoded secret decodes into: base64 decodes four digits into three
/// bytes, before the padding is taken off.
const DECODED_BUFFER_LENGTH: usize = MAX_ENCODED_SECRET_LENGTH.div_ceil(4) * 3;

/// The number of digits of `length` bytes as padded base64.
const fn encoded_length(length: usize) -> usize {
    match encoded_len(length, true) {
        Some(length) => length,
        None => unreachable!(),
    }
}

/// A length, or a range of lengths, as an error message names it.
struct Lengths {
    min: usize,
    max: usize,
}

impl fmt::Display for Lengths {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.min == self.max {
            write!(fmt, "{}", self.min)
        } else {
            write!(fmt, "{} to {}", self.min, self.max)
        }
    }
}

/// Why a string is not a signing secret.
///
/// None of the variants carries a character of the secret.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub enum SecretParseError {
    #[display("the signing secret does not start with `{prefix}`")]
    Prefix { prefix: &'static str },
    #[display(
        "the signing secret does not have {} characters after its prefix",
        Lengths { min: *min, max: *max }
    )]
    EncodedLength { min: usize, max: usize },
    #[display(
        "the signing secret has a character that is not padded standard base64 at byte {position}"
    )]
    Character {
        /// The offset of the character in the signing secret, its prefix included.
        position: usize,
    },
    #[display("the signing secret is not padded standard base64")]
    Padding,
    #[display("the signing secret is not {} bytes long", Lengths { min: *min, max: *max })]
    Length { min: usize, max: usize },
}

/// Why no signing secret could be generated.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the signing secret could not be generated")]
pub struct SecretGenerationError;

/// The text of the secrets of one scheme: its prefix, and the lengths in bytes it allows.
pub(crate) struct SecretFormat {
    prefix: &'static str,
    min_length: usize,
    max_length: usize,
}

impl SecretFormat {
    pub(crate) const fn new(prefix: &'static str, min_length: usize, max_length: usize) -> Self {
        assert!(
            prefix.len() <= MAX_PREFIX_LENGTH,
            "the prefix should fit the text buffer"
        );
        assert!(
            min_length <= GENERATED_SECRET_LENGTH && GENERATED_SECRET_LENGTH <= max_length,
            "the scheme should allow a generated secret"
        );
        assert!(
            max_length <= MAX_SECRET_LENGTH,
            "the longest secret should fit the buffers"
        );
        Self {
            prefix,
            min_length,
            max_length,
        }
    }

    /// A secret of 32 random bytes.
    pub(crate) fn generate() -> Result<SecretBytes, Report<SecretGenerationError>> {
        let mut secret = Secret::zeroed_slice(GENERATED_SECRET_LENGTH);
        secret
            .as_mut()
            .fill_random()
            .change_context(SecretGenerationError)?;
        Ok(secret)
    }

    /// The text of `secret`, its prefix included.
    pub(crate) fn to_text(&self, secret: &Secret<[u8]>) -> Pin<Box<Secret<str>>> {
        // Encoding into a `String` goes through a buffer on the stack that is not zeroed, so the
        // text is put together in a secret instead.
        let mut text = pin!(Secret::<[u8; MAX_TEXT_LENGTH]>::zeroed());
        let (prefix, encoded) = text.as_mut().expose_mut().split_at_mut(self.prefix.len());
        prefix.copy_from_slice(self.prefix.as_bytes());
        let length = self.prefix.len()
            + STANDARD
                .encode_slice(secret.expose(), encoded)
                .expect("the buffer should hold the text of the longest secret");

        let (text, _) = text.expose().split_at(length);
        Secret::from_string(String::from(
            str::from_utf8(text).expect("padded standard base64 should be ASCII"),
        ))
    }

    /// The bytes of the secret that `text` encodes.
    pub(crate) fn parse(&self, text: &str) -> Result<SecretBytes, SecretParseError> {
        let encoded = text
            .strip_prefix(self.prefix)
            .ok_or(SecretParseError::Prefix {
                prefix: self.prefix,
            })?;
        let (min, max) = (
            encoded_length(self.min_length),
            encoded_length(self.max_length),
        );
        if !(min..=max).contains(&encoded.len()) {
            return Err(SecretParseError::EncodedLength { min, max });
        }

        let mut decoded = pin!(Secret::<[u8; DECODED_BUFFER_LENGTH]>::zeroed());
        let length = STANDARD
            .decode_slice(encoded, decoded.as_mut().expose_mut())
            .map_err(|error| self.decode_error(&error))?;
        if !(self.min_length..=self.max_length).contains(&length) {
            return Err(self.length_error());
        }

        let (bytes, _) = decoded.expose().split_at(length);
        let mut secret = Secret::zeroed_slice(length);
        secret.as_mut().expose_mut().copy_from_slice(bytes);
        Ok(secret)
    }

    const fn length_error(&self) -> SecretParseError {
        SecretParseError::Length {
            min: self.min_length,
            max: self.max_length,
        }
    }

    /// The error for decoding the base64 of a secret.
    ///
    /// The character that `error` names is left out, because it is a character of the secret.
    const fn decode_error(&self, error: &DecodeSliceError) -> SecretParseError {
        match error {
            DecodeSliceError::DecodeError(
                DecodeError::InvalidByte(offset, _) | DecodeError::InvalidLastSymbol(offset, _),
            ) => SecretParseError::Character {
                position: self.prefix.len() + *offset,
            },
            DecodeSliceError::DecodeError(
                DecodeError::InvalidLength(_) | DecodeError::InvalidPadding,
            ) => SecretParseError::Padding,
            DecodeSliceError::OutputSliceTooSmall => self.length_error(),
        }
    }
}

#[cfg(test)]
mod tests {
    use alloc::{format, string::String, vec};
    use core::assert_matches;

    use base64::{Engine as _, engine::general_purpose::STANDARD};
    use rstest::rstest;

    use super::{SecretFormat, SecretParseError};

    const RANGE: SecretFormat = SecretFormat::new("whsec_", 24, 64);
    const EXACT: SecretFormat = SecretFormat::new("whsk_", 32, 32);

    /// The text of a secret of `length` zero bytes.
    fn zeroes(prefix: &str, length: usize) -> String {
        format!("{prefix}{}", STANDARD.encode(vec![0; length]))
    }

    #[test]
    fn parse_wrong_prefix() {
        assert_matches!(
            RANGE
                .parse(&zeroes("whsk_", 32))
                .expect_err("a secret with another prefix should not parse"),
            SecretParseError::Prefix { prefix: "whsec_" },
            "the prefix should be checked first"
        );
    }

    #[rstest]
    #[case::shortest(&RANGE, 24)]
    #[case::longest(&RANGE, 64)]
    #[case::exact(&EXACT, 32)]
    fn parse_length_in_range(#[case] format: &SecretFormat, #[case] length: usize) {
        let secret = format
            .parse(&zeroes(format.prefix, length))
            .expect("the secret should parse");

        assert_eq!(secret.len(), length, "the secret should keep its length");
    }

    #[rstest]
    #[case::too_short(&RANGE, 23)]
    #[case::too_long(&RANGE, 65)]
    #[case::short_of_exact(&EXACT, 31)]
    #[case::long_of_exact(&EXACT, 33)]
    fn parse_length_out_of_range(#[case] format: &SecretFormat, #[case] length: usize) {
        assert_matches!(
            format
                .parse(&zeroes(format.prefix, length))
                .expect_err("the secret should not parse"),
            SecretParseError::Length { .. },
            "a secret of {length} bytes should not parse"
        );
    }

    #[rstest]
    #[case::empty(zeroes("whsec_", 0))]
    #[case::far_too_long(zeroes("whsec_", 100))]
    // A 64-byte secret, read from a file with its line break.
    #[case::longest_with_line_break(format!("{}\n", zeroes("whsec_", 64)))]
    fn parse_encoded_length_out_of_range(#[case] text: String) {
        assert_matches!(
            RANGE.parse(&text).expect_err("the secret should not parse"),
            SecretParseError::EncodedLength { min: 32, max: 88 },
            "{text:?} should not have an encoded length in range"
        );
    }

    #[rstest]
    #[case::url_safe_alphabet("MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVV-=", 48)]
    // A 32-byte secret, read from a file with its line break.
    #[case::line_break("MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY=\n", 50)]
    fn parse_character(#[case] encoded: &str, #[case] position: usize) {
        assert_matches!(
            RANGE
                .parse(&format!("whsec_{encoded}"))
                .expect_err("the secret should not parse"),
            SecretParseError::Character { position: found } if found == position,
            "{encoded:?} should not parse at the character that is not base64"
        );
    }

    #[test]
    fn parse_missing_padding() {
        assert_matches!(
            RANGE
                .parse("whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY")
                .expect_err("a secret without its padding should not parse"),
            SecretParseError::Padding
        );
    }

    #[test]
    fn length_error_names_lengths() {
        assert_eq!(
            format!("{}", RANGE.length_error()),
            "the signing secret is not 24 to 64 bytes long"
        );
        assert_eq!(
            format!("{}", EXACT.length_error()),
            "the signing secret is not 32 bytes long"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn generate_distinct() {
        let first =
            SecretFormat::generate().expect("the random number generator should provide bytes");
        let second =
            SecretFormat::generate().expect("the random number generator should provide bytes");

        assert_ne!(
            first.expose(),
            second.expose(),
            "two secrets should have different bytes"
        );
    }
}
