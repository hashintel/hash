//! Web routes for CRU operations on entities.

pub mod query;

use alloc::sync::Arc;
use core::num::NonZero;
use std::collections::HashMap;

use axum::{Extension, Router, routing::post};
use error_stack::{Report, ResultExt as _};
use futures::future::OptionFuture;
use hash_graph_embeddings::OpenAiEmbeddingClient;
use hash_graph_postgres_store::store::error::{EntityDoesNotExist, RaceConditionOnUpdate};
use hash_graph_store::{
    self,
    entity::{
        ClosedMultiEntityTypeMap, ClusterEntitiesParams, ClusterEntitiesResponse,
        CreateEntityParams, DiffEntityParams, DiffEntityResult, EntityCluster, EntityPermissions,
        EntityQueryCursor, EntityQuerySortingRecord, EntityQuerySortingToken, EntityQueryToken,
        EntityStore as _, EntityTableCursor, EntityTableFilter, EntityTableLinkEndpoint,
        EntityTablePropertyFilter, EntityTablePropertyValue, EntityTableRow, EntityTableSortKey,
        EntityTableSorting, EntityTableSummary, EntityTableWebScope, EntityTypesError,
        EntityValidationReport, EntityValidationType, HasPermissionForEntitiesParams,
        LinkDataStateError, LinkDataValidationReport, LinkError, LinkTargetError,
        LinkValidationReport, LinkedEntityError, MetadataValidationReport, PatchEntityParams,
        PropertyMetadataValidationReport, QueryConversion, QueryEntitiesResponse,
        QueryEntitiesTableParams, QueryEntitiesTableResponse, SearchEntitiesFilter,
        SearchEntitiesParams, SearchEntitiesResponse, SummarizeEntitiesParams,
        SummarizeEntitiesResponse, UnexpectedEntityType, UpdateEntityEmbeddingsParams,
        ValidateEntityComponents, ValidateEntityParams,
    },
    error::UpdateError,
    filter::SemanticDistance,
    pool::StorePool,
    query::{NullOrdering, Ordering},
};
use hash_graph_types::{
    Embedding,
    knowledge::{
        entity::EntityEmbedding,
        property::visitor::{
            ArrayItemNumberMismatch, ArrayValidationReport, DataTypeCanonicalCalculation,
            DataTypeConversionError, DataTypeInferenceError, JsonSchemaValueTypeMismatch,
            ObjectPropertyValidationReport, ObjectValidationReport, OneOfArrayValidationReports,
            OneOfObjectValidationReports, OneOfPropertyValidationReports,
            PropertyArrayValidationReport, PropertyObjectValidationReport,
            PropertyValidationReport, PropertyValueTypeMismatch, PropertyValueValidationReport,
            ValueValidationError, ValueValidationReport,
        },
    },
};
use serde::Deserialize as _;
use tokio::sync::Semaphore;
use type_system::{
    knowledge::{
        Confidence, Entity, Property,
        entity::{
            EntityMetadata, Link,
            id::{DraftId, EntityEditionId, EntityId, EntityRecordId, EntityUuid},
            metadata::{EntityTemporalMetadata, EntityTypeIdDiff},
            provenance::{
                EntityDeletionProvenance, EntityEditionProvenance, EntityProvenance,
                ProvidedEntityEditionProvenance,
            },
        },
        property::{
            PropertyArrayWithMetadata, PropertyDiff, PropertyObject, PropertyObjectWithMetadata,
            PropertyPatchOperation, PropertyPath, PropertyPathElement, PropertyValueWithMetadata,
            PropertyWithMetadata,
            metadata::{
                ArrayMetadata, ObjectMetadata, PropertyArrayMetadata, PropertyMetadata,
                PropertyObjectMetadata, PropertyProvenance, PropertyValueMetadata,
            },
        },
        value::{ValueMetadata, metadata::ValueProvenance},
    },
    principal::actor::ActorType,
    provenance::{
        Location, OriginProvenance, SourceProvenance, SourceType,
        validation::{ProvenanceOwner, ProvenanceRule, ProvenanceViolation},
    },
};

use self::query::{
    QueryEntitySubgraphResponse, query_entities, query_entities_table, query_entity_subgraph,
    request::{QueryEntitiesRequest, QueryEntitySubgraphRequest},
    summarize_entities,
};
use crate::rest::{
    legacy::{
        ApiConfig, AuthenticatedActorId, OpenApiQuery, QueryLogger, SearchRequestError,
        json::Json,
        resolve_limit, resolve_search_embedding,
        status::{BoxedResponse, report_to_response},
    },
    stores::{RequestStores, StoreAccess},
};

#[derive(utoipa::OpenApi)]
#[openapi(
    paths(
        create_entity,
        create_entities,
        validate_entity,
        has_permission_for_entities,
        self::query::query_entities,
        self::query::query_entity_subgraph,
        self::query::summarize_entities,
        self::query::query_entities_table,
        search_entities,
        patch_entity,
        patch_entities,
        update_entity_embeddings,
        cluster_entities,
        diff_entity,
    ),
    components(
        schemas(
            CreateEntityParams,
            PropertyWithMetadata,
            PropertyValueWithMetadata,
            PropertyArrayWithMetadata,
            PropertyObjectWithMetadata,
            ValidateEntityParams,
            SummarizeEntitiesParams,
            SummarizeEntitiesResponse,
            QueryEntitiesTableParams,
            QueryEntitiesTableResponse,
            EntityTableCursor,
            EntityTableFilter,
            EntityTableLinkEndpoint,
            EntityTablePropertyFilter,
            EntityTablePropertyValue,
            EntityTableWebScope,
            EntityTableRow,
            EntityTableSortKey,
            EntityTableSorting,
            EntityTableSummary,
            EntityValidationType,
            ValidateEntityComponents,
            Embedding,
            UpdateEntityEmbeddingsParams,
            EntityEmbedding,
            ClusterEntitiesParams,
            ClusterEntitiesResponse,
            EntityCluster,
            EntityQueryToken,

            PatchEntityParams,
            PropertyPatchOperation,

            HasPermissionForEntitiesParams,

            QueryEntitiesRequest,
            QueryEntitySubgraphRequest,
            SearchEntitiesRequest,
            SearchEntitiesFilter,
            SearchEntitiesResponse,
            EntityQueryCursor,
            Ordering,
            NullOrdering,
            EntityQuerySortingRecord,
            EntityQuerySortingToken,
            QueryEntitiesResponse,
            QueryEntitySubgraphResponse,
            EntityPermissions,
            ClosedMultiEntityTypeMap,
            QueryConversion,

            Entity,
            Property,
            PropertyProvenance,
            PropertyObject,
            ArrayMetadata,
            ObjectMetadata,
            ValueMetadata,
            ValueProvenance,
            PropertyObjectMetadata,
            PropertyArrayMetadata,
            PropertyValueMetadata,
            PropertyMetadata,
            EntityUuid,
            EntityId,
            DraftId,
            EntityEditionId,
            EntityMetadata,
            EntityProvenance,
            EntityDeletionProvenance,
            EntityEditionProvenance,
            ProvidedEntityEditionProvenance,
            ActorType,
            OriginProvenance,
            SourceType,
            SourceProvenance,
            Location,
            EntityRecordId,
            EntityTemporalMetadata,
            EntityQueryToken,
            Link,
            EntityValidationReport,
            LinkedEntityError,
            LinkDataValidationReport,
            LinkDataStateError,
            LinkValidationReport,
            LinkError,
            LinkTargetError,
            UnexpectedEntityType,
            MetadataValidationReport,
            EntityTypesError,
            PropertyMetadataValidationReport,
            ProvenanceViolation,
            ProvenanceOwner,
            ProvenanceRule,
            ObjectPropertyValidationReport,
            JsonSchemaValueTypeMismatch,
            ArrayValidationReport,
            ArrayItemNumberMismatch,
            PropertyValidationReport,
            OneOfPropertyValidationReports,
            PropertyValueValidationReport,
            ObjectValidationReport,
            DataTypeConversionError,
            DataTypeCanonicalCalculation,
            DataTypeInferenceError,
            PropertyValueTypeMismatch,
            OneOfArrayValidationReports,
            PropertyArrayValidationReport,
            OneOfObjectValidationReports,
            PropertyObjectValidationReport,
            ValueValidationReport,
            ValueValidationError,

            DiffEntityParams,
            DiffEntityResult,
            EntityTypeIdDiff,
            PropertyDiff,
            PropertyPath,
            PropertyPathElement,
            Confidence,
        )
    ),
    tags(
        (name = "Entity", description = "entity management API")
    )
)]
pub(crate) struct EntityResource;

impl EntityResource {
    /// Create routes for interacting with entities.
    pub(crate) fn routes<S>() -> Router<StoreAccess<S>>
    where
        S: StorePool + Send + Sync + 'static,
    {
        // TODO: The URL format here is preliminary and will have to change.
        Router::new().nest(
            "/entities",
            Router::new()
                .route("/", post(create_entity::<S>).patch(patch_entity::<S>))
                .route(
                    "/bulk",
                    post(create_entities::<S>).patch(patch_entities::<S>),
                )
                .route("/diff", post(diff_entity::<S>))
                .route("/validate", post(validate_entity::<S>))
                .nest(
                    "/embeddings",
                    Router::new()
                        .route("/", post(update_entity_embeddings::<S>))
                        .route("/clusters", post(cluster_entities::<S>)),
                )
                .route("/permissions", post(has_permission_for_entities::<S>))
                .route("/search", post(search_entities::<S>))
                .nest(
                    "/query",
                    Router::new()
                        .route("/", post(query_entities::<S>))
                        .route("/subgraph", post(query_entity_subgraph::<S>))
                        .route("/summarize", post(summarize_entities::<S>))
                        .route("/table", post(query_entities_table::<S>)),
                ),
        )
    }
}

#[utoipa::path(
    post,
    path = "/entities",
    request_body = CreateEntityParams,
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "The created entity", body = Entity),
        (status = 400, content_type = "application/json", description = "Provided request body is invalid", body = Status),

        (status = 404, description = "Entity Type URL was not found"),
        (status = 500, description = "Store error occurred"),
    ),
)]
async fn create_entity<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<Entity>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    let params = CreateEntityParams::deserialize(&body)
        .attach_opaque(hash_status::StatusCode::InvalidArgument)
        .map_err(report_to_response)?;

    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    store
        .create_entity(params)
        .await
        .map_err(report_to_response)
        .map(Json)
}

#[utoipa::path(
    post,
    path = "/entities/bulk",
    request_body = [CreateEntityParams],
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "The created entities", body = [Entity]),
        (status = 400, content_type = "application/json", description = "Provided request body is invalid", body = Status),

        (status = 404, description = "Entity Type URL was not found"),
        (status = 500, description = "Store error occurred"),
    ),
)]
async fn create_entities<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<Vec<Entity>>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    let params = Vec::<CreateEntityParams>::deserialize(&body)
        .attach_opaque(hash_status::StatusCode::InvalidArgument)
        .map_err(report_to_response)?;

    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    store
        .create_entities(params)
        .await
        .map_err(report_to_response)
        .map(Json)
}

#[utoipa::path(
    post,
    path = "/entities/validate",
    request_body = ValidateEntityParams,
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "The validation report", body = HashMap<usize, EntityValidationReport>),
        (status = 400, content_type = "application/json", description = "The entity validation failed"),

        (status = 404, description = "Entity Type URL was not found"),
        (status = 500, description = "Store error occurred"),
    ),
)]
async fn validate_entity<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    mut query_logger: Option<Extension<QueryLogger>>,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<HashMap<usize, EntityValidationReport>>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    if let Some(query_logger) = &mut query_logger {
        query_logger.capture(Some(actor_id), OpenApiQuery::ValidateEntity(&body));
    }

    let params = ValidateEntityParams::deserialize(&body)
        .attach_opaque(hash_status::StatusCode::InvalidArgument)
        .map_err(report_to_response)?;

    let store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    let response = store
        .validate_entity(params)
        .await
        .map_err(report_to_response)
        .map(Json);
    if let Some(query_logger) = &mut query_logger {
        query_logger.send().await.map_err(report_to_response)?;
    }
    response
}

#[utoipa::path(
    post,
    path = "/entities/permissions",
    tag = "Entity",
    request_body = HasPermissionForEntitiesParams,
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, body = HashMap<EntityUuid, Vec<EntityEditionId>>, description = "Information if the actor has the permission for the entities"),

        (status = 500, description = "Internal error occurred"),
    )
)]
async fn has_permission_for_entities<S>(
    AuthenticatedActorId(actor): AuthenticatedActorId,
    stores: RequestStores<S>,
    Json(params): Json<HasPermissionForEntitiesParams<'static>>,
) -> Result<Json<HashMap<EntityId, Vec<EntityEditionId>>>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    stores
        .acquire()
        .actor(actor)
        .await
        .map_err(report_to_response)?
        .has_permission_for_entities(params)
        .await
        .map(Json)
        .map_err(report_to_response)
}

/// Request body for the entity embedding search endpoint.
///
/// Exactly one of `embedding` or `semanticString` must be provided. `semanticString` is converted
/// into an embedding by the server, which requires an embedding client to be configured.
#[derive(Debug, serde::Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SearchEntitiesRequest {
    #[serde(default)]
    #[schema(nullable = false)]
    pub embedding: Option<Embedding<'static>>,
    #[serde(default)]
    #[schema(nullable = false)]
    pub semantic_string: Option<String>,
    pub maximum_semantic_distance: f64,
    pub limit: Option<usize>,
    #[serde(default)]
    pub include_entity_types: bool,
    #[serde(default)]
    pub filter: SearchEntitiesFilter,
}

impl SearchEntitiesRequest {
    /// Converts the request into [`SearchEntitiesParams`], resolving the query embedding.
    ///
    /// # Errors
    ///
    /// Returns a [`SearchRequestError`] if the query embedding cannot be resolved, the maximum
    /// semantic distance is invalid, or the requested limit exceeds the configured maximum.
    pub(crate) async fn into_params(
        self,
        config: ApiConfig,
        embedding_client: Option<&OpenAiEmbeddingClient>,
    ) -> Result<SearchEntitiesParams, Report<SearchRequestError>> {
        // Validate the local fields before resolving the embedding so an invalid request does not
        // spend an embedding-provider call.
        let maximum_semantic_distance = SemanticDistance::try_from(self.maximum_semantic_distance)
            .change_context(SearchRequestError::InvalidSemanticDistance)
            .attach(hash_status::StatusCode::InvalidArgument)?;
        let limit = resolve_limit(self.limit, config.query_entity_limit)
            .change_context(SearchRequestError::LimitExceeded)
            .attach(hash_status::StatusCode::InvalidArgument)?;
        Ok(SearchEntitiesParams {
            embedding: resolve_search_embedding(
                self.embedding,
                self.semantic_string,
                embedding_client,
            )
            .await?,
            maximum_semantic_distance,
            limit,
            include_entity_types: self.include_entity_types,
            filter: self.filter,
        })
    }
}

#[utoipa::path(
    post,
    path = "/entities/search",
    request_body = SearchEntitiesRequest,
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (
            status = 200,
            content_type = "application/json",
            body = SearchEntitiesResponse,
            description = "Entities ordered by ascending cosine distance to the query embedding.",
        ),
        (status = 400, content_type = "text/plain", description = "Provided request body is invalid"),
        (status = 500, description = "Store error occurred"),
    )
)]
async fn search_entities<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    embedding_client: Extension<Option<Arc<OpenAiEmbeddingClient>>>,
    Extension(api_config): Extension<ApiConfig>,
    Json(request): Json<SearchEntitiesRequest>,
) -> Result<Json<SearchEntitiesResponse>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    let params = request
        .into_params(api_config, embedding_client.0.as_deref())
        .await
        .map_err(report_to_response)?;

    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    store
        .search_entities(params)
        .await
        .map(Json)
        .map_err(report_to_response)
}

fn patch_error(report: Report<UpdateError>, conditional: bool) -> BoxedResponse {
    let report = if report.contains::<EntityDoesNotExist>() {
        report.attach_opaque(hash_status::StatusCode::NotFound)
    } else if report.contains::<RaceConditionOnUpdate>() {
        // A competing writer can hold the lock before we can compare editions.
        report.attach_opaque(if conditional {
            hash_status::StatusCode::Aborted
        } else {
            hash_status::StatusCode::Cancelled
        })
    } else {
        report
    };
    report_to_response(report)
}

#[utoipa::path(
    patch,
    path = "/entities",
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "The updated entity", body = Entity),
        (status = 422, content_type = "text/plain", description = "Provided request body is invalid"),
        (status = 409, description = "The expected edition has changed or a concurrent update holds the lock"),
        (status = 499, description = "A concurrent update holds the lock for an unconditional patch"),

        (status = 404, description = "Entity ID or Entity Type URL was not found"),
        (status = 500, description = "Store error occurred"),
    ),
    request_body = PatchEntityParams,
)]
async fn patch_entity<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    Json(params): Json<PatchEntityParams>,
) -> Result<Json<Entity>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    let conditional = params.expected_edition_id.is_some();
    store
        .patch_entity(params)
        .await
        .map_err(|report| patch_error(report, conditional))
        .map(Json)
}

#[utoipa::path(
    patch,
    path = "/entities/bulk",
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "The updated entities", body = [Entity]),
        (status = 422, content_type = "text/plain", description = "Provided request body is invalid"),
        (status = 409, description = "The expected edition has changed or a concurrent update holds the lock"),
        (status = 499, description = "A concurrent update holds the lock for an unconditional patch"),

        (status = 404, description = "Entity ID or Entity Type URL was not found"),
        (status = 500, description = "Store error occurred"),
    ),
    request_body = [PatchEntityParams],
)]
async fn patch_entities<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    Json(params): Json<Vec<PatchEntityParams>>,
) -> Result<Json<Vec<Entity>>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    let conditional = params
        .iter()
        .any(|patch| patch.expected_edition_id.is_some());
    store
        .patch_entities(params)
        .await
        .map_err(|report| patch_error(report, conditional))
        .map(Json)
}

#[utoipa::path(
    post,
    path = "/entities/embeddings",
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 204, content_type = "application/json", description = "The embeddings were created"),

        (status = 403, description = "Insufficient permissions to update the entity"),
        (status = 500, description = "Store error occurred"),
    ),
    request_body = UpdateEntityEmbeddingsParams,
)]
async fn update_entity_embeddings<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    Json(body): Json<serde_json::Value>,
) -> Result<(), BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    // Manually deserialize the request from a JSON value to allow borrowed deserialization and
    // better error reporting.
    let params = UpdateEntityEmbeddingsParams::deserialize(body)
        .attach_opaque(hash_status::StatusCode::InvalidArgument)
        .map_err(report_to_response)?;

    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    store
        .update_entity_embeddings(params)
        .await
        .map_err(report_to_response)
}

pub struct ClusteringContext {
    pub limit: Option<Semaphore>,
}

impl ClusteringContext {
    #[must_use]
    pub fn new(concurrency_limit: Option<NonZero<usize>>) -> Self {
        Self {
            limit: concurrency_limit.map(|limit| Semaphore::new(limit.get())),
        }
    }
}

#[utoipa::path(
    post,
    path = "/entities/embeddings/clusters",
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "Clusters of entities by embedding similarity", body = ClusterEntitiesResponse),
        (status = 422, content_type = "text/plain", description = "Provided request body is invalid"),

        (status = 500, description = "Store error occurred"),
    ),
    request_body = ClusterEntitiesParams,
)]
async fn cluster_entities<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    Extension(context): Extension<Arc<ClusteringContext>>,
    Json(params): Json<ClusterEntitiesParams>,
) -> Result<Json<ClusterEntitiesResponse>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    let _permit = OptionFuture::from(context.limit.as_ref().map(Semaphore::acquire))
        .await
        .transpose()
        .expect("semaphore should never be closed");

    let store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    store
        .cluster_entities(params)
        .await
        .map_err(report_to_response)
        .map(Json)
}

#[utoipa::path(
    post,
    path = "/entities/diff",
    tag = "Entity",
    params(
        ("X-Authenticated-User-Actor-Id" = ActorEntityUuid, Header, description = "The ID of the actor which is used to authorize the request"),
    ),
    responses(
        (status = 200, content_type = "application/json", description = "The difference between the two entities", body = DiffEntityResult),
        (status = 422, content_type = "text/plain", description = "Provided request body is invalid"),

        (status = 404, description = "Entity ID was not found"),
        (status = 500, description = "Store error occurred"),
    ),
    request_body = DiffEntityParams,
)]
async fn diff_entity<S>(
    AuthenticatedActorId(actor_id): AuthenticatedActorId,
    stores: RequestStores<S>,
    mut query_logger: Option<Extension<QueryLogger>>,
    Json(params): Json<DiffEntityParams>,
) -> Result<Json<DiffEntityResult<'static>>, BoxedResponse>
where
    S: StorePool + Send + Sync,
{
    if let Some(query_logger) = &mut query_logger {
        query_logger.capture(Some(actor_id), OpenApiQuery::DiffEntity(&params));
    }

    let mut store = stores
        .acquire()
        .actor(actor_id)
        .await
        .map_err(report_to_response)?;

    let response = store
        .diff_entity(params)
        .await
        .map_err(|report| {
            if report.contains::<EntityDoesNotExist>() {
                report.attach_opaque(hash_status::StatusCode::NotFound)
            } else {
                report
            }
        })
        .map_err(report_to_response)
        .map(Json);
    if let Some(query_logger) = &mut query_logger {
        query_logger.send().await.map_err(report_to_response)?;
    }
    response
}

#[cfg(test)]
mod tests {
    use axum::{http::StatusCode, response::IntoResponse as _};
    use error_stack::Report;
    use hash_graph_postgres_store::store::error::RaceConditionOnUpdate;
    use hash_graph_store::error::UpdateError;

    use super::patch_error;

    #[test]
    fn conditional_patch_reports_a_conflict_before_or_after_locking() {
        let locked = || Report::new(RaceConditionOnUpdate).change_context(UpdateError);
        let stale = Report::new(UpdateError).attach_opaque(hash_status::StatusCode::Aborted);
        for report in [locked(), stale] {
            assert_eq!(
                patch_error(report, true).into_response().status(),
                StatusCode::CONFLICT
            );
        }
        assert_eq!(
            patch_error(locked(), false)
                .into_response()
                .status()
                .as_u16(),
            hash_status::StatusCode::Cancelled.to_http_code()
        );
    }
}
