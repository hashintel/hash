//! Signatures with Ed25519.

use core::{fmt, marker::PhantomData};

use aws_lc_rs::signature::{Ed25519KeyPair, KeyPair as _};

use crate::Secret;

const PUBLIC_KEY_LEN: usize = 32;
const SIGNATURE_LEN: usize = 64;

/// A purpose for which messages are signed with Ed25519.
///
/// [`Ed25519SigningKey`] and [`Ed25519Signature`] take the purpose as a type parameter, so a
/// signature of one purpose does not compile where another is expected.
///
/// # Examples
///
/// ```
/// use hash_crypto::ed25519::Ed25519Purpose;
///
/// struct Releases;
///
/// impl Ed25519Purpose for Releases {
///     type Message = [u8];
///
///     fn message(release: &[u8]) -> impl AsRef<[u8]> {
///         release
///     }
/// }
/// ```
pub trait Ed25519Purpose {
    /// The message a signature covers, such as a release or a webhook.
    type Message: ?Sized;

    /// The bytes of `message` that Ed25519 signs.
    ///
    /// Different messages have to give different bytes, or they get the same signature. Changing
    /// the encoding changes every signature.
    fn message(message: &Self::Message) -> impl AsRef<[u8]>;
}

/// An Ed25519 private key that signs the messages of the purpose `P`.
///
/// The private key lives in memory that AWS-LC owns and clears when the key is dropped.
///
/// # Examples
///
/// ```
/// use hash_crypto::{
///     Secret,
///     ed25519::{Ed25519Purpose, Ed25519SigningKey},
/// };
///
/// struct Releases;
///
/// impl Ed25519Purpose for Releases {
///     type Message = [u8];
///
///     fn message(release: &[u8]) -> impl AsRef<[u8]> {
///         release
///     }
/// }
///
/// let key = Ed25519SigningKey::<Releases>::from_secret(&*Secret::<[u8; 32]>::from_hex(
///     "ab".repeat(32),
/// )?);
///
/// assert!(key.sign(b"v1.0.0") == key.sign(b"v1.0.0"));
/// assert!(key.sign(b"v1.0.0") != key.sign(b"v1.0.1"));
/// # Ok::<(), error_stack::Report<hash_crypto::HexError>>(())
/// ```
pub struct Ed25519SigningKey<P> {
    key: Ed25519KeyPair,
    purpose: PhantomData<fn() -> P>,
}

impl<P: Ed25519Purpose> Ed25519SigningKey<P> {
    /// The key whose private key is the seed `seed`.
    ///
    /// # Panics
    ///
    /// Panics if AWS-LC cannot set up the key.
    #[must_use]
    pub fn from_secret(seed: &Secret<[u8; 32]>) -> Self {
        Self {
            key: Ed25519KeyPair::from_seed_unchecked(seed.expose())
                .expect("AWS-LC should accept a 32-byte seed"),
            purpose: PhantomData,
        }
    }

    /// The public key that verifies the signatures of this key.
    #[must_use]
    pub fn public_key(&self) -> Ed25519PublicKey {
        let mut public_key = [0; PUBLIC_KEY_LEN];
        public_key.copy_from_slice(self.key.public_key().as_ref());
        Ed25519PublicKey(public_key)
    }

    /// The signature of `message`.
    ///
    /// # Panics
    ///
    /// Panics if AWS-LC cannot sign.
    #[must_use]
    pub fn sign(&self, message: &P::Message) -> Ed25519Signature<P> {
        let mut signature = [0; SIGNATURE_LEN];
        signature.copy_from_slice(self.key.sign(P::message(message).as_ref()).as_ref());
        Ed25519Signature {
            signature,
            purpose: PhantomData,
        }
    }
}

impl<P> fmt::Debug for Ed25519SigningKey<P> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("Ed25519SigningKey")
            .finish_non_exhaustive()
    }
}

/// An Ed25519 public key, which anyone may hold to verify signatures.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct Ed25519PublicKey([u8; PUBLIC_KEY_LEN]);

impl Ed25519PublicKey {
    /// The bytes of the public key.
    #[must_use]
    pub const fn as_bytes(&self) -> &[u8; PUBLIC_KEY_LEN] {
        &self.0
    }
}

/// The Ed25519 signature of a message of the purpose `P`.
pub struct Ed25519Signature<P> {
    signature: [u8; SIGNATURE_LEN],
    purpose: PhantomData<fn() -> P>,
}

impl<P> Ed25519Signature<P> {
    /// The bytes of the signature, to encode it where the message is delivered.
    #[must_use]
    pub const fn as_bytes(&self) -> &[u8; SIGNATURE_LEN] {
        &self.signature
    }
}

impl<P> Clone for Ed25519Signature<P> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<P> Copy for Ed25519Signature<P> {}

impl<P> PartialEq for Ed25519Signature<P> {
    fn eq(&self, other: &Self) -> bool {
        self.signature == other.signature
    }
}

impl<P> Eq for Ed25519Signature<P> {}

impl<P> fmt::Debug for Ed25519Signature<P> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("Ed25519Signature").finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::{Ed25519Purpose, Ed25519SigningKey};
    use crate::Secret;

    struct Test;

    impl Ed25519Purpose for Test {
        type Message = [u8];

        fn message(message: &[u8]) -> impl AsRef<[u8]> {
            message
        }
    }

    /// The key of the first test vector of RFC 8032, section 7.1.
    fn rfc_8032_key() -> Ed25519SigningKey<Test> {
        Ed25519SigningKey::from_secret(
            &Secret::<[u8; 32]>::from_hex(String::from(
                "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
            ))
            .expect("the seed should be hexadecimal"),
        )
    }

    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn public_key_known_answer() {
        let expected = Secret::<[u8; 32]>::from_hex(String::from(
            "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
        ))
        .expect("the public key should be hexadecimal");

        assert_eq!(
            rfc_8032_key().public_key().as_bytes().as_slice(),
            expected.expose(),
            "the public key should match RFC 8032"
        );
    }

    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn sign_known_answer() {
        let expected = Secret::<[u8; 64]>::from_hex(String::from(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b",
        ))
        .expect("the signature should be hexadecimal");

        assert_eq!(
            rfc_8032_key().sign(b"").as_bytes().as_slice(),
            expected.expose(),
            "the signature of the empty message should match RFC 8032"
        );
    }

    #[test]
    #[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
    fn debug_redacts_key() {
        assert_eq!(
            format!("{:?}", rfc_8032_key()),
            "Ed25519SigningKey { .. }",
            "the debug output should leave out the key"
        );
    }
}
