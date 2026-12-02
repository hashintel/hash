//! Symmetric signatures, `v1`: HMAC-SHA-256 under a secret that the endpoint is told.
//!
//! A secret reads `whsec_<base64>`, where `<base64>` is 24 to 64 random bytes as padded standard
//! base64.

use alloc::boxed::Box;
use core::{pin::Pin, str::FromStr};

use error_stack::Report;
use hash_crypto::{Secret, hmac::HmacSha256Key};

use crate::{
    SecretGenerationError, SecretParseError,
    headers::Signature,
    message::{SignedContent, SymmetricScheme},
    secret::{SecretBytes, SecretFormat},
};

const FORMAT: SecretFormat = SecretFormat::new("whsec_", 24, 64);

/// The secret of a webhook endpoint, which the endpoint verifies `v1` signatures with.
///
/// `Debug` leaves out the secret.
///
/// # Examples
///
/// ```
/// use hash_webhooks::{SymmetricKey, SymmetricSecret};
///
/// let secret = SymmetricSecret::generate()?;
/// let exposed = secret.to_secret();
/// let parsed = exposed
///     .expose()
///     .parse::<SymmetricSecret>()
///     .expect("the secret should parse");
/// let key = SymmetricKey::from(&parsed);
/// # Ok::<(), error_stack::Report<hash_webhooks::SecretGenerationError>>(())
/// ```
#[derive(Debug)]
pub struct SymmetricSecret {
    secret: SecretBytes,
}

impl SymmetricSecret {
    /// Generates a secret of 32 random bytes.
    ///
    /// # Errors
    ///
    /// Returns [`SecretGenerationError`] if the random number generator fails.
    pub fn generate() -> Result<Self, Report<SecretGenerationError>> {
        SecretFormat::generate().map(|secret| Self { secret })
    }

    /// The complete secret as the endpoint is told it, `whsec_` included.
    #[must_use]
    pub fn to_secret(&self) -> Pin<Box<Secret<str>>> {
        FORMAT.to_text(&self.secret)
    }
}

impl FromStr for SymmetricSecret {
    type Err = SecretParseError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        FORMAT.parse(text).map(|secret| Self { secret })
    }
}

/// The HMAC-SHA-256 key made from a [`SymmetricSecret`].
///
/// `Debug` leaves out the key.
#[derive(Debug)]
pub struct SymmetricKey {
    key: HmacSha256Key<SymmetricScheme>,
}

impl SymmetricKey {
    pub(crate) fn sign(&self, content: &SignedContent) -> Signature {
        Signature::Symmetric(self.key.sign(content))
    }
}

impl From<&SymmetricSecret> for SymmetricKey {
    fn from(secret: &SymmetricSecret) -> Self {
        Self {
            key: HmacSha256Key::from_secret(&secret.secret),
        }
    }
}

impl From<SymmetricSecret> for SymmetricKey {
    fn from(secret: SymmetricSecret) -> Self {
        Self::from(&secret)
    }
}

#[cfg(test)]
mod tests {
    use alloc::format;
    use core::assert_matches;

    use hash_crypto::Secret;

    use super::{SymmetricKey, SymmetricSecret};
    use crate::SecretParseError;

    /// A secret of fixed bytes.
    fn fixed_secret() -> SymmetricSecret {
        let mut secret = Secret::zeroed_slice(32);
        secret
            .as_mut()
            .expose_mut()
            .copy_from_slice(b"0123456789ABCDEFGHIJKLMNOPQRSTUV");
        SymmetricSecret { secret }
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
            .parse::<SymmetricSecret>()
            .expect("the secret should parse");

        assert_eq!(
            parsed.secret.expose(),
            fixed_secret().secret.expose(),
            "the parsed secret should have the fixed bytes"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    fn parse_asymmetric_secret() {
        assert_matches!(
            "whsk_4uKPjji/dhB8w6GW3YYDnIMYvXcdHrvH6lidTr4Z+EY="
                .parse::<SymmetricSecret>()
                .expect_err("an asymmetric secret should not parse"),
            SecretParseError::Prefix { prefix: "whsec_" }
        );
    }

    /// Spec: treating the signing key as a secret, in "Signature scheme".
    #[test]
    fn debug_redacts_secret() {
        assert_eq!(
            format!("{:?}", fixed_secret()),
            "SymmetricSecret { secret: Secret { .. } }",
            "the debug output should leave out the secret"
        );
        assert_eq!(
            format!("{:?}", SymmetricKey::from(fixed_secret())),
            "SymmetricKey { key: HmacSha256Key { .. } }",
            "the debug output should leave out the key"
        );
    }

    /// Spec: the signing secret, in "Signature scheme".
    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn parse_exposed() {
        let secret =
            SymmetricSecret::generate().expect("the random number generator should provide bytes");
        let parsed = secret
            .to_secret()
            .expose()
            .parse::<SymmetricSecret>()
            .expect("the secret should parse");

        assert_eq!(
            parsed.secret.expose(),
            secret.secret.expose(),
            "the parsed secret should be the generated secret"
        );
    }
}
