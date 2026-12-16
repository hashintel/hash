//! The ID the Graph answers every request with, and what it learns about the request's client.
//!
//! [`capture`] wraps the layers [`Middleware::assemble`] adds, apart from the default
//! `Cache-Control`, and runs inside the request's telemetry span, on which it records the ID. It
//! reads the client of a request into a [`ClientRequest`] extension and answers every response it
//! wraps, rejections included, with the ID of the request. A request presenting the service secret
//! brings the ID of the client request it serves. The health probe is merged outside it and carries
//! no ID.
//!
//! [`Middleware::assemble`]: super::middleware::Middleware::assemble

use alloc::sync::Arc;
use core::{future, net::IpAddr, pin::Pin};

use aide::OperationInput;
use axum::{
    extract::{FromRequestParts, Request, State},
    middleware::Next,
    response::Response,
};
use hash_crypto::Secret;
use hash_graph_audit::{ClientRequest, RequestId, StoreContext};
use hash_middleware::{
    authentication::service_secret::presents_service_secret,
    problem::InternalServerError,
    rate_limit::{ClientIpSource, UnreadableAddress},
    response::{problem_response, status_problem},
    telemetry::REQUEST_ID_FIELD,
};
use http::{
    HeaderMap, HeaderName, HeaderValue, Method, StatusCode, header::USER_AGENT, request::Parts,
};
use opentelemetry::{
    KeyValue,
    metrics::{Counter, Meter},
};
use problematic::{Answer, Expose, Problem, Rejection, Variant};
use type_system::{principal::actor::ActorId, provenance::UserAgent};
use uuid::Uuid;

/// The context the store of a request made by an actor acts in.
pub type CallerContext = StoreContext<ActorId, ClientRequest>;

/// The header a response carries the ID of its request in, and a request presenting the service
/// secret the ID it brings.
pub(super) static REQUEST_ID: HeaderName = HeaderName::from_static("request-id");

/// The instruments [`capture`] records on.
#[derive(Clone)]
pub(super) struct RequestMetrics {
    client_addresses: Counter<u64>,
}

impl RequestMetrics {
    pub(super) fn new(meter: &Meter) -> Self {
        Self {
            client_addresses: meter
                .u64_counter("hash.request.client_addresses")
                .with_description("Requests by whether the address of their client could be read")
                .with_unit("{request}")
                .build(),
        }
    }
}

/// The state of [`capture`].
#[derive(Clone)]
pub(super) struct Capture {
    /// The source the client's address is read from: on the API server the one the rate limits
    /// read, on the admin server the address of the connection.
    pub client_ip_source: ClientIpSource,
    /// The secret whose presenters bring the ID of the request they serve.
    pub service_secret: Pin<Arc<Secret<str>>>,
    pub metrics: RequestMetrics,
}

/// Reads the client of `request` into a [`ClientRequest`] extension, and answers the request with
/// its ID in [`REQUEST_ID`].
///
/// A request presenting the service secret keeps the ID it brings in [`REQUEST_ID`]; one bringing
/// a value that is not a UUID is answered with `400 Bad Request`. Every other request gets an ID of
/// its own.
pub(super) async fn capture(
    State(Capture {
        client_ip_source,
        service_secret,
        metrics,
    }): State<Capture>,
    mut request: Request,
    next: Next,
) -> Response {
    let from_service = presents_service_secret(request.headers(), &service_secret);
    let (forwarded, rejection) = match forwarded_request_id(request.headers(), from_service) {
        Ok(forwarded) => (forwarded, None),
        Err(MalformedRequestId) => (
            None,
            Some(problem_response(
                &status_problem(StatusCode::BAD_REQUEST).with_detail("`Request-Id` is not a UUID"),
            )),
        ),
    };
    let id = forwarded.unwrap_or_else(|| RequestId::new(Uuid::now_v7()));
    tracing::Span::current().record(REQUEST_ID_FIELD, tracing::field::display(id));

    let client_ip = client_ip_source.client_address(&request);
    metrics.client_addresses.add(
        1,
        &[KeyValue::new(
            "outcome",
            address_outcome(client_ip, from_service),
        )],
    );
    let client_request = ClientRequest {
        id,
        client_ip: client_ip.ok(),
        user_agent: user_agent(request.headers()),
    };

    let mut response = if let Some(rejection) = rejection {
        rejection
    } else {
        request.extensions_mut().insert(client_request);
        next.run(request).await
    };

    let mut buffer = Uuid::encode_buffer();
    response.headers_mut().insert(
        REQUEST_ID.clone(),
        HeaderValue::from_str(Uuid::from(id).hyphenated().encode_lower(&mut buffer))
            .expect("a UUID should be a valid header value"),
    );
    response
}

/// A request presenting the service secret brings a [`REQUEST_ID`] that is not a UUID.
struct MalformedRequestId;

/// The outcome [`RequestMetrics`] counts the reading of a client's address under.
///
/// A service presenting the service secret without the configured header calls on its own behalf,
/// not for a client, and is counted as `service` rather than `header_missing`.
const fn address_outcome(
    client_ip: Result<IpAddr, UnreadableAddress>,
    from_service: bool,
) -> &'static str {
    match client_ip {
        Ok(_) => "read",
        Err(UnreadableAddress::HeaderMissing) if from_service => "service",
        Err(reason) => reason.as_str(),
    }
}

/// The ID a request presenting the service secret brings in [`REQUEST_ID`].
///
/// [`None`] for a request that brings none or does not present the secret.
fn forwarded_request_id(
    headers: &HeaderMap,
    from_service: bool,
) -> Result<Option<RequestId>, MalformedRequestId> {
    if !from_service {
        return Ok(None);
    }
    let Some(value) = headers.get(&REQUEST_ID) else {
        return Ok(None);
    };
    value
        .to_str()
        .ok()
        .and_then(|value| Uuid::try_parse(value).ok())
        .map(|uuid| Some(RequestId::new(uuid)))
        .ok_or_else(|| {
            tracing::warn!(
                "a request presenting the service secret brings a `Request-Id` that is not a UUID"
            );
            MalformedRequestId
        })
}

/// The `User-Agent` header of a request.
///
/// A header that is empty or not visible ASCII is left out.
pub(super) fn user_agent(headers: &HeaderMap) -> Option<UserAgent> {
    headers
        .get(USER_AGENT)?
        .to_str()
        .ok()
        .filter(|user_agent| !user_agent.is_empty())
        .map(UserAgent::new)
}

/// The client of a request, as [`capture`] read it.
///
/// Rejects the request on routes without [`capture`].
pub(super) struct Client(pub ClientRequest);

/// [`Client`] was extracted on a route without [`capture`].
///
/// Answered as an internal error: the fault is the router's wiring, never the request.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("`Client` extracted on `{method} {path}` without the layer capturing the client")]
pub(super) struct ClientNotCaptured {
    method: Method,
    path: String,
}

/// The ways [`Client`] rejects a request.
pub(super) struct ClientProblem;

impl Problem for ClientProblem {
    const VARIANTS: &'static [Variant] = &[Variant::of::<InternalServerError>()];
}

impl Expose<ClientProblem> for ClientNotCaptured {
    fn expose(&self) -> Answer<'_, ClientProblem> {
        Answer::new(InternalServerError)
    }
}

impl<S: Sync> FromRequestParts<S> for Client {
    type Rejection = Rejection<ClientProblem>;

    fn from_request_parts(
        parts: &mut Parts,
        _state: &S,
    ) -> impl Future<Output = Result<Self, Self::Rejection>> + Send {
        future::ready(
            parts
                .extensions
                .get::<ClientRequest>()
                .cloned()
                .map(Self)
                .ok_or_else(|| {
                    Rejection::from(ClientNotCaptured {
                        method: parts.method.clone(),
                        path: parts.uri.path().to_owned(),
                    })
                }),
        )
    }
}

impl OperationInput for Client {}

#[cfg(test)]
mod tests {
    use axum::{Router, body::Body, extract::Request, routing::get};
    use hash_middleware::rate_limit::UnreadableAddress;
    use http::{HeaderMap, HeaderValue, StatusCode, header::USER_AGENT};
    use tower::ServiceExt as _;
    use type_system::provenance::UserAgent;

    use super::{Client, address_outcome, user_agent};

    /// A service without the configured header counts apart from a client whose proxy left it
    /// out; any other reason counts as itself.
    #[test]
    fn address_outcome_of_a_service() {
        assert_eq!(
            address_outcome(Err(UnreadableAddress::HeaderMissing), true),
            "service"
        );
        assert_eq!(
            address_outcome(Err(UnreadableAddress::HeaderMissing), false),
            "header_missing"
        );
        assert_eq!(
            address_outcome(Err(UnreadableAddress::Unparsable), true),
            "unparsable"
        );
    }

    /// A route served without [`capture`](super::capture) answers `500` rather than a client of
    /// its own making.
    #[tokio::test]
    async fn client_not_captured() {
        let response = Router::new()
            .route("/", get(async |Client(_): Client| "ok"))
            .oneshot(
                Request::builder()
                    .uri("/")
                    .body(Body::empty())
                    .expect("the request should build"),
            )
            .await
            .expect("the router should answer");

        assert_eq!(response.status(), StatusCode::INTERNAL_SERVER_ERROR);
    }

    fn headers(value: HeaderValue) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(USER_AGENT, value);
        headers
    }

    #[test]
    fn user_agent_present() {
        assert_eq!(
            user_agent(&headers(HeaderValue::from_static("agent"))),
            Some(UserAgent::new("agent")),
            "a header of visible ASCII should give its user agent"
        );
    }

    #[test]
    fn user_agent_empty() {
        assert_eq!(
            user_agent(&headers(HeaderValue::from_static(""))),
            None,
            "an empty header should count as no user agent"
        );
    }

    #[test]
    fn user_agent_non_ascii() {
        assert_eq!(
            user_agent(&headers(
                HeaderValue::from_bytes("caf\u{e9}".as_bytes()).expect("should be a header value")
            )),
            None,
            "a header that is not visible ASCII should give no user agent"
        );
    }
}
