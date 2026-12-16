//! Assembly of the Graph HTTP APIs and their shared middleware.

use alloc::sync::Arc;
use core::pin::Pin;

use axum::{Extension, Router};
use hash_crypto::Secret;
use hash_graph_embeddings::OpenAiEmbeddingClient;
use hash_graph_postgres_store::store::postgres::PostgresClient;
use hash_graph_store::{filter::protection::PropertyProtectionFilterConfig, pool::StorePool};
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
    ApiState, CompilerState, PublicApiConfig,
    authentication::{self, api_token::ApiTokenRejection},
    cors::CorsConfig,
    documentation,
    legacy::{self, ApiConfig, QueryLogger, RestApiStore, entity::ClusteringContext},
    middleware::{self, Middleware},
    probe, rate_limit,
    request::RequestMetrics,
    stores::StoreAccess,
    telemetry,
};
use crate::rest::request::CallerContext;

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
    pub compiler: Arc<CompilerState>,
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
    for<'pool> S::Store<'pool, CallerContext>: RestApiStore,
    for<'pool> S::Store<'pool, CallerContext>: AsRef<PostgresClient>,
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
        request_metrics: RequestMetrics::new(&dependencies.meter),
        cors: dependencies.cors,
    };

    let stores = StoreAccess::new(
        Arc::clone(&dependencies.store),
        dependencies.temporal_client.clone(),
    );
    let state = ApiState::new(
        stores.clone(),
        dependencies.public_api_config,
        dependencies.compiler,
        dependencies.filter_protection,
    );

    let apis = super::apis::<S>()
        .map(|api| api.with_state(state.clone()))
        .collect::<Vec<_>>();
    let documentation = documentation::routes(&apis);

    // The legacy routes reach the store through `StoreAccess` and read every other dependency as
    // an extension, the public and internal APIs read them through `ApiState`.
    let mut legacy_routes = legacy::routes::<S>()
        .with_state(stores)
        .layer(Extension(dependencies.embedding_client))
        .layer(Extension(dependencies.domain_regex))
        .layer(Extension(dependencies.api_config))
        .layer(Extension(dependencies.api_tokens))
        .layer(Extension(dependencies.clustering));
    if let Some(query_logger) = dependencies.query_logger {
        legacy_routes = legacy_routes.layer(Extension(query_logger));
    }

    // The tracing layer sits inside the Sentry layers: the errors it logs reach Sentry through the
    // request's hub, which attaches the request to them.
    //
    // The headers that carry a credential are marked sensitive before `SentryHttpLayer` reads
    // them, which leaves them out of the request it records on transactions and error events.
    // Sentry leaves out `Authorization` and `Cookie` by name on its own, but not the
    // `X-Session-Token` Kratos sessions are sent in, nor the `X-Origin-Secret` the Cloudflare
    // proxies send to the load balancers in front of our services.
    let router = middleware
        .assemble(legacy_routes, apis, documentation)
        .layer(telemetry::layer())
        .layer(
            ServiceBuilder::new()
                .layer(SetSensitiveRequestHeadersLayer::new([
                    AUTHORIZATION,
                    COOKIE,
                    // `SESSION_TOKEN_HEADER`, lowercased as `from_static` requires.
                    HeaderName::from_static("x-session-token"),
                    HeaderName::from_static("x-origin-secret"),
                ]))
                .layer(NewSentryLayer::new_from_top())
                .layer(SentryHttpLayer::default().enable_transaction()),
        );

    merge_probe(router)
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
    use http::{
        Method, Request, StatusCode,
        header::{CACHE_CONTROL, CONTENT_TYPE},
    };
    use tower::ServiceExt as _;

    use super::merge_probe;
    use crate::rest::probe::HEALTH_PATH;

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
