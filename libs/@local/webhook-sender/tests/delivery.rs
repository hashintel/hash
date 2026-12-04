//! Sends to a receiver over HTTPS. The signatures that arrive are checked with
//! `standardwebhooks`, the reference implementation of Standard Webhooks.

extern crate alloc;

use alloc::sync::Arc;
use core::{future, net::SocketAddr, time::Duration};
use std::{io, sync::Mutex};

use axum::{
    Router,
    body::Body,
    extract::{Request, State},
    middleware::{self, Next},
    response::Response,
    routing::post,
    serve::Listener,
};
use bytes::Bytes;
use error_stack::Report;
use hash_webhook_sender::{
    Endpoint, Message, Outcome, SenderConfig, Signer, TrustedCertificates, WebhookSender,
    WebhookUrl,
};
use hash_webhooks::{
    AsymmetricKey, AsymmetricSecret, EndpointId, SigningKey, SigningKeys, SymmetricKey,
    SymmetricSecret, WebhookMessage,
};
use http::{
    HeaderMap, StatusCode,
    header::{CONTENT_TYPE, LOCATION, RETRY_AFTER, USER_AGENT},
};
use rstest::rstest;
use similar_asserts::assert_eq;
use standardwebhooks::{Webhook, WebhookAsymmetric};
use tokio::{
    net::{TcpListener, TcpStream},
    task::JoinHandle,
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{
        ServerConfig,
        crypto::aws_lc_rs,
        pki_types::{PrivateKeyDer, PrivatePkcs8KeyDer},
    },
    server::TlsStream,
};
use url::Url;

const PAYLOAD: &[u8] = br#"{"type":"entity.created","timestamp":"2026-12-02T12:00:00Z","data":{"id":"0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4e~0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4f"}}"#;

/// A request that the receiver got.
#[derive(Debug, Clone)]
struct Received {
    path: String,
    headers: HeaderMap,
    body: Bytes,
}

/// Accepts TLS connections for `axum::serve`. A connection whose handshake fails is dropped.
struct TlsListener {
    tcp: TcpListener,
    acceptor: TlsAcceptor,
}

impl Listener for TlsListener {
    type Addr = SocketAddr;
    type Io = TlsStream<TcpStream>;

    async fn accept(&mut self) -> (Self::Io, Self::Addr) {
        loop {
            let (stream, address) = self.tcp.accept().await.expect("the listener should accept");
            if let Ok(stream) = self.acceptor.accept(stream).await {
                return (stream, address);
            }
        }
    }

    fn local_addr(&self) -> io::Result<Self::Addr> {
        self.tcp.local_addr()
    }
}

/// A receiver that serves `router` over HTTPS on `127.0.0.1` with a certificate of its own and
/// records every request. It stops accepting connections when it is dropped.
struct Receiver {
    address: SocketAddr,
    certificate: reqwest::Certificate,
    received: Arc<Mutex<Vec<Received>>>,
    server: JoinHandle<()>,
}

impl Receiver {
    async fn start(router: Router) -> Self {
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
        let listener = TlsListener {
            tcp: TcpListener::bind("127.0.0.1:0")
                .await
                .expect("a port should be free"),
            acceptor: TlsAcceptor::from(Arc::new(config)),
        };
        let address = listener
            .local_addr()
            .expect("the listener should have an address");
        let received = Arc::new(Mutex::new(Vec::new()));
        let router = router.layer(middleware::from_fn_with_state(
            Arc::clone(&received),
            record,
        ));

        Self {
            address,
            certificate: reqwest::Certificate::from_der(certified.cert.der())
                .expect("the certificate should be DER"),
            received,
            server: tokio::spawn(async move {
                axum::serve(listener, router)
                    .await
                    .expect("the receiver should serve");
            }),
        }
    }

    fn endpoint(&self, host: &str, keys: SigningKeys) -> Endpoint {
        Endpoint {
            id: endpoint_id(),
            url: webhook_url(&format!("https://{host}:{}/hook", self.address.port())),
            signer: keys,
        }
    }

    fn sender(&self, timeout: Duration) -> WebhookSender {
        WebhookSender::new(SenderConfig {
            timeout,
            connect_timeout: Duration::from_secs(5),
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

/// Records `request` and passes it on.
async fn record(
    State(received): State<Arc<Mutex<Vec<Received>>>>,
    request: Request,
    next: Next,
) -> Response {
    let (parts, body) = request.into_parts();
    let body = axum::body::to_bytes(body, usize::MAX)
        .await
        .expect("the body should arrive");
    received
        .lock()
        .expect("the receiver should not have panicked")
        .push(Received {
            path: parts.uri.path().to_owned(),
            headers: parts.headers.clone(),
            body: body.clone(),
        });
    next.run(Request::from_parts(parts, Body::from(body))).await
}

fn webhook_url(text: &str) -> WebhookUrl {
    WebhookUrl::try_from(Url::parse(text).expect("the text should be a URL"))
        .expect("the URL should be a webhook URL")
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

/// Answers `200` to every request.
fn ok() -> Router {
    Router::new().fallback(|| async { StatusCode::OK })
}

/// Spec: "Signature scheme" and "Webhook headers".
#[tokio::test]
async fn delivers_symmetric() {
    let receiver = Receiver::start(ok()).await;
    let key = symmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));

    let attempt = receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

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
    let receiver = Receiver::start(ok()).await;
    let key = asymmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));

    let attempt = receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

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
    let receiver = Receiver::start(ok()).await;
    let asymmetric = asymmetric();
    let symmetric = symmetric();
    let endpoint = receiver.endpoint(
        "127.0.0.1",
        SigningKeys::new(asymmetric.key).with_previous(symmetric.key),
    );

    receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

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

/// Spec: sending the payload that was signed, in "Signature scheme".
#[tokio::test]
async fn sends_payload_as_signed() {
    const BINARY: &[u8] = b"{\"data\":\"\xff\xfe\"}";
    let receiver = Receiver::start(ok()).await;
    let key = symmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));

    receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(BINARY))
        .await
        .expect("keys in this process should sign");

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
    let receiver = Receiver::start(ok()).await;
    let key = symmetric();
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(key.key));
    let sender = receiver.sender(Duration::from_secs(5));
    let message = message(PAYLOAD);

    let first = sender
        .send(&endpoint, &message)
        .await
        .expect("keys in this process should sign");
    let second = sender
        .send(&endpoint, &message)
        .await
        .expect("keys in this process should sign");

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

fn status_router() -> Router {
    Router::new()
        .route(
            "/limited",
            post(|| async { (StatusCode::TOO_MANY_REQUESTS, [(RETRY_AFTER, "7")]) }),
        )
        .route(
            "/moved",
            post(|| async { (StatusCode::FOUND, [(LOCATION, "/elsewhere")]) }),
        )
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
    let receiver = Receiver::start(status_router()).await;
    let mut endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));
    endpoint.url = webhook_url(&format!(
        "https://127.0.0.1:{}{path}",
        receiver.address.port()
    ));

    let attempt = receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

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
    let receiver = Receiver::start(Router::new().fallback(|| async {
        tokio::time::sleep(Duration::from_secs(5)).await;
        StatusCode::OK
    }))
    .await;
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));

    let attempt = receiver
        .sender(Duration::from_millis(300))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

    assert_eq!(
        attempt.outcome,
        Outcome::TimedOut,
        "an endpoint slower than the timeout should time out"
    );
}

#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the signer never signs")]
struct Unsigned;

/// A signer that never signs.
struct FailingSigner;

impl Signer for FailingSigner {
    type Error = Unsigned;

    fn sign(
        &self,
        _message: &WebhookMessage<'_>,
    ) -> impl Future<Output = Result<HeaderMap, Report<Unsigned>>> + Send {
        future::ready(Err(Report::new(Unsigned)))
    }
}

#[tokio::test]
async fn does_not_send_when_signer_fails() {
    let receiver = Receiver::start(ok()).await;
    let endpoint = Endpoint {
        id: endpoint_id(),
        url: webhook_url(&format!(
            "https://127.0.0.1:{}/hook",
            receiver.address.port()
        )),
        signer: FailingSigner,
    };

    let _report = receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect_err("a message that cannot be signed should not be sent");

    assert!(
        receiver.received().is_empty(),
        "nothing should be sent without signatures"
    );
}

/// Spec: "Delivery success and failure".
#[tokio::test]
async fn reports_unreachable_endpoint() {
    let receiver = Receiver::start(ok()).await;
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
    endpoint.url = webhook_url(&format!("https://127.0.0.1:{port}/hook"));

    let attempt = receiver
        .sender(Duration::from_secs(5))
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

    let Outcome::Unreachable { cause } = attempt.outcome else {
        panic!(
            "an endpoint that refuses the connection should be unreachable, not {:?}",
            attempt.outcome
        );
    };
    assert!(
        cause.contains("tcp connect error"),
        "the cause should say that connecting failed: {cause}"
    );
}

/// Spec: "Enforcing HTTPS".
#[tokio::test]
async fn rejects_untrusted_certificate() {
    let receiver = Receiver::start(ok()).await;
    let endpoint = receiver.endpoint("127.0.0.1", SigningKeys::new(symmetric().key));
    let sender = WebhookSender::new(SenderConfig::default()).expect("the sender should be set up");

    let attempt = sender
        .send(&endpoint, &message(PAYLOAD))
        .await
        .expect("keys in this process should sign");

    let Outcome::Unreachable { cause } = attempt.outcome else {
        panic!(
            "an endpoint with an untrusted certificate should be unreachable, not {:?}",
            attempt.outcome
        );
    };
    assert!(
        cause.contains("invalid peer certificate"),
        "the cause should say that the certificate is not trusted: {cause}"
    );
    assert!(
        !cause.contains("/hook"),
        "the cause should leave out the URL: {cause}"
    );
    assert!(
        receiver.received().is_empty(),
        "nothing should reach a receiver whose certificate is not trusted"
    );
}
