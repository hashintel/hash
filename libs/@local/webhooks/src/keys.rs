use alloc::vec::Vec;
use core::iter;

use http::{HeaderMap, HeaderValue};

use crate::{
    AsymmetricKey, SymmetricKey, WEBHOOK_ID, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP, WebhookMessage,
    headers::{Signature, signature_value},
    message::SignedContent,
};

/// A key that signs messages, of either scheme.
#[derive(Debug)]
pub enum SigningKey {
    /// Makes `v1` signatures.
    Symmetric(SymmetricKey),
    /// Makes `v2a` signatures.
    Asymmetric(AsymmetricKey),
}

impl SigningKey {
    fn sign(&self, content: &SignedContent) -> Signature {
        match self {
            Self::Symmetric(key) => key.sign(content),
            Self::Asymmetric(key) => key.sign(content),
        }
    }
}

impl From<SymmetricKey> for SigningKey {
    fn from(key: SymmetricKey) -> Self {
        Self::Symmetric(key)
    }
}

impl From<AsymmetricKey> for SigningKey {
    fn from(key: AsymmetricKey) -> Self {
        Self::Asymmetric(key)
    }
}

/// The keys that sign the messages to an endpoint: its current key and, while a key is rotated,
/// the keys that the current one replaced.
///
/// Every key adds a signature to `webhook-signature`, the current key's first. A consumer that
/// still holds a replaced key keeps verifying messages until it moves to the current one.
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
            .map(|key| key.sign(&content));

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
