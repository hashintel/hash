//! Checks the headers against `standardwebhooks`, the reference implementation of Standard
//! Webhooks.

use base64::{Engine as _, engine::general_purpose::STANDARD};
use hash_webhooks::{
    MessageId, SigningKey, SigningKeys, SigningSecret, WEBHOOK_ID, WEBHOOK_SIGNATURE,
    WEBHOOK_TIMESTAMP, WebhookMessage,
};
use proptest::{
    arbitrary::any, collection, prop_assert_eq, property_test, test_runner::TestCaseError,
};
use similar_asserts::assert_eq;
use standardwebhooks::{Webhook, WebhookError};
use time::UtcDateTime;

/// The secret of `test_sign` in the reference implementation.
const REFERENCE_SECRET: &str = "whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD";

/// A secret of the bytes `0123456789ABCDEFGHIJKLMNOPQRSTUV`.
const FIXED_SECRET: &str = "whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY=";

fn key(secret: &str) -> SigningKey {
    SigningKey::from(
        secret
            .parse::<SigningSecret>()
            .expect("the secret should parse"),
    )
}

/// A generated secret, as the key that signs with it and the reference that verifies with it.
struct Generated {
    key: SigningKey,
    reference: Webhook,
}

fn generated() -> Generated {
    let secret =
        SigningSecret::generate().expect("the random number generator should provide bytes");
    let reference =
        Webhook::new(secret.to_secret().expose()).expect("the reference should accept the secret");
    Generated {
        key: SigningKey::from(secret),
        reference,
    }
}

/// One attempt to deliver a message, owning what [`WebhookMessage`] borrows.
struct Attempt {
    id: MessageId,
    timestamp: i64,
    payload: &'static [u8],
}

impl Attempt {
    /// The message of `test_sign` in the reference implementation.
    fn reference() -> Self {
        Self {
            id: "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk"
                .parse()
                .expect("the ID should parse"),
            timestamp: 1_649_367_553,
            payload: br#"{"email":"test@example.com","username":"test_user"}"#,
        }
    }

    fn empty_object() -> Self {
        Self {
            id: "msg_1".parse().expect("the ID should parse"),
            timestamp: 1_700_000_000,
            payload: b"{}",
        }
    }

    fn message(&self) -> WebhookMessage<'_> {
        WebhookMessage {
            id: &self.id,
            timestamp: UtcDateTime::from_unix_timestamp(self.timestamp)
                .expect("the timestamp should be in range"),
            payload: self.payload,
        }
    }
}

/// Spec: "Signature scheme" and "Webhook headers".
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn sign_known_answer() {
    // The vector of `test_sign` in the reference implementation at version 1.3.0:
    // https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/libraries/rust/src/lib.rs#L211-L223
    let keys = SigningKeys::new(key(REFERENCE_SECRET));

    let headers = keys.sign(&Attempt::reference().message());

    assert_eq!(headers.len(), 3);
    assert_eq!(headers[WEBHOOK_ID], "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk");
    assert_eq!(headers[WEBHOOK_TIMESTAMP], "1649367553");
    assert_eq!(
        headers[WEBHOOK_SIGNATURE],
        "v1,tZ1I4/hDygAJgO5TYxiSd6Sd0kDW6hPenDe+bTa3Kkw="
    );
}

/// Spec: secret rotation, in "Webhook headers".
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn sign_rotation_known_answer() {
    let keys = SigningKeys::new(key(REFERENCE_SECRET)).with_previous(key(FIXED_SECRET));

    let headers = keys.sign(&Attempt::reference().message());

    // The second signature is computed independently with Python's `hmac` module.
    assert_eq!(
        headers[WEBHOOK_SIGNATURE],
        "v1,tZ1I4/hDygAJgO5TYxiSd6Sd0kDW6hPenDe+bTa3Kkw= \
         v1,jf57dWH0/ydTFh8onzDrWF4TQtMnC7GmEP51x7QXPUs="
    );
}

/// Spec: the signing secret, in "Signature scheme".
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn reference_accepts_generated_secret() {
    let Generated { key, reference } = generated();
    let attempt = Attempt::empty_object();

    let headers = SigningKeys::new(key).sign(&attempt.message());

    reference
        .verify_with_timestamp(attempt.payload, &headers, attempt.timestamp)
        .expect("the reference should verify the headers");
}

/// Spec: secret rotation, in "Webhook headers".
///
/// The signing side of [`test_verify_with_multiple_signatures`] in the reference implementation at
/// version 1.3.0.
///
/// [`test_verify_with_multiple_signatures`]: https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/libraries/rust/src/lib.rs#L330-L352
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn reference_verifies_with_every_key() {
    let current = generated();
    let previous = generated();
    let oldest = generated();
    let attempt = Attempt::empty_object();

    let headers = SigningKeys::new(current.key)
        .with_previous(previous.key)
        .with_previous(oldest.key)
        .sign(&attempt.message());

    assert_eq!(
        headers[WEBHOOK_SIGNATURE]
            .to_str()
            .expect("the signatures should be text")
            .split(' ')
            .count(),
        3,
        "every key should add a signature"
    );
    current
        .reference
        .verify_with_timestamp(attempt.payload, &headers, attempt.timestamp)
        .expect("the current secret should verify the headers");
    previous
        .reference
        .verify_with_timestamp(attempt.payload, &headers, attempt.timestamp)
        .expect("the previous secret should verify the headers");
    oldest
        .reference
        .verify_with_timestamp(attempt.payload, &headers, attempt.timestamp)
        .expect("the oldest secret should verify the headers");
}

/// Spec: secret rotation, in "Webhook headers".
///
/// The signing side of [`test_no_verify_with_multiple_signatures`] in the reference implementation
/// at version 1.3.0.
///
/// [`test_no_verify_with_multiple_signatures`]: https://github.com/standard-webhooks/standard-webhooks/blob/daee8284cfe9d4e435ec16e3e68a8f30084d6aaf/libraries/rust/src/lib.rs#L354-L371
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn reference_rejects_other_key() {
    let current = generated();
    let previous = generated();
    let other = generated();
    let attempt = Attempt::empty_object();

    let headers = SigningKeys::new(current.key)
        .with_previous(previous.key)
        .sign(&attempt.message());

    assert_eq!(
        other
            .reference
            .verify_with_timestamp(attempt.payload, &headers, attempt.timestamp),
        Err(WebhookError::InvalidSignature)
    );
}

/// Spec: "Signature scheme" and "Webhook headers".
#[property_test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn matches_reference(
    #[strategy = collection::vec(any::<u8>(), 24..=64)] secret: Vec<u8>,
    #[strategy = "[!-\\-/-~]{1,64}"] id: String,
    #[strategy = UtcDateTime::MIN.unix_timestamp()..=UtcDateTime::MAX.unix_timestamp()]
    timestamp: i64,
    // The reference signs only UTF-8 payloads.
    payload: String,
) -> Result<(), TestCaseError> {
    let text = format!("whsec_{}", STANDARD.encode(&secret));
    let reference = Webhook::new(&text).expect("the reference should accept the secret");
    let parsed = text
        .parse::<SigningSecret>()
        .expect("the secret should parse");
    let exposed = parsed.to_secret();
    prop_assert_eq!(
        exposed.expose(),
        text.as_str(),
        "the secret should encode back to its text"
    );
    let keys = SigningKeys::new(SigningKey::from(parsed));
    let message_id = id.parse::<MessageId>().expect("the ID should parse");

    let headers = keys.sign(&WebhookMessage {
        id: &message_id,
        timestamp: UtcDateTime::from_unix_timestamp(timestamp)
            .expect("the timestamp should be in range"),
        payload: payload.as_bytes(),
    });

    prop_assert_eq!(
        &headers[WEBHOOK_SIGNATURE],
        &reference
            .sign(&id, timestamp, payload.as_bytes())
            .expect("the reference should sign a UTF-8 payload")
    );
    reference
        .verify_with_timestamp(payload.as_bytes(), &headers, timestamp)
        .map_err(|error| TestCaseError::fail(format!("the reference should verify: {error}")))?;

    Ok(())
}
