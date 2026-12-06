//! Asymmetric signatures, `v2a`: Ed25519 over the SHA-256 of the signed content, under a key pair
//! that every endpoint of an environment shares.
//!
//! A secret key reads `whsk_<base64>` and a public key `whpk_<base64>`, where `<base64>` is the 32
//! bytes of the key as padded standard base64. The secret key is the Ed25519 seed. Only the public
//! key is given to consumers.

use alloc::boxed::Box;
use core::{
    fmt,
    pin::{Pin, pin},
    str::FromStr,
};

use base64::{display::Base64Display, engine::general_purpose::STANDARD};
use error_stack::Report;
use hash_crypto::{
    Secret,
    ed25519::{Ed25519PublicKey, Ed25519SigningKey},
};

use crate::{
    SecretGenerationError, SecretParseError,
    headers::Signature,
    message::{AsymmetricScheme, SignedContent},
    secret::{SecretBytes, SecretFormat},
};

const FORMAT: SecretFormat = SecretFormat::new("whsk_", 32, 32);
const PUBLIC_KEY_PREFIX: &str = "whpk_";

/// The secret key of an environment, which signs `v2a` signatures.
///
/// `Debug` leaves out the secret.
///
/// # Examples
///
/// ```
/// use hash_webhooks::{AsymmetricKey, AsymmetricSecret};
///
/// let secret = "whsk_4uKPjji/dhB8w6GW3YYDnIMYvXcdHrvH6lidTr4Z+EY="
///     .parse::<AsymmetricSecret>()
///     .expect("the secret should parse");
/// let key = AsymmetricKey::from(secret);
///
/// assert_eq!(
///     key.public_key().to_string(),
///     "whpk_uWKK13PfwqyOgrqT0OrWKcS2uVD7e89+oUKnkoPjx7w="
/// );
/// ```
#[derive(Debug)]
pub struct AsymmetricSecret {
    secret: SecretBytes,
}

impl AsymmetricSecret {
    /// Generates a secret key of 32 random bytes.
    ///
    /// # Errors
    ///
    /// Returns [`SecretGenerationError`] if the random number generator fails.
    pub fn generate() -> Result<Self, Report<SecretGenerationError>> {
        SecretFormat::generate().map(|secret| Self { secret })
    }

    /// The complete secret key, `whsk_` included.
    #[must_use]
    pub fn to_secret(&self) -> Pin<Box<Secret<str>>> {
        FORMAT.to_text(&self.secret)
    }
}

impl FromStr for AsymmetricSecret {
    type Err = SecretParseError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        FORMAT.parse(text).map(|secret| Self { secret })
    }
}

/// The Ed25519 key made from an [`AsymmetricSecret`].
///
/// `Debug` leaves out the key.
#[derive(Debug)]
pub struct AsymmetricKey {
    key: Ed25519SigningKey<AsymmetricScheme>,
}

impl AsymmetricKey {
    /// The public key that consumers verify the signatures of this key with.
    #[must_use]
    pub fn public_key(&self) -> PublicKey {
        PublicKey(self.key.public_key())
    }

    pub(crate) fn sign(&self, content: &SignedContent) -> Signature {
        Signature::Asymmetric(AsymmetricSignature(*self.key.sign(content).as_bytes()))
    }
}

impl From<AsymmetricSecret> for AsymmetricKey {
    fn from(secret: AsymmetricSecret) -> Self {
        let mut seed = pin!(Secret::<[u8; 32]>::zeroed());
        seed.as_mut()
            .expose_mut()
            .copy_from_slice(secret.secret.expose());
        Self {
            key: Ed25519SigningKey::from_secret(&seed),
        }
    }
}

/// The public key of an environment, which consumers verify `v2a` signatures with.
///
/// `Display` gives it as consumers are told it, `whpk_` included.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct PublicKey(Ed25519PublicKey);

impl PublicKey {
    /// The 32 bytes of the public key.
    #[must_use]
    pub const fn as_bytes(&self) -> &[u8; 32] {
        self.0.as_bytes()
    }
}

impl fmt::Display for PublicKey {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            fmt,
            "{PUBLIC_KEY_PREFIX}{}",
            Base64Display::new(self.0.as_bytes(), &STANDARD)
        )
    }
}

/// A `v2a` signature: Ed25519 over
/// [`WebhookMessage::asymmetric_digest`](crate::WebhookMessage::asymmetric_digest).
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct AsymmetricSignature([u8; 64]);

impl AsymmetricSignature {
    /// The 64 bytes of the signature.
    #[must_use]
    pub const fn as_bytes(&self) -> &[u8; 64] {
        &self.0
    }
}

impl From<[u8; 64]> for AsymmetricSignature {
    fn from(signature: [u8; 64]) -> Self {
        Self(signature)
    }
}

#[cfg(test)]
mod tests {
    use alloc::{format, string::ToString as _};
    use core::assert_matches;

    use super::{AsymmetricKey, AsymmetricSecret};
    use crate::SecretParseError;

    /// The example secret key of "Signature scheme".
    const SPEC_SECRET: &str = "whsk_4uKPjji/dhB8w6GW3YYDnIMYvXcdHrvH6lidTr4Z+EY=";

    fn spec_secret() -> AsymmetricSecret {
        SPEC_SECRET
            .parse::<AsymmetricSecret>()
            .expect("the secret should parse")
    }

    /// Spec: the secret serialization, in "Signature scheme".
    #[test]
    fn to_secret_spec_secret() {
        assert_eq!(spec_secret().to_secret().expose(), SPEC_SECRET);
    }

    /// Spec: the secret serialization, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn public_key_spec_secret() {
        assert_eq!(
            AsymmetricKey::from(spec_secret()).public_key().to_string(),
            "whpk_uWKK13PfwqyOgrqT0OrWKcS2uVD7e89+oUKnkoPjx7w=",
            "the public key should be the one of the spec's example"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    fn parse_symmetric_secret() {
        assert_matches!(
            "whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY="
                .parse::<AsymmetricSecret>()
                .expect_err("a symmetric secret should not parse"),
            SecretParseError::Prefix { prefix: "whsk_" }
        );
    }

    /// Spec: treating the signing key as a secret, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn debug_redacts_secret() {
        assert_eq!(
            format!("{:?}", spec_secret()),
            "AsymmetricSecret { secret: Secret { .. } }",
            "the debug output should leave out the secret"
        );
        assert_eq!(
            format!("{:?}", AsymmetricKey::from(spec_secret())),
            "AsymmetricKey { key: Ed25519SigningKey { .. } }",
            "the debug output should leave out the key"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn parse_exposed() {
        let secret =
            AsymmetricSecret::generate().expect("the random number generator should provide bytes");
        let parsed = secret
            .to_secret()
            .expose()
            .parse::<AsymmetricSecret>()
            .expect("the secret should parse");

        assert_eq!(
            parsed.secret.expose(),
            secret.secret.expose(),
            "the parsed secret should be the generated secret"
        );
    }
}
