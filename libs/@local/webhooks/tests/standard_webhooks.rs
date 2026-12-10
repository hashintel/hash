//! Checks the headers against the Standard Webhooks spec: `v1` against `standardwebhooks`, its
//! reference implementation, and `v2a` against the spec's example and Ed25519 verification.

use aws_lc_rs::signature::{ED25519, Ed25519KeyPair, UnparsedPublicKey};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use hash_crypto::digest::Sha256Digest;
use hash_webhooks::{
    AsymmetricKey, AsymmetricSecret, AsymmetricSignature, EndpointId, MessageId, SigningKey,
    SigningKeys, SymmetricKey, SymmetricSecret, WEBHOOK_ID, WEBHOOK_SIGNATURE, WEBHOOK_TIMESTAMP,
    WebhookMessage,
};
use proptest::{
    arbitrary::any, collection, prop_assert, prop_assert_eq, property_test,
    test_runner::TestCaseError,
};
use similar_asserts::assert_eq;
use standardwebhooks::{Webhook, WebhookError};
use time::UtcDateTime;

/// The secret of `test_sign` in the reference implementation.
const REFERENCE_SECRET: &str = "whsec_C2FVsBQIhrscChlQIMV+b5sSYspob7oD";

/// A secret of the bytes `0123456789ABCDEFGHIJKLMNOPQRSTUV`.
const FIXED_SECRET: &str = "whsec_MDEyMzQ1Njc4OUFCQ0RFRkdISUpLTE1OT1BRUlNUVVY=";

/// The example secret key of "Signature scheme".
const SPEC_SECRET: &str = "whsk_4uKPjji/dhB8w6GW3YYDnIMYvXcdHrvH6lidTr4Z+EY=";

fn symmetric_key(secret: &str) -> SigningKey {
    SigningKey::from(SymmetricKey::from(
        secret
            .parse::<SymmetricSecret>()
            .expect("the secret should parse"),
    ))
}

fn asymmetric_key(secret: &str) -> SigningKey {
    SigningKey::from(AsymmetricKey::from(
        secret
            .parse::<AsymmetricSecret>()
            .expect("the secret should parse"),
    ))
}

/// A generated secret, as the key that signs with it and the reference that verifies with it.
struct Generated {
    key: SigningKey,
    reference: Webhook,
}

fn generated() -> Generated {
    let secret =
        SymmetricSecret::generate().expect("the random number generator should provide bytes");
    let reference =
        Webhook::new(secret.to_secret().expose()).expect("the reference should accept the secret");
    Generated {
        key: SigningKey::from(SymmetricKey::from(secret)),
        reference,
    }
}

/// One attempt to deliver a message, owning what [`WebhookMessage`] borrows.
struct Attempt {
    endpoint_id: EndpointId,
    id: MessageId,
    timestamp: i64,
    payload: &'static [u8],
}

impl Attempt {
    /// The message of `test_sign` in the reference implementation.
    fn reference() -> Self {
        Self {
            endpoint_id: "ep_1".parse().expect("the endpoint ID should parse"),
            id: "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk"
                .parse()
                .expect("the ID should parse"),
            timestamp: 1_649_367_553,
            payload: br#"{"email":"test@example.com","username":"test_user"}"#,
        }
    }

    /// The message of the example of asymmetric signatures in "Signature scheme".
    fn spec() -> Self {
        Self {
            endpoint_id: "ep_2fVZdC8Kx9TR4ZoCqHWt3NnLgRb"
                .parse()
                .expect("the endpoint ID should parse"),
            id: "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W"
                .parse()
                .expect("the ID should parse"),
            timestamp: 1_674_087_231,
            payload: br#"{"type":"contact.created","timestamp":"2022-11-03T20:26:10.344522Z","data":{"id":"1f81eb52-5198-4599-803e-771906343485"}}"#,
        }
    }

    fn empty_object() -> Self {
        Self {
            endpoint_id: "ep_1".parse().expect("the endpoint ID should parse"),
            id: "msg_1".parse().expect("the ID should parse"),
            timestamp: 1_700_000_000,
            payload: b"{}",
        }
    }

    fn message(&self) -> WebhookMessage<'_> {
        WebhookMessage {
            endpoint_id: &self.endpoint_id,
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
    let keys = SigningKeys::new(symmetric_key(REFERENCE_SECRET));

    let headers = keys.sign(&Attempt::reference().message());

    assert_eq!(headers.len(), 3);
    assert_eq!(headers[WEBHOOK_ID], "msg_27UH4WbU6Z5A5EzD8u03UvzRbpk");
    assert_eq!(headers[WEBHOOK_TIMESTAMP], "1649367553");
    assert_eq!(
        headers[WEBHOOK_SIGNATURE],
        "v1,tZ1I4/hDygAJgO5TYxiSd6Sd0kDW6hPenDe+bTa3Kkw="
    );
}

/// Spec: the example of asymmetric signatures, in "Signature scheme".
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn sign_asymmetric_known_answer() {
    let keys = SigningKeys::new(asymmetric_key(SPEC_SECRET));

    let headers = keys.sign(&Attempt::spec().message());

    assert_eq!(headers.len(), 3);
    assert_eq!(headers[WEBHOOK_ID], "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W");
    assert_eq!(headers[WEBHOOK_TIMESTAMP], "1674087231");
    assert_eq!(
        headers[WEBHOOK_SIGNATURE],
        "v2a,kG9XaxZjAEpKB8KeQQb5G1Xp73YH5Rf5gxoWe7cg1kYMiyspdtZXe9w+dAwKeOurAwxfqmlOG/\
         QR4m9s37DzAg=="
    );
}

/// Spec: the example of asymmetric signatures, in "Signature scheme".
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn headers_of_external_signature_known_answer() {
    let seed = STANDARD
        .decode(SPEC_SECRET.trim_start_matches("whsk_"))
        .expect("the secret should be base64");
    let external_key =
        Ed25519KeyPair::from_seed_unchecked(&seed).expect("the seed should be an Ed25519 seed");
    let attempt = Attempt::spec();
    let message = attempt.message();

    let signature = external_key.sign(&message.asymmetric_digest());
    let headers = message.headers(AsymmetricSignature::from(
        <[u8; 64]>::try_from(signature.as_ref()).expect("an Ed25519 signature should be 64 bytes"),
    ));

    assert_eq!(
        headers,
        SigningKeys::new(asymmetric_key(SPEC_SECRET)).sign(&message),
        "a signature made elsewhere over the digest should give the headers of the key itself"
    );
}

/// Spec: secret rotation, in "Webhook headers".
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn sign_rotation_known_answer() {
    let keys = SigningKeys::new(symmetric_key(REFERENCE_SECRET))
        .with_previous(symmetric_key(FIXED_SECRET));

    let headers = keys.sign(&Attempt::reference().message());

    // The second signature is computed independently with Python's `hmac` module.
    assert_eq!(
        headers[WEBHOOK_SIGNATURE],
        "v1,tZ1I4/hDygAJgO5TYxiSd6Sd0kDW6hPenDe+bTa3Kkw= \
         v1,jf57dWH0/ydTFh8onzDrWF4TQtMnC7GmEP51x7QXPUs="
    );
}

/// Spec: "Signature scheme", and the example headers in "Webhook headers", which mix schemes.
#[test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn sign_both_schemes_known_answer() {
    let keys = SigningKeys::new(asymmetric_key(SPEC_SECRET))
        .with_previous(symmetric_key(REFERENCE_SECRET));

    let headers = keys.sign(&Attempt::spec().message());

    // The `v1` signature is computed independently with Python's `hmac` module.
    assert_eq!(
        headers[WEBHOOK_SIGNATURE],
        "v2a,kG9XaxZjAEpKB8KeQQb5G1Xp73YH5Rf5gxoWe7cg1kYMiyspdtZXe9w+dAwKeOurAwxfqmlOG/\
         QR4m9s37DzAg== v1,Inw/unYkpAh6Njpdz4O+hnN82xYMXQ6NjnZIQN/mzIQ="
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
        .parse::<SymmetricSecret>()
        .expect("the secret should parse");
    let exposed = parsed.to_secret();
    prop_assert_eq!(
        exposed.expose(),
        text.as_str(),
        "the secret should encode back to its text"
    );
    let keys = SigningKeys::new(SigningKey::from(SymmetricKey::from(parsed)));
    let endpoint_id = "ep_1"
        .parse::<EndpointId>()
        .expect("the endpoint ID should parse");
    let message_id = id.parse::<MessageId>().expect("the ID should parse");

    let headers = keys.sign(&WebhookMessage {
        endpoint_id: &endpoint_id,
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

/// Spec: asymmetric signatures, in "Signature scheme".
///
/// No released version of the reference implementation signs `v2a`, so a consumer's verification
/// stands in for it: the public key verifies the signature over the SHA-256 of
/// `{endpoint_id}.{id}.{timestamp}.{payload}`, built here independently of the crate.
#[property_test]
#[cfg_attr(miri, ignore = "Miri cannot run AWS-LC's C code")]
fn asymmetric_verifies_with_public_key(
    #[strategy = any::<[u8; 32]>()] seed: [u8; 32],
    #[strategy = "[!-\\-/-~]{1,64}"] endpoint_id: String,
    #[strategy = "[!-\\-/-~]{1,64}"] id: String,
    #[strategy = UtcDateTime::MIN.unix_timestamp()..=UtcDateTime::MAX.unix_timestamp()]
    timestamp: i64,
    payload: Vec<u8>,
) -> Result<(), TestCaseError> {
    let text = format!("whsk_{}", STANDARD.encode(seed));
    let secret = text
        .parse::<AsymmetricSecret>()
        .expect("the secret should parse");
    let exposed = secret.to_secret();
    prop_assert_eq!(
        exposed.expose(),
        text.as_str(),
        "the secret should encode back to its text"
    );
    let key = AsymmetricKey::from(secret);
    let public_key = key.public_key();
    let keys = SigningKeys::new(SigningKey::from(key));
    let parsed_endpoint_id = endpoint_id
        .parse::<EndpointId>()
        .expect("the endpoint ID should parse");
    let message_id = id.parse::<MessageId>().expect("the ID should parse");

    let headers = keys.sign(&WebhookMessage {
        endpoint_id: &parsed_endpoint_id,
        id: &message_id,
        timestamp: UtcDateTime::from_unix_timestamp(timestamp)
            .expect("the timestamp should be in range"),
        payload: &payload,
    });

    let value = headers[WEBHOOK_SIGNATURE]
        .to_str()
        .expect("the signatures should be text");
    let Some(encoded) = value.strip_prefix("v2a,") else {
        return Err(TestCaseError::fail(format!(
            "the signature should be `v2a`: {value}"
        )));
    };
    let signature = STANDARD
        .decode(encoded)
        .expect("the signature should be base64");

    let verifier = UnparsedPublicKey::new(&ED25519, public_key.as_bytes());
    let signed_digest = |endpoint_id: &str| {
        let mut content = format!("{endpoint_id}.{id}.{timestamp}.").into_bytes();
        content.extend_from_slice(&payload);
        Sha256Digest::of(&content).to_bytes()
    };

    prop_assert!(
        verifier
            .verify(&signed_digest(&endpoint_id), &signature)
            .is_ok(),
        "the public key should verify the signature"
    );
    prop_assert!(
        verifier
            .verify(&signed_digest(&format!("{endpoint_id}x")), &signature)
            .is_err(),
        "the signature should not verify for another endpoint"
    );

    Ok(())
}
