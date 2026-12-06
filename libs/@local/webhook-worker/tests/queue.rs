//! Runs the worker against `RabbitMQ` and Vault in containers. The test publishes jobs, and the
//! worker signs them with keys in Vault and sends them to a receiver over HTTPS, where
//! `standardwebhooks`, the reference implementation of Standard Webhooks, checks the signatures.

extern crate alloc;

use alloc::sync::Arc;
use core::{net::SocketAddr, time::Duration};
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
use hash_crypto::Secret;
use hash_graph_temporal_versioning::Timestamp;
use hash_queue::{
    Broker, Queue as _, QueueError,
    queues::webhook_delivery::{
        EntityEventType, WebhookDelivery, WebhookEvent, WebhookSignatureScheme,
    },
};
use hash_webhook_sender::{SenderConfig, TrustedCertificates, WebhookSender};
use hash_webhook_worker::{MAX_RETRY_PAUSE, Vault, VaultConfig, WebhookWorker};
use hash_webhooks::SymmetricSecret;
use http::{HeaderMap, StatusCode, header::RETRY_AFTER};
use similar_asserts::assert_eq;
use standardwebhooks::{Webhook, WebhookAsymmetric};
use testcontainers::{ContainerAsync, ImageExt as _, runners::AsyncRunner as _};
use testcontainers_modules::{hashicorp_vault::HashicorpVault, rabbitmq::RabbitMq};
use tokio::{
    net::{TcpListener, TcpStream},
    task::JoinHandle,
    time::Instant,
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
use type_system::{
    knowledge::entity::{EntityId, id::EntityUuid},
    principal::actor_group::WebId,
};
use url::Url;
use uuid::Uuid;
use vaultrs::{
    api::transit::{KeyType, requests::CreateKeyRequest},
    client::{VaultClient, VaultClientSettingsBuilder},
    kv2, sys, transit,
};

/// A request that the receiver got.
#[derive(Debug, Clone)]
struct Received {
    at: Instant,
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

/// A receiver that serves HTTPS on `127.0.0.1` with a certificate of its own, records every
/// request, and answers `410` at `/gone`, `500` at `/failing`, `429` with `retry-after: 8` at
/// `/throttled`, `429` with `retry-after: 0` at `/impatient`, `429` with `retry-after: 120` at
/// `/patient`, and `200` anywhere else. It stops
/// accepting connections when it is dropped.
struct Receiver {
    address: SocketAddr,
    certificate: reqwest::Certificate,
    received: Arc<Mutex<Vec<Received>>>,
    server: JoinHandle<()>,
}

impl Receiver {
    async fn start() -> Self {
        let certified = rcgen::generate_simple_self_signed(["127.0.0.1".to_owned()])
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
        let router = Router::new()
            .route("/gone", post(|| async { StatusCode::GONE }))
            .route(
                "/failing",
                post(|| async { StatusCode::INTERNAL_SERVER_ERROR }),
            )
            .route(
                "/throttled",
                post(|| async { (StatusCode::TOO_MANY_REQUESTS, [(RETRY_AFTER, "8")]) }),
            )
            .route(
                "/impatient",
                post(|| async { (StatusCode::TOO_MANY_REQUESTS, [(RETRY_AFTER, "0")]) }),
            )
            .route(
                "/patient",
                post(|| async { (StatusCode::TOO_MANY_REQUESTS, [(RETRY_AFTER, "120")]) }),
            )
            .fallback(|| async { StatusCode::OK })
            .layer(middleware::from_fn_with_state(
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

    fn received(&self) -> Vec<Received> {
        self.received
            .lock()
            .expect("the receiver should not have panicked")
            .clone()
    }

    /// Waits until the receiver has got `count` requests, and returns them.
    async fn wait_for(&self, count: usize) -> Vec<Received> {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let received = self.received();
            if received.len() >= count {
                return received;
            }
            assert!(
                Instant::now() < deadline,
                "the receiver should get {count} requests, but got {}",
                received.len()
            );
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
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
            at: Instant::now(),
            headers: parts.headers.clone(),
            body: body.clone(),
        });
    next.run(Request::from_parts(parts, Body::from(body))).await
}

const VAULT_TOKEN: &str = "myroot";
const SECRET_MOUNT: &str = "secret";
const TRANSIT_MOUNT: &str = "transit";
const TRANSIT_KEY: &str = "webhooks";

/// A Vault in a container, with an `ed25519` Transit key and two `v1` secrets of one endpoint.
struct TestVault {
    _container: ContainerAsync<HashicorpVault>,
    address: Url,
    /// The public key of the Transit key, `whpk_` included.
    public_key: String,
    current_secret: SymmetricSecret,
    previous_secret: SymmetricSecret,
}

impl TestVault {
    async fn start() -> Self {
        let container = HashicorpVault::default()
            .start()
            .await
            .expect("Vault should start");
        let address = Url::parse(&format!(
            "http://{}:{}",
            container
                .get_host()
                .await
                .expect("Vault should have a host"),
            container
                .get_host_port_ipv4(8200)
                .await
                .expect("Vault should expose its port")
        ))
        .expect("the address should be a URL");
        let client = VaultClient::new(
            VaultClientSettingsBuilder::default()
                .address(&address)
                .token(VAULT_TOKEN)
                .build()
                .expect("the settings should be complete"),
        )
        .expect("the client should be set up");

        sys::mount::enable(&client, TRANSIT_MOUNT, "transit", None)
            .await
            .expect("Transit should be enabled");
        transit::key::create(
            &client,
            TRANSIT_MOUNT,
            TRANSIT_KEY,
            Some(CreateKeyRequest::builder().key_type(KeyType::Ed25519)),
        )
        .await
        .expect("the Transit key should be created");
        let key = transit::key::read(&client, TRANSIT_MOUNT, TRANSIT_KEY)
            .await
            .expect("the Transit key should be read");
        let vaultrs::api::transit::responses::ReadKeyData::Asymmetric(versions) = key.keys else {
            panic!("an `ed25519` key should have a public key");
        };
        let public_key = format!(
            "whpk_{}",
            versions
                .get("1")
                .expect("a new key should have version 1")
                .public_key
        );

        let current_secret = store_secret(&client, &secret_path("current")).await;
        let previous_secret = store_secret(&client, &secret_path("previous")).await;
        // A rotation that is over deletes the secret's latest version, and Vault then answers 404
        // with the secret's metadata.
        store_secret(&client, &secret_path("deleted")).await;
        kv2::delete_latest(&client, SECRET_MOUNT, &secret_path("deleted"))
            .await
            .expect("the secret should be deleted");

        Self {
            _container: container,
            address,
            public_key,
            current_secret,
            previous_secret,
        }
    }

    fn config(&self) -> VaultConfig {
        VaultConfig {
            address: self.address.clone(),
            token: Secret::from_string(VAULT_TOKEN.to_owned()),
            secret_mount: SECRET_MOUNT.to_owned(),
            transit_mount: TRANSIT_MOUNT.to_owned(),
            transit_key: TRANSIT_KEY.to_owned(),
            timeout: Duration::from_secs(10),
        }
    }
}

/// Generates a `v1` secret and stores it at `path`, as the HASH API stores one.
async fn store_secret(client: &VaultClient, path: &str) -> SymmetricSecret {
    let secret =
        SymmetricSecret::generate().expect("the random number generator should provide bytes");
    kv2::set(
        client,
        SECRET_MOUNT,
        path,
        &serde_json::json!({ "value": secret.to_secret().expose() }),
    )
    .await
    .expect("the secret should be stored");
    secret
}

/// `RabbitMQ` and Vault in containers, a receiver, a running worker, and a broker to publish with.
struct Setup {
    _rabbitmq: ContainerAsync<RabbitMq>,
    vault: TestVault,
    receiver: Receiver,
    publisher: Broker,
    worker: JoinHandle<Result<(), Report<QueueError>>>,
}

impl Setup {
    async fn start() -> Self {
        let (rabbitmq, vault, receiver) = tokio::join!(
            RabbitMq::default().with_tag("4.4-management").start(),
            TestVault::start(),
            Receiver::start(),
        );
        let rabbitmq = rabbitmq.expect("RabbitMQ should start");
        let url = format!(
            "amqp://{}:{}",
            rabbitmq
                .get_host()
                .await
                .expect("RabbitMQ should have a host"),
            rabbitmq
                .get_host_port_ipv4(5672)
                .await
                .expect("RabbitMQ should expose its port")
        );

        let worker = WebhookWorker::new(
            Broker::connect(&url)
                .await
                .expect("the worker should connect"),
            WebhookSender::new(SenderConfig {
                certificates: TrustedCertificates::Only(vec![receiver.certificate.clone()]),
                ..SenderConfig::default()
            })
            .expect("the sender should be set up"),
            Vault::connect(vault.config())
                .await
                .expect("the worker should connect to Vault"),
        );
        let worker = tokio::spawn(async move { worker.run().await });

        Self {
            _rabbitmq: rabbitmq,
            publisher: Broker::connect(&url)
                .await
                .expect("the publisher should connect"),
            vault,
            receiver,
            worker,
        }
    }

    /// A job that sends a change to the receiver's `path`, signed as `signature_scheme` says.
    fn job(&self, path: &str, signature_scheme: WebhookSignatureScheme) -> WebhookDelivery {
        WebhookDelivery {
            subscription_id: subscription_id(),
            url: Url::parse(&format!(
                "https://127.0.0.1:{}/{path}",
                self.receiver.address.port()
            ))
            .expect("the text should be a URL"),
            signature_scheme,
            event: WebhookEvent {
                event_type: EntityEventType::Created,
                entity_id: entity_id(),
                decision_time: Timestamp::now(),
            },
        }
    }

    /// Publishes `job` and returns the message ID its attempts should carry.
    async fn publish(&self, job: &WebhookDelivery) -> String {
        let job_id = Uuid::new_v4();
        self.publisher
            .publish(job_id, job)
            .await
            .expect("the job should be published");
        format!("msg_{job_id}")
    }
}

impl Drop for Setup {
    fn drop(&mut self) {
        self.worker.abort();
    }
}

fn entity_id() -> EntityId {
    EntityId {
        web_id: WebId::new(Uuid::new_v4()),
        entity_uuid: EntityUuid::new(Uuid::new_v4()),
        draft_id: None,
    }
}

/// The subscription of every job that a test publishes, which the test Vault holds the secrets of.
fn subscription_id() -> EntityId {
    EntityId {
        web_id: WebId::new(Uuid::from_u128(1)),
        entity_uuid: EntityUuid::new(Uuid::from_u128(2)),
        draft_id: None,
    }
}

/// The path of the subscription's secret `name` in the key-value engine.
fn secret_path(name: &str) -> String {
    let subscription = subscription_id();
    format!(
        "webhooks/{}/{}/{name}",
        subscription.web_id, subscription.entity_uuid
    )
}

fn v1() -> WebhookSignatureScheme {
    WebhookSignatureScheme::V1 {
        secret_paths: vec![secret_path("current"), secret_path("previous")],
    }
}

/// Spec: "Signature scheme", asymmetric, and "Webhook headers".
#[tokio::test(flavor = "multi_thread")]
async fn delivers_job_signed_by_transit() {
    let setup = Setup::start().await;
    let job = setup.job("hook", WebhookSignatureScheme::V2a);

    let message_id = setup.publish(&job).await;

    let [request] = setup
        .receiver
        .wait_for(1)
        .await
        .try_into()
        .expect("one request should arrive");
    assert_eq!(
        request.headers["webhook-id"], message_id,
        "the message ID should come from the job's ID"
    );
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&request.body)
            .expect("the payload should be JSON"),
        serde_json::json!({
            "type": "entity.created",
            "timestamp": job.event.decision_time,
            "data": { "id": job.event.entity_id },
        }),
        "the payload should be the one the `Webhook Subscription` type describes"
    );
    let endpoint_id = format!(
        "{}~{}",
        job.subscription_id.web_id, job.subscription_id.entity_uuid
    );
    WebhookAsymmetric::new(&endpoint_id, &[setup.vault.public_key.as_str()])
        .expect("the reference should accept the public key")
        .verify(&request.body, &request.headers)
        .expect("the reference should verify the request with the Transit key's public key");
}

/// Spec: "Signature scheme", symmetric, and secret rotation in "Webhook headers".
#[tokio::test(flavor = "multi_thread")]
async fn delivers_job_signed_with_secrets_in_vault() {
    let setup = Setup::start().await;

    // The secret that is not in Vault comes first: no path has to be there for the others to sign.
    let scheme = WebhookSignatureScheme::V1 {
        secret_paths: vec![
            secret_path("removed"),
            secret_path("current"),
            secret_path("previous"),
            secret_path("deleted"),
        ],
    };

    setup.publish(&setup.job("hook", scheme)).await;

    let [request] = setup
        .receiver
        .wait_for(1)
        .await
        .try_into()
        .expect("one request should arrive");
    for secret in [&setup.vault.current_secret, &setup.vault.previous_secret] {
        Webhook::new(secret.to_secret().expose())
            .expect("the reference should accept the secret")
            .verify(&request.body, &request.headers)
            .expect("the reference should verify the request with every secret of the endpoint");
    }
}

/// Spec: "Deliverability and reliability", and the unique identifier in "Webhook metadata".
#[tokio::test(flavor = "multi_thread")]
async fn retries_failed_job_as_same_message() {
    let setup = Setup::start().await;

    let message_id = setup.publish(&setup.job("failing", v1())).await;

    let requests = setup.receiver.wait_for(2).await;
    for request in &requests {
        assert_eq!(
            request.headers["webhook-id"], message_id,
            "every attempt should carry the message ID of the job"
        );
    }
}

/// Spec: `410 Gone`, in "Delivery success and failure".
#[tokio::test(flavor = "multi_thread")]
async fn acknowledges_gone_endpoint() {
    let setup = Setup::start().await;

    setup.publish(&setup.job("gone", v1())).await;
    setup.receiver.wait_for(1).await;
    let first_retry = WebhookDelivery::retry_delays()
        .first()
        .copied()
        .expect("`webhook.delivery` should retry");
    tokio::time::sleep(first_retry + Duration::from_secs(2)).await;

    assert_eq!(
        setup.receiver.received().len(),
        1,
        "a job whose endpoint is gone should not be retried"
    );
}

/// Spec: `429 Too Many Requests` and `retry-after`, in "Delivery success and failure".
#[tokio::test(flavor = "multi_thread")]
async fn waits_for_retry_after_of_throttled_endpoint() {
    let setup = Setup::start().await;

    setup.publish(&setup.job("throttled", v1())).await;

    // The endpoint asks for 8 seconds, longer than the queue's first delay.
    let [first, second] = setup
        .receiver
        .wait_for(2)
        .await
        .try_into()
        .expect("two attempts should arrive");
    let waited = second.at.duration_since(first.at);
    assert!(
        waited >= Duration::from_millis(7_500),
        "the retry should wait for `retry-after`, but came after {waited:?}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn waits_at_least_the_first_delay_despite_retry_after() {
    let setup = Setup::start().await;

    setup.publish(&setup.job("impatient", v1())).await;

    let [first, second] = setup
        .receiver
        .wait_for(2)
        .await
        .try_into()
        .expect("two attempts should arrive");
    let first_delay = WebhookDelivery::retry_delays()
        .first()
        .copied()
        .expect("`webhook.delivery` should retry");
    let waited = second.at.duration_since(first.at);
    assert!(
        waited >= first_delay.saturating_sub(Duration::from_millis(500)),
        "`retry-after: 0` should not make the retry come sooner than {first_delay:?}, but it came \
         after {waited:?}"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn waits_at_most_the_longest_pause_despite_retry_after() {
    let setup = Setup::start().await;

    setup.publish(&setup.job("patient", v1())).await;

    let [first, second] = setup
        .receiver
        .wait_for(2)
        .await
        .try_into()
        .expect("two attempts should arrive");
    let waited = second.at.duration_since(first.at);
    assert!(
        waited <= MAX_RETRY_PAUSE + Duration::from_secs(2),
        "`retry-after: 120` should not delay the retry past {MAX_RETRY_PAUSE:?}, but it came \
         after {waited:?}"
    );
}
