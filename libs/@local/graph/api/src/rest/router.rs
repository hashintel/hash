//! Assembly of the Graph HTTP APIs and their shared middleware.

use alloc::sync::Arc;
use core::pin::Pin;

use axum::{Extension, Router};
use hash_crypto::Secret;
use hash_graph_authorization::policies::store::{PolicyStore, PrincipalStore};
use hash_graph_embeddings::OpenAiEmbeddingClient;
use hash_graph_postgres_store::store::postgres::PostgresClient;
use hash_graph_store::{
    api_token::ApiTokenStore, filter::protection::PropertyProtectionFilterConfig, pool::StorePool,
};
use hash_middleware::{authentication::AuthenticationMetrics, rate_limit::RateLimiters};
use hash_temporal_client::TemporalClient;
use http::{
    HeaderName,
    header::{AUTHORIZATION, COOKIE},
};
use opentelemetry::metrics::Meter;
use sentry::integrations::tower::{NewSentryLayer, SentryHttpLayer};
use tower::ServiceBuilder;
use tower_http::sensitive_headers::SetSensitiveRequestHeadersLayer;
use type_system::ontology::json_schema::DomainValidator;

use super::{
    ApiState, PublicApiConfig,
    authentication::{self, api_token::ApiTokenRejection},
    cors::CorsConfig,
    documentation,
    legacy::{self, ApiConfig, QueryLogger, RestApiStore, entity::ClusteringContext, hashql},
    middleware::{self, Middleware},
    probe, rate_limit, telemetry,
};

pub struct Dependencies<S> {
    pub store: Arc<S>,
    pub temporal_client: Option<Arc<TemporalClient>>,
    pub embedding_client: Option<Arc<OpenAiEmbeddingClient>>,
    pub domain_regex: DomainValidator,
    pub query_logger: Option<QueryLogger>,
    pub api_config: ApiConfig,
    pub public_api_config: PublicApiConfig,
    pub session_auth: authentication::KratosSessionConfig,
    pub service_secret: Pin<Arc<Secret<str>>>,
    pub api_tokens: Option<Arc<authentication::api_token::ApiTokenIssuer>>,
    pub rate_limit: rate_limit::RateLimitConfig,
    pub cors: CorsConfig,
    pub meter: Meter,
    pub compiler: Arc<hashql::CompilerContext>,
    pub filter_protection: Arc<PropertyProtectionFilterConfig<'static>>,
    pub clustering: Arc<ClusteringContext>,
}

/// Builds the Graph HTTP router with legacy routes, public and internal APIs, and documentation.
///
/// # Panics
///
/// Panics when called outside a Tokio runtime, if two route groups serve the same path, if an
/// OpenAPI document does not generate or serialize, or if the documentation routes cannot be built
/// from the embedded Scalar bundle and configuration.
pub fn router<S>(dependencies: Dependencies<S>) -> Router
where
    S: StorePool + Send + Sync + 'static,
    for<'pool> S::Store<'pool>:
        RestApiStore + PrincipalStore + PolicyStore + ApiTokenStore + AsRef<PostgresClient>,
{
    let public_provider = Arc::new(authentication::build_api_token_provider(
        dependencies.api_tokens.clone(),
        &dependencies.store,
    ));
    let internal_provider = Arc::new((
        ApiTokenRejection,
        authentication::build_session_providers(
            dependencies.session_auth,
            &dependencies.store,
            &dependencies.meter,
        ),
    ));
    let legacy_provider = Arc::new((
        ApiTokenRejection,
        authentication::build_explicit_providers(
            Pin::clone(&dependencies.service_secret),
            &dependencies.store,
        ),
    ));
    let rate_limit_config =
        hash_middleware::rate_limit::RateLimitConfig::from(&dependencies.rate_limit);
    let middleware = Middleware {
        public_provider,
        internal_provider,
        legacy_provider,
        service_secret: dependencies.service_secret,
        authentication_metrics: Arc::new(AuthenticationMetrics::new(&dependencies.meter)),
        rate_limiters: RateLimiters::start(&rate_limit_config, &dependencies.meter),
        cors: dependencies.cors,
    };

    let state = ApiState::new(
        Arc::clone(&dependencies.store),
        dependencies.temporal_client.clone(),
        dependencies.public_api_config,
    );
    let apis = super::apis::<S>()
        .map(|api| api.with_state(state.clone()))
        .collect::<Vec<_>>();
    let documentation = documentation::routes(&apis);

    // Only the legacy routes read dependencies as extensions, the public and internal APIs read
    // them through `ApiState`.
    let mut legacy_routes = legacy::routes::<S>()
        .layer(Extension(dependencies.store))
        .layer(Extension(dependencies.temporal_client))
        .layer(Extension(dependencies.embedding_client))
        .layer(Extension(dependencies.domain_regex))
        .layer(Extension(dependencies.api_config))
        .layer(Extension(dependencies.api_tokens))
        .layer(Extension(dependencies.compiler))
        .layer(Extension(dependencies.filter_protection))
        .layer(Extension(dependencies.clustering));
    if let Some(query_logger) = dependencies.query_logger {
        legacy_routes = legacy_routes.layer(Extension(query_logger));
    }

    // The tracing layer sits inside the Sentry layers: the errors it logs reach Sentry through the
    // request's hub, which attaches the request to them.
    let router = middleware
        .assemble(legacy_routes, apis, documentation)
        .layer(telemetry::layer());

    merge_probe(layer_sentry(router))
}

/// Wraps the router in a Sentry hub per request, which records the request on its transaction and
/// attaches it to every error event the request reports.
///
/// The request headers that carry a credential are marked sensitive before [`SentryHttpLayer`]
/// reads them, which leaves them out of both. Sentry leaves out `Authorization` and `Cookie` by
/// name on its own, but not the `X-Session-Token` Kratos sessions are sent in.
fn layer_sentry(router: Router) -> Router {
    router.layer(
        ServiceBuilder::new()
            .layer(SetSensitiveRequestHeadersLayer::new([
                AUTHORIZATION,
                COOKIE,
                // `SESSION_TOKEN_HEADER`, lowercased as `from_static` requires.
                HeaderName::from_static("x-session-token"),
            ]))
            .layer(NewSentryLayer::new_from_top())
            .layer(SentryHttpLayer::default().enable_transaction()),
    )
}

/// Merges the health probe after the layers, so it carries no budget, no span, and no extensions.
///
/// The probe carries the default `Cache-Control` like every other response.
fn merge_probe(router: Router) -> Router {
    router.merge(
        probe::router()
            .method_not_allowed_fallback(middleware::method_not_allowed)
            .layer(middleware::default_cache_control()),
    )
}

#[cfg(test)]
mod tests {
    use axum::{Router, body::Body};
    use hash_graph_authentication::kratos::SESSION_TOKEN_HEADER;
    use http::{
        Method, Request, StatusCode,
        header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, COOKIE, USER_AGENT},
    };
    use sentry::{
        ClientOptions,
        protocol::{Envelope, EnvelopeItem, Request as SentryRequest},
    };
    use tower::ServiceExt as _;

    use super::{layer_sentry, merge_probe};
    use crate::rest::probe::HEALTH_PATH;

    /// Sends one request carrying every credential the Graph accepts through the Sentry layers,
    /// with a handler that reports an error, and returns the request recorded on the error event
    /// and the one recorded on the transaction.
    fn capture_sentry_requests() -> (SentryRequest, SentryRequest) {
        let envelopes = sentry::test::with_captured_envelopes_options(
            || {
                let router = layer_sentry(Router::new().route(
                    "/",
                    axum::routing::get(|| async {
                        sentry::capture_message("request failed", sentry::Level::Error);
                        StatusCode::INTERNAL_SERVER_ERROR
                    }),
                ));

                // Header names are case-insensitive, so the request spells this one differently
                // from `SESSION_TOKEN_HEADER`.
                let request = Request::builder()
                    .uri("/")
                    .header("X-SESSION-TOKEN", "session-token")
                    .header(AUTHORIZATION, "Bearer api-token")
                    .header(COOKIE, "ory_kratos_session=session-cookie")
                    .header(USER_AGENT, "graph-test")
                    .body(Body::empty())
                    .expect("the request should build");

                // A current-thread runtime polls the request on this thread, whose hub is the one
                // capturing envelopes.
                tokio::runtime::Builder::new_current_thread()
                    .build()
                    .expect("the runtime should build")
                    .block_on(router.oneshot(request))
                    .expect("the router should answer");
            },
            ClientOptions {
                traces_sample_rate: 1.0,
                ..ClientOptions::default()
            },
        );

        let mut event_request = None;
        let mut transaction_request = None;
        for item in envelopes.iter().flat_map(Envelope::items) {
            if let EnvelopeItem::Event(event) = item {
                event_request.clone_from(&event.request);
            }
            if let EnvelopeItem::Transaction(transaction) = item {
                transaction_request.clone_from(&transaction.request);
            }
        }

        (
            event_request.expect("the error event should carry the request"),
            transaction_request.expect("the transaction should carry the request"),
        )
    }

    /// Asserts that the request Sentry recorded carries no credential, but does carry the
    /// request's other headers.
    fn assert_credentials_omitted(kind: &str, request: &SentryRequest) {
        for credential in [
            SESSION_TOKEN_HEADER,
            AUTHORIZATION.as_str(),
            COOKIE.as_str(),
        ] {
            assert!(
                !request
                    .headers
                    .keys()
                    .any(|name| name.eq_ignore_ascii_case(credential)),
                "the {kind} should not carry `{credential}`, but carries {:?}",
                request.headers
            );
        }
        assert_eq!(
            request.headers.get(USER_AGENT.as_str()).map(String::as_str),
            Some("graph-test"),
            "the {kind} should carry the request's other headers"
        );
    }

    #[test]
    fn sentry_event_credentials_omitted() {
        let (event_request, _) = capture_sentry_requests();

        assert_credentials_omitted("error event", &event_request);
    }

    #[test]
    fn sentry_transaction_credentials_omitted() {
        let (_, transaction_request) = capture_sentry_requests();

        assert_credentials_omitted("transaction", &transaction_request);
    }

    #[tokio::test]
    async fn probe_method_not_allowed() {
        let request = Request::builder()
            .method(Method::POST)
            .uri(HEALTH_PATH)
            .body(Body::empty())
            .expect("the request should build");

        let response = merge_probe(Router::new())
            .oneshot(request)
            .await
            .expect("the router should answer");

        assert_eq!(
            response.status(),
            StatusCode::METHOD_NOT_ALLOWED,
            "the probe should answer 405 to a method it does not serve"
        );
        assert_eq!(
            response.headers()[CONTENT_TYPE],
            "application/problem+json",
            "the probe should answer the same problem document as the APIs"
        );
    }

    /// The probe's answer and its `405` carry the default `Cache-Control` like every other
    /// response.
    #[tokio::test]
    async fn probe_cache_control() {
        for method in [Method::GET, Method::POST] {
            let request = Request::builder()
                .method(&method)
                .uri(HEALTH_PATH)
                .body(Body::empty())
                .expect("the request should build");

            let response = merge_probe(Router::new())
                .oneshot(request)
                .await
                .expect("the router should answer");

            assert_eq!(
                response.headers().get(CACHE_CONTROL),
                Some(&http::HeaderValue::from_static("private, no-store")),
                "the probe's {} to {method} should carry the default",
                response.status()
            );
        }
    }
}
