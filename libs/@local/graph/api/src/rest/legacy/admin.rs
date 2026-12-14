//! Admin API routes for database management operations.
//!
//! Served on a dedicated port (default: 4001, configured via `HASH_GRAPH_ADMIN_PORT`), separate
//! from the main Graph API.
//!
//! # Endpoints
//!
//! | Method   | Path               | Availability                   |
//! |----------|--------------------|--------------------------------|
//! | `GET`    | `/health`          | Always                         |
//! | `POST`   | `/entities/delete` | Always                         |
//! | `POST`   | `/users/delete`    | Always                         |
//! | `POST`   | `/snapshot`        | `unsafe-dev-endpoints` feature |
//! | `DELETE` | `/accounts`        | `unsafe-dev-endpoints` feature |
//! | `DELETE` | `/data-types`      | `unsafe-dev-endpoints` feature |
//! | `DELETE` | `/entity-types`    | `unsafe-dev-endpoints` feature |
//! | `DELETE` | `/property-types`  | `unsafe-dev-endpoints` feature |
//!
//! # Authentication
//!
//! All routes except `/health` run behind [`AuthenticationLayer`], with the operator
//! chain: Cloudflare Access JWT, then service delegation. A Kratos session does **not**
//! authenticate here — these endpoints erase entities and delete users, and the handlers do not
//! authorize beyond requiring some actor, so operators arrive through Access and internal services
//! through the shared secret.
//!
//! # Operational runbook
//!
//! See the [Graph Admin API] Notion page for access instructions and troubleshooting.
//! **Update that page when endpoints or authentication behaviour change.**
//!
//! [Graph Admin API]: https://www.notion.so/hashintel/Graph-Admin-API-31a3c81fe02480f792c9d7bedfdc49db

use alloc::sync::Arc;
use core::pin::Pin;

use axum::{Extension, Json, Router, middleware, routing::post};
#[cfg(feature = "unsafe-dev-endpoints")]
use axum::{body::Body, routing::delete};
use error_stack::Report;
#[cfg(feature = "unsafe-dev-endpoints")]
use futures::TryStreamExt as _;
#[cfg(feature = "unsafe-dev-endpoints")]
use hash_codec::bytes::JsonLinesDecoder;
use hash_crypto::Secret;
#[cfg(feature = "unsafe-dev-endpoints")]
use hash_graph_postgres_store::snapshot::SnapshotStore;
use hash_graph_postgres_store::store::PostgresStorePool;
#[cfg(feature = "unsafe-dev-endpoints")]
use hash_graph_store::pool::StorePool as _;
use hash_graph_store::{
    entity::{DeleteEntitiesParams, DeletionSummary, EntityStore as _},
    user_deletion::{self, UserDeletionError},
};
#[cfg(feature = "unsafe-dev-endpoints")]
use hash_middleware::authentication::ServiceSecretLayer;
use hash_middleware::{
    authentication::{AuthenticationLayer, Challenge, provider::AuthenticationProvider},
    rate_limit::ClientIpSource,
};
use hash_status::{Status, StatusCode};
use opentelemetry::metrics::Meter;
use serde::Deserialize as _;
#[cfg(feature = "unsafe-dev-endpoints")]
use tokio::io;
#[cfg(feature = "unsafe-dev-endpoints")]
use tokio_util::{codec::FramedRead, io::StreamReader};
use type_system::principal::actor::{ActorId, UserId};
use uuid::Uuid;

use super::{
    AuthenticatedActorId,
    status::{BoxedResponse, report_to_response, status_to_response},
};
use crate::{
    email_subscription::MailchimpSubscriptionProvider,
    identity_provider::{EmailLookupError, KratosIdentityProvider},
    oauth_provider::HydraOAuthProvider,
    rest::{
        authentication, probe,
        request::{Capture, RequestMetrics, capture},
        stores::{RequestStores, StoreAccess},
        telemetry,
    },
};

/// HTTP timeout for the Kratos admin client.
const KRATOS_HTTP_TIMEOUT: core::time::Duration = core::time::Duration::from_secs(10);

/// Configuration for external identity services passed to admin routes.
#[derive(Debug, Clone)]
pub struct ExternalServicesConfig {
    pub kratos_admin_url: reqwest::Url,
    pub hydra_admin_url: reqwest::Url,
    pub mailchimp_api_key: Option<Pin<Arc<Secret<str>>>>,
    pub mailchimp_list_id: Option<String>,
}

/// Creates the admin API router.
///
/// `/entities/delete` and `/users/delete` authenticate through the given provider chain and
/// require an actor.
///
/// The bulk destructive endpoints (`/snapshot`, `/accounts`, `/data-types`, `/property-types`,
/// `/entity-types`) exist only in builds with the `unsafe-dev-endpoints` feature. They must work
/// on a store with no principals, so they take no actor — the service secret is their only gate.
///
/// `/health` is open.
pub fn routes<P>(
    store_pool: Arc<PostgresStorePool>,
    authentication_provider: Arc<P>,
    #[cfg_attr(
        not(feature = "unsafe-dev-endpoints"),
        expect(
            unused_variables,
            clippy::needless_pass_by_value,
            reason = "only the unsafe dev endpoints check the secret"
        )
    )]
    service_secret: Pin<Arc<Secret<str>>>,
    meter: &Meter,
    external_services: ExternalServicesConfig,
) -> Router
where
    P: AuthenticationProvider<ActorId> + 'static,
{
    let authentication_metrics = Arc::new(authentication::AuthenticationMetrics::new(meter));
    let capture_state = Capture {
        client_ip_source: ClientIpSource::ConnectInfo,
        service_secret: Pin::clone(&service_secret),
        metrics: RequestMetrics::new(meter),
    };

    #[cfg(feature = "unsafe-dev-endpoints")]
    let dev_pool = Arc::clone(&store_pool);

    let protected = Router::new()
        .route("/entities/delete", post(delete_entities))
        .route("/users/delete", post(delete_user));

    let kratos = Arc::new(KratosIdentityProvider::new(
        external_services.kratos_admin_url.clone(),
        KRATOS_HTTP_TIMEOUT,
    ));

    #[cfg(feature = "unsafe-dev-endpoints")]
    let secret_layer = ServiceSecretLayer {
        service_secret,
        metrics: Arc::clone(&authentication_metrics),
    };

    let router = protected
        .route_layer(AuthenticationLayer::<_, ActorId> {
            provider: authentication_provider,
            metrics: authentication_metrics,
            bootstrap: None,
            challenge: Challenge::Service,
            caller: core::marker::PhantomData,
        })
        .with_state(StoreAccess::new(store_pool, None));

    // Layering an empty router panics, so the group only exists with its routes. Only these
    // routes take the pool itself; every other route acquires through `RequestStores`.
    #[cfg(feature = "unsafe-dev-endpoints")]
    let router = router.merge(
        Router::new()
            .route("/snapshot", post(restore_snapshot))
            .route("/accounts", delete(delete_accounts))
            .route("/data-types", delete(delete_data_types))
            .route("/property-types", delete(delete_property_types))
            .route("/entity-types", delete(delete_entity_types))
            .route_layer(secret_layer)
            .layer(Extension(dev_pool)),
    );

    router
        .fallback(|| async {
            status_to_response(Status::<()>::new(
                StatusCode::NotFound,
                Some("endpoint not found".to_owned()),
                vec![],
            ))
        })
        .layer(middleware::from_fn_with_state(capture_state, capture))
        .layer(telemetry::layer())
        .layer(Extension(Arc::new(external_services)))
        .layer(Extension(kratos))
        .layer(Extension(Arc::new(reqwest::Client::new())))
        .merge(probe::router())
}

#[derive(Debug, derive_more::Display, derive_more::Error)]
enum AdminError {
    #[display("no user account found for the given email")]
    UserNotFound,
}

/// Restores a snapshot from a JSON Lines stream, replacing all existing data.
///
/// See [`SnapshotStore::restore_snapshot`] for details.
#[cfg(feature = "unsafe-dev-endpoints")]
async fn restore_snapshot(
    store_pool: Extension<Arc<PostgresStorePool>>,
    snapshot: Body,
) -> Result<BoxedResponse, BoxedResponse> {
    tracing::info!("restoring snapshot");
    let store = store_pool
        .acquire(None, ())
        .await
        .map_err(report_to_response)?;

    SnapshotStore::new(store)
        .restore_snapshot(
            FramedRead::new(
                StreamReader::new(snapshot.into_data_stream().map_err(io::Error::other)),
                JsonLinesDecoder::default(),
            ),
            10_000,
            false,
        )
        .await
        .map_err(report_to_response)?;

    Ok(status_to_response(Status::<()>::new(
        StatusCode::Ok,
        Some("Snapshot restored successfully".to_owned()),
        vec![],
    )))
}

/// Deletes **all** accounts.
///
/// See [`PostgresStore::delete_principals`] for details.
///
/// [`PostgresStore::delete_principals`]: hash_graph_postgres_store::store::PostgresStore::delete_principals
#[cfg(feature = "unsafe-dev-endpoints")]
async fn delete_accounts(
    pool: Extension<Arc<PostgresStorePool>>,
) -> Result<BoxedResponse, BoxedResponse> {
    tracing::info!("deleting all accounts");
    pool.acquire(None, ())
        .await
        .map_err(report_to_response)?
        .delete_principals()
        .await
        .map_err(report_to_response)?;

    Ok(status_to_response(Status::<()>::new(
        StatusCode::Ok,
        Some("Accounts deleted successfully".to_owned()),
        vec![],
    )))
}

/// Deletes **all** data types.
///
/// See [`PostgresStore::delete_data_types`] for details.
///
/// [`PostgresStore::delete_data_types`]: hash_graph_postgres_store::store::PostgresStore::delete_data_types
#[cfg(feature = "unsafe-dev-endpoints")]
async fn delete_data_types(
    pool: Extension<Arc<PostgresStorePool>>,
) -> Result<BoxedResponse, BoxedResponse> {
    tracing::info!("deleting all data types");
    pool.acquire(None, ())
        .await
        .map_err(report_to_response)?
        .delete_data_types()
        .await
        .map_err(report_to_response)?;

    Ok(status_to_response(Status::<()>::new(
        StatusCode::Ok,
        Some("Data types deleted successfully".to_owned()),
        vec![],
    )))
}

/// Deletes **all** property types.
///
/// See [`PostgresStore::delete_property_types`] for details.
///
/// [`PostgresStore::delete_property_types`]: hash_graph_postgres_store::store::PostgresStore::delete_property_types
#[cfg(feature = "unsafe-dev-endpoints")]
async fn delete_property_types(
    pool: Extension<Arc<PostgresStorePool>>,
) -> Result<BoxedResponse, BoxedResponse> {
    tracing::info!("deleting all property types");
    pool.acquire(None, ())
        .await
        .map_err(report_to_response)?
        .delete_property_types()
        .await
        .map_err(report_to_response)?;

    Ok(status_to_response(Status::<()>::new(
        StatusCode::Ok,
        Some("Property types deleted successfully".to_owned()),
        vec![],
    )))
}

/// Deletes **all** entity types.
///
/// See [`PostgresStore::delete_entity_types`] for details.
///
/// [`PostgresStore::delete_entity_types`]: hash_graph_postgres_store::store::PostgresStore::delete_entity_types
#[cfg(feature = "unsafe-dev-endpoints")]
async fn delete_entity_types(
    pool: Extension<Arc<PostgresStorePool>>,
) -> Result<BoxedResponse, BoxedResponse> {
    tracing::info!("deleting all entity types");
    pool.acquire(None, ())
        .await
        .map_err(report_to_response)?
        .delete_entity_types()
        .await
        .map_err(report_to_response)?;

    Ok(status_to_response(Status::<()>::new(
        StatusCode::Ok,
        Some("Entity types deleted successfully".to_owned()),
        vec![],
    )))
}

/// Deletes entities matching the given filter and scope with full provenance tracking.
///
/// See [`EntityStore::delete_entities`] for behavioral details, scoping rules, and error
/// conditions.
///
/// [`EntityStore::delete_entities`]: hash_graph_store::entity::EntityStore::delete_entities
async fn delete_entities(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<PostgresStorePool>,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<DeletionSummary>, BoxedResponse> {
    // Deserialize into `Value` first so that `DeleteEntitiesParams` (which borrows via
    // `Filter<'a>`) can reference the owned data. `Json<DeleteEntitiesParams>` would not compile
    // because the borrowed data would be dropped before use.
    let params = DeleteEntitiesParams::deserialize(&body).map_err(|error| {
        report_to_response(Report::new(error).attach(StatusCode::InvalidArgument))
    })?;

    stores
        .acquire(actor_id)
        .await
        .map_err(report_to_response)?
        .delete_entities(params)
        .await
        .map(Json)
        .map_err(report_to_response)
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all_fields = "camelCase", untagged)]
enum DeleteUserRequest {
    ById { user_id: Uuid },
    ByEmail { email: String },
}

async fn delete_user(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<PostgresStorePool>,
    external_services: Extension<Arc<ExternalServicesConfig>>,
    kratos: Extension<Arc<KratosIdentityProvider>>,
    http_client: Extension<Arc<reqwest::Client>>,
    Json(request): Json<DeleteUserRequest>,
) -> Result<BoxedResponse, BoxedResponse> {
    let mut store = stores.acquire(actor_id).await.map_err(report_to_response)?;

    let (user_id, kratos_identity_id) = match request {
        DeleteUserRequest::ById { user_id } => (UserId::new(user_id), None),
        DeleteUserRequest::ByEmail { email } => {
            let resolved = kratos
                .find_user_by_email(&email)
                .await
                .map_err(|report| {
                    let code = match report.current_context() {
                        EmailLookupError::EmptyEmail => StatusCode::InvalidArgument,
                        EmailLookupError::NotProvisioned { .. }
                        | EmailLookupError::AmbiguousEmail { .. } => StatusCode::FailedPrecondition,
                        EmailLookupError::LookupFailed => StatusCode::Unavailable,
                    };
                    report_to_response(report.attach(code))
                })?
                .ok_or_else(|| {
                    report_to_response(
                        Report::new(AdminError::UserNotFound).attach(StatusCode::NotFound),
                    )
                })?;
            (resolved.user_id, Some(resolved.kratos_identity_id))
        }
    };
    tracing::info!(%user_id, "user deletion requested");

    let hydra = HydraOAuthProvider::new(
        Arc::clone(&http_client),
        external_services.hydra_admin_url.clone(),
    );

    let mailchimp = match (
        &external_services.mailchimp_api_key,
        &external_services.mailchimp_list_id,
    ) {
        (Some(api_key), Some(list_id)) => Some(
            MailchimpSubscriptionProvider::new(
                Arc::clone(&http_client),
                Pin::clone(api_key),
                list_id.clone(),
            )
            .map_err(report_to_response)?,
        ),
        _ => None,
    };

    let outcome = user_deletion::delete_user(
        &mut store,
        kratos.as_ref(),
        &hydra,
        mailchimp.as_ref(),
        user_id,
        kratos_identity_id,
    )
    .await
    .map_err(|report| {
        // Only the fatal variants can reach this path; the non-fatal ones are collected into
        // the outcome.
        let code = match report.current_context() {
            UserDeletionError::UserLookup => StatusCode::Unavailable,
            UserDeletionError::MissingKratosIdentityId => StatusCode::FailedPrecondition,
            UserDeletionError::ApiTokenRevocation
            | UserDeletionError::EntityDeletion
            | UserDeletionError::KratosDeletion
            | UserDeletionError::UnknownIdentity
            | UserDeletionError::HydraLoginRevocation
            | UserDeletionError::HydraConsentRevocation
            | UserDeletionError::EmailSubscription
            | UserDeletionError::UnknownEmailAddresses => StatusCode::Internal,
        };
        report_to_response(report.attach(code))
    })?;

    let message = if outcome.errors.is_ok() {
        "User deleted successfully"
    } else {
        "User deleted with external service errors, check report"
    };

    Ok(status_to_response(Status::new(
        StatusCode::Ok,
        Some(message.to_owned()),
        vec![outcome.report],
    )))
}

#[cfg(test)]
mod tests {
    use alloc::sync::Arc;

    use axum::body::Body;
    use hash_crypto::Secret;
    use hash_middleware::authentication::provider::StaticAuthenticationProvider;
    use http::{Request, StatusCode, header::CONTENT_TYPE};
    use tower::ServiceExt as _;
    use type_system::principal::actor::{ActorId, UserId};
    use uuid::Uuid;

    use super::{ExternalServicesConfig, routes};
    use crate::rest::{request::REQUEST_ID, test_utils::unconnected_store};

    /// A deletion reaches its handler with the client of the request captured, and the response
    /// carries the ID of the request.
    #[tokio::test]
    async fn deletion_captures_the_client() {
        let router = routes(
            Arc::new(unconnected_store()),
            Arc::new(StaticAuthenticationProvider::Verified(ActorId::User(
                UserId::new(Uuid::nil()),
            ))),
            Secret::from_string(String::new()).to_arc(),
            &opentelemetry::global::meter("test"),
            ExternalServicesConfig {
                kratos_admin_url: "http://localhost:1".parse().expect("the URL should parse"),
                hydra_admin_url: "http://localhost:1".parse().expect("the URL should parse"),
                mailchimp_api_key: None,
                mailchimp_list_id: None,
            },
        );

        let response = router
            .oneshot(
                Request::post("/entities/delete")
                    .header(CONTENT_TYPE, "application/json")
                    .body(Body::from("{}"))
                    .expect("the request should build"),
            )
            .await
            .expect("the router should respond");

        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "the handler should reject the empty deletion instead of the request failing before it"
        );
        assert!(
            response.headers().contains_key(&REQUEST_ID),
            "the response should carry the ID of the request"
        );
    }
}
