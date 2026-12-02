//! Sends to a receiver over HTTPS. The signatures that arrive are checked with
//! `standardwebhooks`, the reference implementation of Standard Webhooks.

extern crate alloc;

use alloc::sync::Arc;
use core::{convert::Infallible, net::SocketAddr, time::Duration};
use std::sync::Mutex;

use bytes::Bytes;
use hash_webhook_sender::{
    Destinations, Endpoint, Message, Outcome, SenderConfig, TrustedCertificates, WebhookSender,
};
use hash_webhooks::{
    AsymmetricKey, AsymmetricSecret, EndpointId, SigningKey, SigningKeys, SymmetricKey,
    SymmetricSecret,
};
use http::{
    HeaderMap, HeaderValue, Request, Response, StatusCode,
    header::{CONTENT_TYPE, LOCATION, RETRY_AFTER, USER_AGENT},
};
use http_body_util::{BodyExt as _, Full};
use hyper::{body::Incoming, server::conn::http1, service::service_fn};
use hyper_util::rt::TokioIo;
use rstest::rstest;
use similar_asserts::assert_eq;
use standardwebhooks::{Webhook, WebhookAsymmetric};
use tokio::{net::TcpListener, task::JoinHandle};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{
        ServerConfig,
        crypto::aws_lc_rs,
        pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer},
    },
};

const PAYLOAD: &[u8] = br#"{"type":"entity.created","timestamp":"2026-12-02T12:00:00Z","data":{"id":"0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4e~0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4f"}}"#;

/// A request that the receiver got.
#[derive(Debug, Clone)]
struct Received {
    path: String,
    headers: HeaderMap,
    body: Bytes,
}

/// How the receiver answers a request.
#[derive(Debug, Clone, Copy)]
struct Reply {
    status: StatusCode,
    location: Option<&'static str>,
    retry_after: Option<&'static str>,
    delay: Duration,
}

impl Reply {
    const fn status(status: StatusCode) -> Self {
        Self {
            status,
            location: None,
            retry_after: None,
            delay: Duration::ZERO,
        }
    }
}

/// A receiver that serves HTTPS on `127.0.0.1` with a certificate of its own, records every
/// request, and answers each as the function passed to `start` says for its path. It stops
/// accepting connections when it is dropped.
struct Receiver {
    address: SocketAddr,
    certificate: reqwest::Certificate,
    received: Arc<Mutex<Vec<Received>>>,
    server: JoinHandle<()>,
}

impl Receiver {
    async fn start(reply: fn(&str) -> Reply) -> Self {
        let certified =
            rcgen::generate_simple_self_signed(["127.0.0.1".to_owned(), "localhost".to_owned()])
                .expect("the certificate should be generated");
        let config = ServerConfig::builder_with_provider(Arc::new(aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .expect("the protocol versions should be supported")
            .with_no_client_auth()
            .with_single_cert(
                vec![certified.cert.der().clone()],
                PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(certified.key_pair.serialize_der())),
            )
            .expect("the certificate should be usable");
        let acceptor = TlsAcceptor::from(Arc::new(config));
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("a port should be free");
        let address = listener
            .local_addr()
            .expect("the listener should have an address");
        let received = Arc::new(Mutex::new(Vec::new()));

        let server = tokio::spawn({
            let received = Arc::clone(&received);
            async move {
                while let Ok((stream, _)) = listener.accept().await {
                    let acceptor = acceptor.clone();
                    let received = Arc::clone(&received);
                    tokio::spawn(async move {
                        let Ok(stream) = acceptor.accept(stream).await else {
                            return;
                        };
                        let service = service_fn(move |request| {
                            answer(request, Arc::clone(&received), reply)
                        });
                        let _connection = http1::Builder::new()
                            .serve_connection(TokioIo::new(stream), service)
                            .await;
                    });
                }
            }
        });

        Self {
            address,
            certificate: reqwest::Certificate::from_der(certified.cert.der())
                .expect("the certificate should be DER"),
            received,
            server,
        }
    }

    fn endpoint(&self, host: &str, keys: SigningKeys) -> Endpoint {
        Endpoint {
            id: endpoint_id(),
            url: format!("https://{host}:{}/hook", self.address.port())
                .parse()
                .expect("the URL should be a webhook URL"),
            keys,
        }
    }

    fn sender(&self, destinations: Destinations, timeout: Duration) -> WebhookSender {
        WebhookSender::new(SenderConfig {
            timeout,
            connect_timeout: Duration::from_secs(5),
            destinations,
            certificates: TrustedCertificates::Only(vec![self.certificate.clone()]),
        })
        .expect("the sender should be set up")
    }

    fn received(&self) -> Vec<Received> {
        self.received
            .lock()
            .expect("the receiver should not have panicked")
            .clone()
    }
}

impl Drop for Receiver {
    fn drop(&mut self) {
        self.server.abort();
    }
}

async fn answer(
    request: Request<Incoming>,
    received: Arc<Mutex<Vec<Received>>>,
    reply: fn(&str) -> Reply,
) -> Result<Response<Full<Bytes>>, Infallible> {
    let (parts, body) = request.into_parts();
    let body = body
        .collect()
        .await
        .map_or_else(|_error| Bytes::new(), http_body_util::Collected::to_bytes);
    let reply = reply(parts.uri.path());
    received
        .lock()
        .expect("the receiver should not have panicked")
        .push(Received {
            path: parts.uri.path().to_owned(),
            headers: parts.headers,
            body,
        });

    tokio::time::sleep(reply.delay).await;
    let mut response = Response::new(Full::default());
    *response.status_mut() = reply.status;
    if let Some(location) = reply.location {
        response
            .headers_mut()
            .insert(LOCATION, HeaderValue::from_static(location));
    }
    if let Some(retry_after) = reply.retry_after {
        response
            .headers_mut()
            .insert(RETRY_AFTER, HeaderValue::from_static(retry_after));
    }
    Ok(response)
}

fn endpoint_id() -> EndpointId {
    "0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4e~0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c50"
        .parse()
        .expect("the endpoint ID should parse")
}

fn message(payload: &'static [u8]) -> Message {
    Message {
        id: "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W"
            .parse()
            .expect("the message ID should parse"),
        payload: Bytes::from_static(payload),
    }
}

/// A `v1` key, and the reference that verifies with its secret.
struct Symmetric {
    key: SigningKey,
    reference: Webhook,
}

fn symmetric() -> Symmetric {
    let secret =
        SymmetricSecret::generate().expect("the random number generator should provide bytes");
    let reference =
        Webhook::new(secret.to_secret().expose()).expect("the reference should accept the secret");
    Symmetric {
        key: SigningKey::from(SymmetricKey::from(secret)),
        reference,
    }
}

/// A `v2a` key, and its public key as consumers are told it.
struct Asymmetric {
    key: SigningKey,
    public_key: String,
}

fn asymmetric() -> Asymmetric {
    let key = AsymmetricKey::from(
        AsymmetricSecret::generate().expect("the random number generator should provide bytes"),
    );
    Asymmetric {
        public_key: key.public_key().to_string(),
        key: SigningKey::from(key),
    }
}

/// The reference verifier of `v2a` signatures for the endpoint, trusting `public_keys`.
fn asymmetric_reference(endpoint_id: &EndpointId, public_keys: &[&str]) -> WebhookAsymmetric {
    WebhookAsymmetric::new(endpoint_id.as_str(), public_keys)
        .expect("the reference should accept the public keys")
}

const fn ok(_path: &str) -> Reply {
    Reply::status(StatusCode::OK)
}

/// Spec: "Signature scheme" and "Webhook headers".
#[tokio::test]
async fn delivers_symmetric() {
    let receiver = Receiver::start(ok).await;
    let key = symmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));

    let attempt = receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome,
        Outcome::Delivered {
            status: StatusCode::OK
        },
        "the message should be delivered"
    );
    let [request] = receiver
        .received()
        .try_into()
        .expect("one request should arrive");
    key.reference
        .verify(&request.body, &request.headers)
        .expect("the reference should verify the request");
}

/// Spec: asymmetric signatures, in "Signature scheme".
#[tokio::test]
async fn delivers_asymmetric() {
    let receiver = Receiver::start(ok).await;
    let key = asymmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));

    let attempt = receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome,
        Outcome::Delivered {
            status: StatusCode::OK
        },
        "the message should be delivered"
    );
    let [request] = receiver
        .received()
        .try_into()
        .expect("one request should arrive");
    asymmetric_reference(&endpoint.id, &[&key.public_key])
        .verify(&request.body, &request.headers)
        .expect("the reference should verify the request");
}

/// Spec: "Signature scheme", and the example headers in "Webhook headers", which mix schemes.
#[tokio::test]
async fn delivers_both_schemes() {
    let receiver = Receiver::start(ok).await;
    let asymmetric = asymmetric();
    let symmetric = symmetric();
    let endpoint = receiver.endpoint(
        "127.0.0.1",
        SigningKeys::new(asymmetric.key).with_previous(symmetric.key),
    );

    receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    let [request] = receiver
        .received()
        .try_into()
        .expect("one request should arrive");
    asymmetric_reference(&endpoint.id, &[&asymmetric.public_key])
        .verify(&request.body, &request.headers)
        .expect("the reference should verify the `v2a` signature");
    symmetric
        .reference
        .verify(&request.body, &request.headers)
        .expect("the reference should verify the `v1` signature");
}

/// Spec: "Server side request forgery (SSRF)".
#[tokio::test]
async fn delivers_to_name_when_any_destination_is_permitted() {
    let receiver = Receiver::start(ok).await;
    let endpoint = receiver.endpoint("localhost", SigningKeys::new(symmetric().key));

    let attempt = receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome,
        Outcome::Delivered {
            status: StatusCode::OK
        },
        "a sender that permits any address should send to a name of a private address"
    );
}

/// Spec: sending the payload that was signed, in "Signature scheme".
#[tokio::test]
async fn sends_payload_as_signed() {
    const BINARY: &[u8] = b"{\"data\":\"\xff\xfe\"}";
    let receiver = Receiver::start(ok).await;
    let key = symmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));

    receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(BINARY))
        .await;

    let [request] = receiver
        .received()
        .try_into()
        .expect("one request should arrive");
    assert_eq!(
        request.body.as_ref(),
        BINARY,
        "the body should be the payload, byte for byte"
    );
    assert_eq!(
        request.headers[CONTENT_TYPE], "application/json",
        "the payload should be sent as JSON"
    );
    assert_eq!(
        request.headers[USER_AGENT], "HASH-Webhooks",
        "the sender should name itself"
    );
    key.reference
        .verify(&request.body, &request.headers)
        .expect("the reference should verify a payload that is not UTF-8");
}

/// Spec: the unique identifier, in "Webhook metadata".
#[tokio::test]
async fn attempts_keep_message_id() {
    let receiver = Receiver::start(ok).await;
    let key = symmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));
    let sender = receiver.sender(Destinations::Any, Duration::from_secs(5));
    let message = message(PAYLOAD);

    let first = sender.send(&endpoint, &message).await;
    let second = sender.send(&endpoint, &message).await;

    let [first_request, second_request] = receiver
        .received()
        .try_into()
        .expect("two requests should arrive");
    for (attempt, request) in [(&first, &first_request), (&second, &second_request)] {
        assert_eq!(
            request.headers["webhook-id"],
            message.id.as_str(),
            "every attempt should carry the ID of the message"
        );
        assert_eq!(
            request.headers["webhook-timestamp"],
            attempt.timestamp.unix_timestamp().to_string(),
            "the attempt should report the timestamp it was signed with"
        );
    }
}

fn status_reply(path: &str) -> Reply {
    match path {
        "/limited" => Reply {
            retry_after: Some("7"),
            ..Reply::status(StatusCode::TOO_MANY_REQUESTS)
        },
        "/moved" => Reply {
            location: Some("/elsewhere"),
            ..Reply::status(StatusCode::FOUND)
        },
        _ => Reply::status(StatusCode::OK),
    }
}

/// Spec: "Delivery success and failure".
#[rstest]
#[case::limited(
    "/limited",
    Outcome::Throttled { status: StatusCode::TOO_MANY_REQUESTS, retry_after: Some(Duration::from_secs(7)) }
)]
#[case::moved("/moved", Outcome::Rejected { status: StatusCode::FOUND, retry_after: None })]
#[tokio::test]
async fn reports_status(#[case] path: &str, #[case] expected: Outcome) {
    let receiver = Receiver::start(status_reply).await;
    let mut endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));
    endpoint.url = format!("https://127.0.0.1:{}{path}", receiver.address.port())
        .parse()
        .expect("the URL should be a webhook URL");

    let attempt = receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome, expected,
        "a response at {path} should give {expected:?}"
    );
    let paths: Vec<_> = receiver
        .received()
        .into_iter()
        .map(|received| received.path)
        .collect();
    assert_eq!(
        paths,
        [path],
        "the receiver should get exactly one request, at {path}, so a redirect is not followed"
    );
}

/// Spec: "Request timeouts".
#[tokio::test]
async fn reports_timeout() {
    let receiver = Receiver::start(|_path| Reply {
        delay: Duration::from_secs(5),
        ..Reply::status(StatusCode::OK)
    })
    .await;
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));

    let attempt = receiver
        .sender(Destinations::Any, Duration::from_millis(300))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome,
        Outcome::TimedOut,
        "an endpoint slower than the timeout should time out"
    );
}

/// Spec: "Delivery success and failure".
#[tokio::test]
async fn reports_unreachable_endpoint() {
    let receiver = Receiver::start(ok).await;
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("a port should be free");
        listener
            .local_addr()
            .expect("the listener should have an address")
            .port()
    };
    let mut endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));
    endpoint.url = format!("https://127.0.0.1:{port}/hook")
        .parse()
        .expect("the URL should be a webhook URL");

    let attempt = receiver
        .sender(Destinations::Any, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome,
        Outcome::Unreachable,
        "an endpoint that refuses the connection should be unreachable"
    );
}

/// Spec: "Enforcing HTTPS".
#[tokio::test]
async fn rejects_untrusted_certificate() {
    let receiver = Receiver::start(ok).await;
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));
    let sender = WebhookSender::new(SenderConfig {
        destinations: Destinations::Any,
        ..SenderConfig::default()
    })
    .expect("the sender should be set up");

    let attempt = sender.send(&endpoint, &message(PAYLOAD)).await;

    assert_eq!(
        attempt.outcome,
        Outcome::Unreachable,
        "an endpoint with an untrusted certificate should be unreachable"
    );
    assert!(
        receiver.received().is_empty(),
        "nothing should reach a receiver whose certificate is not trusted"
    );
}

/// Spec: "Server side request forgery (SSRF)".
#[rstest]
#[case::loopback("127.0.0.1")]
#[case::loopback_v6("[::1]")]
#[case::name_of_loopback("localhost")]
#[case::nat64_metadata("[64:ff9b::a9fe:a9fe]")]
#[tokio::test]
async fn refuses_private_destination(#[case] host: &str) {
    let receiver = Receiver::start(ok).await;
    let endpoint = receiver.endpoint(host, SigningKeys::new(symmetric().key));

    let attempt = receiver
        .sender(Destinations::Public, Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await;

    assert_eq!(
        attempt.outcome,
        Outcome::DestinationRefused,
        "a public-only sender should refuse {host}"
    );
    assert!(
        receiver.received().is_empty(),
        "nothing should be sent to {host}"
    );
}
