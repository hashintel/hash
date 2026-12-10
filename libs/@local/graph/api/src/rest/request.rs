//! The ID the Graph answers every request with, and what it learns about the request's client.
//!
//! [`capture`] wraps every other layer of the API router: it reads the client of a request into a
//! [`ClientRequest`] extension and answers every response, rejections included, with the ID of the
//! request.
//! [`adopt`] covers the legacy routes, whose callers forward requests made to them: a request
//! presenting the service secret is answered with the ID it brings.

use alloc::sync::Arc;
use core::{future, pin::Pin};
use std::sync::OnceLock;

use aide::OperationInput;
use axum::{
    extract::{FromRequestParts, Request, State},
    middleware::Next,
    response::Response,
};
use hash_crypto::Secret;
use hash_graph_audit::{ClientRequest, RequestId};
use hash_middleware::{
    authentication::service_secret::presents_service_secret,
    problem::InternalServerError,
    rate_limit::{ClientIpSource, UnreadableAddress},
    response::{problem_response, status_problem},
    telemetry::REQUEST_ID_FIELD,
};
use http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header::USER_AGENT, request::Parts};
use opentelemetry::{
    KeyValue,
    metrics::{Counter, Meter},
};
use problematic::{ProblemDetails, ProblemVariant as _};
use type_system::provenance::UserAgent;
use uuid::Uuid;

/// The header a response carries the ID of its request in, and a request forwarded to a legacy
/// route the ID it brings.
pub(super) static REQUEST_ID: HeaderName = HeaderName::from_static("request-id");

/// The ID [`adopt`] took over, which [`capture`] answers the request with.
///
/// It travels in the request's extensions rather than the response's, because the response to a
/// panic is built outside [`adopt`].
#[derive(Clone, Default)]
struct AdoptedRequestId(Arc<OnceLock<RequestId>>);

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
    /// The source the client's address is read from, the one the rate limits read.
    pub client_ip_source: ClientIpSource,
    pub metrics: RequestMetrics,
}

/// Reads the client of `request` into a [`ClientRequest`] extension, and answers the request with
/// its ID in [`REQUEST_ID`].
pub(super) async fn capture(
    State(Capture {
        client_ip_source,
        metrics,
    }): State<Capture>,
    mut request: Request,
    next: Next,
) -> Response {
    let id = RequestId::new(Uuid::now_v7());
    tracing::Span::current().record(REQUEST_ID_FIELD, tracing::field::display(id));

    let client_ip = client_ip_source.client_address(&request);
    metrics.client_addresses.add(
        1,
        &[KeyValue::new(
            "outcome",
            client_ip.map_or_else(UnreadableAddress::as_str, |_| "read"),
        )],
    );
    let client_request = ClientRequest {
        id,
        client_ip: client_ip.ok(),
        user_agent: user_agent(request.headers()),
    };
    let adopted = AdoptedRequestId::default();
    request.extensions_mut().insert(client_request);
    request.extensions_mut().insert(adopted.clone());

    let mut response = next.run(request).await;

    let id = adopted.0.get().copied().unwrap_or(id);
    let mut buffer = Uuid::encode_buffer();
    response.headers_mut().insert(
        REQUEST_ID.clone(),
        HeaderValue::from_str(Uuid::from(id).hyphenated().encode_lower(&mut buffer))
            .expect("a UUID should be a valid header value"),
    );
    response
}

/// Answers a request presenting the service secret with the ID it brings in [`REQUEST_ID`].
///
/// A request bringing a value that is not a UUID is answered with `400 Bad Request`. A request
/// bringing none, or not presenting the service secret, keeps the ID [`capture`] gave it.
pub(super) async fn adopt(
    State(service_secret): State<Pin<Arc<Secret<str>>>>,
    mut request: Request,
    next: Next,
) -> Response {
    if !presents_service_secret(request.headers(), &service_secret) {
        return next.run(request).await;
    }
    let Some(value) = request.headers().get(&REQUEST_ID) else {
        return next.run(request).await;
    };
    let Some(id) = value
        .to_str()
        .ok()
        .and_then(|value| Uuid::try_parse(value).ok())
        .map(RequestId::new)
    else {
        tracing::warn!(
            "a request presenting the service secret brings a `Request-Id` that is not a UUID"
        );
        return problem_response(
            &status_problem(StatusCode::BAD_REQUEST).with_detail("`Request-Id` is not a UUID"),
        );
    };

    let adopted = request.extensions().get::<AdoptedRequestId>().cloned();
    let (Some(AdoptedRequestId(adopted)), Some(client_request)) =
        (adopted, request.extensions_mut().get_mut::<ClientRequest>())
    else {
        tracing::error!(
            path = request.uri().path(),
            "the route is served without the layer capturing the client"
        );
        return next.run(request).await;
    };
    client_request.id = id;
    adopted.get_or_init(|| id);
    tracing::Span::current().record(REQUEST_ID_FIELD, tracing::field::display(id));
    next.run(request).await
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

/// The client of a request, as [`capture`] read it, with the ID [`adopt`] took over on the legacy
/// routes.
///
/// Rejects the request on routes without [`capture`].
pub(super) struct Client(pub ClientRequest);

impl<S: Sync> FromRequestParts<S> for Client {
    type Rejection = Response;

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
                    tracing::error!(
                        method = %parts.method,
                        path = parts.uri.path(),
                        "the route is served without the layer capturing the client"
                    );
                    problem_response(
                        &ProblemDetails::from(InternalServerError::TYPE)
                            .with_detail(InternalServerError.to_string()),
                    )
                }),
        )
    }
}

impl OperationInput for Client {}

#[cfg(test)]
mod tests {
    use http::{HeaderMap, HeaderValue, header::USER_AGENT};
    use type_system::provenance::UserAgent;

    use super::user_agent;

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
