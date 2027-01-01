#![feature(async_fn_track_caller)]
#![recursion_limit = "256"]
#![expect(
    clippy::missing_panics_doc,
    clippy::missing_errors_doc,
    clippy::unwrap_used
)]

extern crate alloc;

mod agent_conversation;
mod clustering;
mod data_type;
mod drafts;
mod email_filter_protection;
mod entity;
mod entity_type;
mod interconnected_graph;
mod links;
mod multi_type;
mod partial_updates;
mod property_metadata;
mod property_type;
mod provenance;
mod read_only;
mod semantic_search;
mod sorting;
mod table;
mod transaction;

use std::collections::{HashMap, HashSet};

use error_stack::{Report, ResultExt as _};
use hash_crypto::Secret;
use hash_graph_audit::{Internal, StoreContext};
use hash_graph_authorization::policies::store::{PolicyStore as _, PrincipalStore as _};
use hash_graph_postgres_store::{
    Environment, load_env,
    store::{
        DatabaseConnectionInfo, DatabasePoolConfig, DatabaseType, InTransaction, PostgresStore,
        PostgresStorePool, PostgresStoreSettings,
    },
};
use hash_graph_store::{
    account::{
        AccountStore as _, CreateAiActorParams, CreateMachineActorParams, CreateUserActorParams,
    },
    data_type::{
        ArchiveDataTypeParams, CountDataTypesParams, CreateDataTypeParams, DataTypeStore as _,
        FindDataTypeConversionTargetsParams, FindDataTypeConversionTargetsResponse,
        HasPermissionForDataTypesParams, QueryDataTypeSubgraphParams,
        QueryDataTypeSubgraphResponse, QueryDataTypesParams, QueryDataTypesResponse,
        UnarchiveDataTypeParams, UpdateDataTypeEmbeddingParams, UpdateDataTypesParams,
    },
    entity::{
        CreateEntityParams, DeleteEntitiesParams, DeletionSummary, EntityStore as _,
        EntityValidationReport, HasPermissionForEntitiesParams, PatchEntityParams,
        QueryEntitiesParams, QueryEntitiesResponse, QueryEntitiesTableParams,
        QueryEntitiesTableResponse, QueryEntitySubgraphParams, QueryEntitySubgraphResponse,
        SearchEntitiesParams, SearchEntitiesResponse, SummarizeEntitiesParams,
        SummarizeEntitiesResponse, UpdateEntityEmbeddingsParams, ValidateEntityParams,
    },
    entity_type::{
        ArchiveEntityTypeParams, CountEntityTypesParams, CreateEntityTypeParams,
        EntityTypeStore as _, GetClosedMultiEntityTypesResponse, HasPermissionForEntityTypesParams,
        IncludeResolvedEntityTypeOption, QueryEntityTypeSubgraphParams,
        QueryEntityTypeSubgraphResponse, QueryEntityTypesParams, QueryEntityTypesResponse,
        SearchEntityTypesParams, SearchEntityTypesResponse, UnarchiveEntityTypeParams,
        UpdateEntityTypeEmbeddingParams, UpdateEntityTypesParams,
    },
    error::{
        CheckPermissionError, DeletionError, EntityCreationError, InsertionError, QueryError,
        UpdateError,
    },
    pool::StorePool,
    property_type::{
        ArchivePropertyTypeParams, CountPropertyTypesParams, CreatePropertyTypeParams,
        HasPermissionForPropertyTypesParams, PropertyTypeStore as _,
        QueryPropertyTypeSubgraphParams, QueryPropertyTypeSubgraphResponse,
        QueryPropertyTypesParams, QueryPropertyTypesResponse, UnarchivePropertyTypeParams,
        UpdatePropertyTypeEmbeddingParams, UpdatePropertyTypesParams,
    },
    query::ConflictBehavior,
    subgraph::temporal_axes::QueryTemporalAxesUnresolved,
};
use hash_graph_temporal_versioning::{DecisionTime, Timestamp, TransactionTime};
use hash_telemetry::logging::env_filter;
use tokio_postgres::Transaction;
use type_system::{
    knowledge::entity::{Entity, EntityId, id::EntityEditionId},
    ontology::{
        OntologyTemporalMetadata, VersionedUrl,
        data_type::{DataType, DataTypeMetadata},
        entity_type::{EntityType, EntityTypeMetadata},
        property_type::{PropertyType, PropertyTypeMetadata},
        provenance::{OntologyOwnership, ProvidedOntologyEditionProvenance},
    },
    principal::{
        actor::{ActorEntityUuid, ActorId, ActorType, AiId, MachineId},
        actor_group::WebId,
        role::RoleName,
    },
    provenance::{OriginProvenance, OriginType},
};

pub struct DatabaseTestWrapper {
    _pool: PostgresStorePool,
    connection: <PostgresStorePool as StorePool>::Store<'static, StoreContext<(), Internal>>,
}

pub struct DatabaseApi<'pool> {
    store: PostgresStore<Transaction<'pool>, InTransaction, StoreContext<(), Internal>>,
    account_id: ActorId,
}

impl DatabaseApi<'_> {
    pub async fn create_machine(&mut self, identifier: &str) -> MachineId {
        self.store
            .acting_as(self.account_id)
            .create_machine_actor(CreateMachineActorParams {
                identifier: identifier.to_owned(),
            })
            .await
            .expect("could not create machine actor")
    }

    pub async fn create_ai(&mut self, identifier: &str) -> AiId {
        self.store
            .acting_as(self.account_id)
            .create_ai_actor(CreateAiActorParams {
                identifier: identifier.to_owned(),
            })
            .await
            .expect("could not create AI actor")
    }

    /// Assigns `actor` as an administrator of `web_id`, granting it the web's `UpdateEntity`
    /// rights.
    pub async fn assign_web_administrator(&mut self, actor: ActorEntityUuid, web_id: WebId) {
        self.store
            .acting_as(self.account_id)
            .assign_role(actor, web_id.into(), RoleName::Administrator)
            .await
            .expect("could not assign web administrator role");
    }
}

pub fn init_logging() {
    // It's likely that the initialization failed due to a previous initialization attempt. In this
    // case, we can ignore the error.
    let _: core::result::Result<_, _> = tracing_subscriber::fmt()
        .with_ansi(true)
        .with_env_filter(env_filter(
            std::env::var("HASH_GRAPH_LOG_LEVEL").ok().as_deref(),
        ))
        .with_file(true)
        .with_line_number(true)
        .with_test_writer()
        .try_init();
}

impl DatabaseTestWrapper {
    pub async fn new() -> Self {
        Self::new_with_settings(PostgresStoreSettings::default()).await
    }

    pub async fn new_with_settings(settings: PostgresStoreSettings) -> Self {
        load_env(Environment::Test);
        init_logging();

        let user = std::env::var("HASH_GRAPH_PG_USER").unwrap_or_else(|_| "graph".to_owned());
        let password = Secret::from_string(
            std::env::var("HASH_GRAPH_PG_PASSWORD").unwrap_or_else(|_| "graph".to_owned()),
        );
        let host = std::env::var("HASH_GRAPH_PG_HOST").unwrap_or_else(|_| "localhost".to_owned());
        let port =
            std::env::var("HASH_GRAPH_PG_PORT").map_or(5432, |port| port.parse::<u16>().unwrap());
        let database =
            std::env::var("HASH_GRAPH_PG_DATABASE").unwrap_or_else(|_| "graph".to_owned());

        let connection_info = DatabaseConnectionInfo::new(
            DatabaseType::Postgres,
            user,
            password,
            host,
            port,
            database,
        );

        let pool =
            PostgresStorePool::new(&connection_info, &DatabasePoolConfig::default(), settings)
                .expect("could not connect to database");

        let connection = pool
            .acquire()
            .origin(Internal)
            .owned()
            .await
            .expect("could not acquire a database connection");

        Self {
            _pool: pool,
            connection,
        }
    }
}

impl DatabaseTestWrapper {
    pub async fn seed<D, P, E>(
        &mut self,
        data_types: D,
        property_types: P,
        entity_types: E,
    ) -> Result<DatabaseApi<'_>, Report<InsertionError>>
    where
        D: IntoIterator<Item = &'static str, IntoIter: Send> + Send,
        P: IntoIterator<Item = &'static str, IntoIter: Send> + Send,
        E: IntoIterator<Item = &'static str, IntoIter: Send> + Send,
    {
        let mut store = self
            .connection
            .transaction()
            .await
            .expect("could not start test transaction");

        store
            .seed_system_policies()
            .await
            .expect("Should be able to seed system policies");

        let system_account_id = store
            .get_or_create_system_machine("h")
            .await
            .change_context(InsertionError)?;
        let user_id = store
            .acting_as(ActorId::from(system_account_id))
            .create_user_actor(CreateUserActorParams {
                user_id: None,
                shortname: Some("bench-user".to_owned()),
                registration_complete: true,
            })
            .await
            .change_context(InsertionError)?
            .user_id;

        store
            .acting_as(ActorId::from(user_id))
            .create_data_types(data_types.into_iter().map(|data_type_str| {
                let schema: DataType = serde_json::from_str(data_type_str)
                    .expect("could not parse data type representation");
                CreateDataTypeParams {
                    schema,
                    ownership: OntologyOwnership::Local {
                        web_id: user_id.into(),
                    },
                    conflict_behavior: ConflictBehavior::Skip,
                    provenance: ProvidedOntologyEditionProvenance {
                        actor_type: ActorType::User,
                        origin: OriginProvenance::from_empty_type(OriginType::Api),
                        sources: Vec::new(),
                    },
                    conversions: HashMap::new(),
                }
            }))
            .await?;

        store
            .acting_as(ActorId::from(user_id))
            .create_property_types(property_types.into_iter().map(|property_type_str| {
                let schema: PropertyType = serde_json::from_str(property_type_str)
                    .expect("could not property data type representation");
                CreatePropertyTypeParams {
                    schema,
                    ownership: OntologyOwnership::Local {
                        web_id: user_id.into(),
                    },
                    conflict_behavior: ConflictBehavior::Skip,
                    provenance: ProvidedOntologyEditionProvenance {
                        actor_type: ActorType::User,
                        origin: OriginProvenance::from_empty_type(OriginType::Api),
                        sources: Vec::new(),
                    },
                }
            }))
            .await?;

        store
            .acting_as(ActorId::from(user_id))
            .create_entity_types(entity_types.into_iter().map(|entity_type_str| {
                let schema: EntityType = serde_json::from_str(entity_type_str)
                    .expect("could not entity data type representation");
                CreateEntityTypeParams {
                    schema,
                    ownership: OntologyOwnership::Local {
                        web_id: user_id.into(),
                    },
                    conflict_behavior: ConflictBehavior::Skip,
                    provenance: ProvidedOntologyEditionProvenance {
                        actor_type: ActorType::User,
                        origin: OriginProvenance::from_empty_type(OriginType::Api),
                        sources: Vec::new(),
                    },
                    fetched_from_origin: false,
                }
            }))
            .await?;

        Ok(DatabaseApi {
            store,
            account_id: user_id.into(),
        })
    }
}

/// The methods of [`DataTypeStore`], acting as the actor each call names.
///
/// [`DataTypeStore`]: hash_graph_store::data_type::DataTypeStore
impl DatabaseApi<'_> {
    pub async fn create_data_types<P>(
        &mut self,
        actor_id: ActorId,
        params: P,
    ) -> Result<Vec<DataTypeMetadata>, Report<InsertionError>>
    where
        P: IntoIterator<Item = CreateDataTypeParams, IntoIter: Send> + Send,
    {
        self.store
            .acting_as(actor_id)
            .create_data_types(params)
            .await
    }

    pub async fn count_data_types(
        &mut self,
        actor_id: Option<ActorId>,
        params: CountDataTypesParams<'_>,
    ) -> Result<usize, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .count_data_types(params)
            .await
    }

    pub async fn query_data_types(
        &mut self,
        actor_id: Option<ActorId>,
        mut params: QueryDataTypesParams<'_>,
    ) -> Result<QueryDataTypesResponse, Report<QueryError>> {
        let include_count = params.include_count;
        let is_first_page = params.after.is_none();
        let limit = params.limit;
        params.include_count = true;

        let count = self
            .count_data_types(
                actor_id,
                CountDataTypesParams {
                    filter: params.filter.clone(),
                    temporal_axes: params.temporal_axes,
                },
            )
            .await?;

        let mut response = self
            .store
            .acting_as(actor_id)
            .query_data_types(params)
            .await?;

        // We can ensure that `count_data_types` and `get_data_types` return the same count;
        assert_eq!(response.count, Some(count));
        // if this is the first page and the limit is large enough (or not set), all data types
        // should be returned
        if is_first_page && limit.is_none_or(|limit| count <= limit) {
            assert_eq!(count, response.data_types.len());
        }

        if !include_count {
            response.count = None;
        }
        Ok(response)
    }

    pub async fn query_data_type_subgraph(
        &mut self,
        actor_id: Option<ActorId>,
        mut params: QueryDataTypeSubgraphParams<'_>,
    ) -> Result<QueryDataTypeSubgraphResponse, Report<QueryError>> {
        let request = params.request_mut();
        let include_count = request.include_count;
        let is_first_page = request.after.is_none();
        let limit = request.limit;
        request.include_count = true;

        let count = self
            .count_data_types(
                actor_id,
                CountDataTypesParams {
                    filter: request.filter.clone(),
                    temporal_axes: request.temporal_axes,
                },
            )
            .await?;

        let mut response = self
            .store
            .acting_as(actor_id)
            .query_data_type_subgraph(params)
            .await?;

        // We can ensure that `count_data_types` and `get_data_type_subgraph` return the same count;
        assert_eq!(response.count, Some(count));
        // if this is the first page and the limit is large enough (or not set), all data types
        // should be returned
        if is_first_page && limit.is_none_or(|limit| count <= limit) {
            assert_eq!(count, response.subgraph.roots.len());
        }

        if !include_count {
            response.count = None;
        }
        Ok(response)
    }

    pub async fn update_data_types<P>(
        &mut self,
        actor_id: ActorId,
        params: P,
    ) -> Result<Vec<DataTypeMetadata>, Report<UpdateError>>
    where
        P: IntoIterator<Item = UpdateDataTypesParams, IntoIter: Send> + Send,
    {
        self.store
            .acting_as(actor_id)
            .update_data_types(params)
            .await
    }

    pub async fn archive_data_type(
        &mut self,
        actor_id: ActorId,
        params: ArchiveDataTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .archive_data_type(params)
            .await
    }

    pub async fn unarchive_data_type(
        &mut self,
        actor_id: ActorId,
        params: UnarchiveDataTypeParams,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .unarchive_data_type(params)
            .await
    }

    pub async fn update_data_type_embeddings(
        &mut self,
        actor_id: ActorId,
        params: UpdateDataTypeEmbeddingParams<'_>,
    ) -> Result<(), Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_data_type_embeddings(params)
            .await
    }

    pub async fn find_data_type_conversion_targets(
        &mut self,
        actor_id: Option<ActorId>,
        params: FindDataTypeConversionTargetsParams,
    ) -> Result<FindDataTypeConversionTargetsResponse, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .find_data_type_conversion_targets(params)
            .await
    }

    pub async fn reindex_data_type_cache(&mut self) -> Result<(), Report<UpdateError>> {
        self.store.reindex_entity_type_cache().await
    }

    pub async fn has_permission_for_data_types(
        &mut self,
        authenticated_actor: ActorId,
        params: HasPermissionForDataTypesParams<'_>,
    ) -> Result<HashSet<VersionedUrl>, Report<CheckPermissionError>> {
        self.store
            .acting_as(authenticated_actor)
            .has_permission_for_data_types(params)
            .await
    }
}

/// The methods of [`PropertyTypeStore`], acting as the actor each call names.
///
/// [`PropertyTypeStore`]: hash_graph_store::property_type::PropertyTypeStore
impl DatabaseApi<'_> {
    pub async fn create_property_types<P>(
        &mut self,
        actor_id: ActorId,
        params: P,
    ) -> Result<Vec<PropertyTypeMetadata>, Report<InsertionError>>
    where
        P: IntoIterator<Item = CreatePropertyTypeParams, IntoIter: Send> + Send,
    {
        self.store
            .acting_as(actor_id)
            .create_property_types(params)
            .await
    }

    pub async fn count_property_types(
        &mut self,
        actor_id: Option<ActorId>,
        params: CountPropertyTypesParams<'_>,
    ) -> Result<usize, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .count_property_types(params)
            .await
    }

    pub async fn query_property_types(
        &mut self,
        actor_id: Option<ActorId>,
        mut params: QueryPropertyTypesParams<'_>,
    ) -> Result<QueryPropertyTypesResponse, Report<QueryError>> {
        let include_count = params.include_count;
        let is_first_page = params.after.is_none();
        let limit = params.limit;
        params.include_count = true;

        let count = self
            .count_property_types(
                actor_id,
                CountPropertyTypesParams {
                    filter: params.filter.clone(),
                    temporal_axes: params.temporal_axes,
                },
            )
            .await?;

        let mut response = self
            .store
            .acting_as(actor_id)
            .query_property_types(params)
            .await?;

        // We can ensure that `count_property_types` and `get_property_types` return the same count;
        assert_eq!(response.count, Some(count));
        // if this is the first page and the limit is large enough (or not set), all property types
        // should be returned
        if is_first_page && limit.is_none_or(|limit| count <= limit) {
            assert_eq!(count, response.property_types.len());
        }

        if !include_count {
            response.count = None;
        }
        Ok(response)
    }

    pub async fn query_property_type_subgraph(
        &mut self,
        actor_id: Option<ActorId>,
        mut params: QueryPropertyTypeSubgraphParams<'_>,
    ) -> Result<QueryPropertyTypeSubgraphResponse, Report<QueryError>> {
        let request = params.request_mut();

        let include_count = request.include_count;
        let is_first_page = request.after.is_none();
        let limit = request.limit;
        request.include_count = true;

        let count = self
            .count_property_types(
                actor_id,
                CountPropertyTypesParams {
                    filter: request.filter.clone(),
                    temporal_axes: request.temporal_axes,
                },
            )
            .await?;

        let mut response = self
            .store
            .acting_as(actor_id)
            .query_property_type_subgraph(params)
            .await?;

        // We can ensure that `count_property_types` and `get_property_type_subgraph` return the
        // same count;
        assert_eq!(response.count, Some(count));
        // if this is the first page and the limit is large enough (or not set), all property types
        // should be returned
        if is_first_page && limit.is_none_or(|limit| count <= limit) {
            assert_eq!(count, response.subgraph.roots.len());
        }

        if !include_count {
            response.count = None;
        }
        Ok(response)
    }

    pub async fn update_property_types<P>(
        &mut self,
        actor_id: ActorId,
        params: P,
    ) -> Result<Vec<PropertyTypeMetadata>, Report<UpdateError>>
    where
        P: IntoIterator<Item = UpdatePropertyTypesParams, IntoIter: Send> + Send,
    {
        self.store
            .acting_as(actor_id)
            .update_property_types(params)
            .await
    }

    pub async fn archive_property_type(
        &mut self,
        actor_id: ActorId,
        params: ArchivePropertyTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .archive_property_type(params)
            .await
    }

    pub async fn unarchive_property_type(
        &mut self,
        actor_id: ActorId,
        params: UnarchivePropertyTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .unarchive_property_type(params)
            .await
    }

    pub async fn update_property_type_embeddings(
        &mut self,
        actor_id: ActorId,
        params: UpdatePropertyTypeEmbeddingParams<'_>,
    ) -> Result<(), Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_property_type_embeddings(params)
            .await
    }

    pub async fn has_permission_for_property_types(
        &mut self,
        authenticated_actor: ActorId,
        params: HasPermissionForPropertyTypesParams<'_>,
    ) -> Result<HashSet<VersionedUrl>, Report<CheckPermissionError>> {
        self.store
            .acting_as(authenticated_actor)
            .has_permission_for_property_types(params)
            .await
    }
}

/// The methods of [`EntityTypeStore`], acting as the actor each call names.
///
/// [`EntityTypeStore`]: hash_graph_store::entity_type::EntityTypeStore
impl DatabaseApi<'_> {
    pub async fn create_entity_types<P>(
        &mut self,
        actor_id: ActorId,
        params: P,
    ) -> Result<Vec<EntityTypeMetadata>, Report<InsertionError>>
    where
        P: IntoIterator<Item = CreateEntityTypeParams, IntoIter: Send> + Send,
    {
        self.store
            .acting_as(actor_id)
            .create_entity_types(params)
            .await
    }

    pub async fn count_entity_types(
        &mut self,
        actor_id: Option<ActorId>,
        params: CountEntityTypesParams<'_>,
    ) -> Result<usize, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .count_entity_types(params)
            .await
    }

    pub async fn search_entity_types(
        &mut self,
        actor_id: ActorId,
        params: SearchEntityTypesParams,
    ) -> Result<SearchEntityTypesResponse, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .search_entity_types(params)
            .await
    }

    pub async fn query_entity_types(
        &mut self,
        actor_id: Option<ActorId>,
        mut params: QueryEntityTypesParams<'_>,
    ) -> Result<QueryEntityTypesResponse, Report<QueryError>> {
        let request = &mut params.request;

        let include_count = request.include_count;
        let is_first_page = request.after.is_none();
        let limit = request.limit;
        request.include_count = true;

        let count = self
            .count_entity_types(
                actor_id,
                CountEntityTypesParams {
                    filter: request.filter.clone(),
                    temporal_axes: request.temporal_axes,
                },
            )
            .await?;

        let mut response = self
            .store
            .acting_as(actor_id)
            .query_entity_types(params)
            .await?;

        // We can ensure that `count_entity_types` and `get_entity_types` return the same count;
        assert_eq!(response.count, Some(count));
        // if this is the first page and the limit is large enough (or not set), all entity types
        // should be returned
        if is_first_page && limit.is_none_or(|limit| count <= limit) {
            assert_eq!(count, response.entity_types.len());
        }

        if !include_count {
            response.count = None;
        }
        Ok(response)
    }

    pub async fn get_closed_multi_entity_types<I, J>(
        &mut self,
        actor_id: Option<ActorId>,
        entity_type_ids: I,
        temporal_axes: QueryTemporalAxesUnresolved,
        include_resolved: Option<IncludeResolvedEntityTypeOption>,
    ) -> Result<GetClosedMultiEntityTypesResponse, Report<QueryError>>
    where
        I: IntoIterator<Item = J> + Send,
        J: IntoIterator<Item = VersionedUrl> + Send,
    {
        self.store
            .acting_as(actor_id)
            .get_closed_multi_entity_types(entity_type_ids, temporal_axes, include_resolved)
            .await
    }

    pub async fn query_entity_type_subgraph(
        &mut self,
        actor_id: Option<ActorId>,
        mut params: QueryEntityTypeSubgraphParams<'_>,
    ) -> Result<QueryEntityTypeSubgraphResponse, Report<QueryError>> {
        let request = params.request_mut();

        let include_count = request.include_count;
        let is_first_page = request.after.is_none();
        let limit = request.limit;
        request.include_count = true;

        let count = self
            .count_entity_types(
                actor_id,
                CountEntityTypesParams {
                    filter: request.filter.clone(),
                    temporal_axes: request.temporal_axes,
                },
            )
            .await?;

        let mut response = self
            .store
            .acting_as(actor_id)
            .query_entity_type_subgraph(params)
            .await?;

        // We can ensure that `count_entity_types` and `get_entity_type_subgraph` return the same
        // count;
        assert_eq!(response.count, Some(count));
        // if this is the first page and the limit is large enough (or not set), all entity types
        // should be returned
        if is_first_page && limit.is_none_or(|limit| count <= limit) {
            assert_eq!(count, response.subgraph.roots.len());
        }

        if !include_count {
            response.count = None;
        }
        Ok(response)
    }

    pub async fn update_entity_types<P>(
        &mut self,
        actor_id: ActorId,
        params: P,
    ) -> Result<Vec<EntityTypeMetadata>, Report<UpdateError>>
    where
        P: IntoIterator<Item = UpdateEntityTypesParams, IntoIter: Send> + Send,
    {
        self.store
            .acting_as(actor_id)
            .update_entity_types(params)
            .await
    }

    pub async fn archive_entity_type(
        &mut self,
        actor_id: ActorId,
        params: ArchiveEntityTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .archive_entity_type(params)
            .await
    }

    pub async fn unarchive_entity_type(
        &mut self,
        actor_id: ActorId,
        params: UnarchiveEntityTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .unarchive_entity_type(params)
            .await
    }

    pub async fn update_entity_type_embeddings(
        &mut self,
        actor_id: ActorId,
        params: UpdateEntityTypeEmbeddingParams<'_>,
    ) -> Result<(), Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_entity_type_embeddings(params)
            .await
    }

    pub async fn reindex_entity_type_cache(&mut self) -> Result<(), Report<UpdateError>> {
        self.store.reindex_entity_type_cache().await
    }

    pub async fn has_permission_for_entity_types(
        &mut self,
        authenticated_actor: ActorId,
        params: HasPermissionForEntityTypesParams<'_>,
    ) -> Result<HashSet<VersionedUrl>, Report<CheckPermissionError>> {
        self.store
            .acting_as(authenticated_actor)
            .has_permission_for_entity_types(params)
            .await
    }
}

/// The methods of [`EntityStore`], acting as the actor each call names.
///
/// [`EntityStore`]: hash_graph_store::entity::EntityStore
impl DatabaseApi<'_> {
    pub async fn create_entities(
        &mut self,
        actor_id: ActorId,
        params: Vec<CreateEntityParams>,
    ) -> Result<Vec<Entity>, Report<EntityCreationError>> {
        self.store.acting_as(actor_id).create_entities(params).await
    }

    pub async fn validate_entities(
        &mut self,
        actor_id: ActorId,
        params: Vec<ValidateEntityParams<'_>>,
    ) -> Result<HashMap<usize, EntityValidationReport>, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .validate_entities(params)
            .await
    }

    pub async fn query_entities(
        &mut self,
        actor_id: Option<ActorId>,
        params: QueryEntitiesParams<'_>,
    ) -> Result<QueryEntitiesResponse<'static>, Report<QueryError>> {
        self.store.acting_as(actor_id).query_entities(params).await
    }

    pub async fn search_entities(
        &mut self,
        actor_id: ActorId,
        params: SearchEntitiesParams,
    ) -> Result<SearchEntitiesResponse, Report<QueryError>> {
        self.store.acting_as(actor_id).search_entities(params).await
    }

    pub async fn query_entity_subgraph(
        &mut self,
        actor_id: Option<ActorId>,
        params: QueryEntitySubgraphParams<'_>,
    ) -> Result<QueryEntitySubgraphResponse<'static>, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .query_entity_subgraph(params)
            .await
    }

    pub async fn summarize_entities(
        &mut self,
        actor_id: ActorId,
        params: SummarizeEntitiesParams<'_>,
    ) -> Result<SummarizeEntitiesResponse, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .summarize_entities(params)
            .await
    }

    pub async fn query_entities_table(
        &mut self,
        actor_id: ActorId,
        params: QueryEntitiesTableParams,
    ) -> Result<QueryEntitiesTableResponse, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .query_entities_table(params)
            .await
    }

    pub async fn get_entity_by_id(
        &mut self,
        actor_id: Option<ActorId>,
        entity_id: EntityId,
        transaction_time: Option<Timestamp<TransactionTime>>,
        decision_time: Option<Timestamp<DecisionTime>>,
    ) -> Result<Option<Entity>, Report<QueryError>> {
        self.store
            .acting_as(actor_id)
            .get_entity_by_id(entity_id, transaction_time, decision_time)
            .await
    }

    pub async fn patch_entities(
        &mut self,
        actor_id: ActorId,
        params: Vec<PatchEntityParams>,
    ) -> Result<Vec<Entity>, Report<UpdateError>> {
        self.store.acting_as(actor_id).patch_entities(params).await
    }

    pub async fn delete_entities(
        &mut self,
        actor_id: ActorId,
        params: DeleteEntitiesParams<'_>,
    ) -> Result<DeletionSummary, Report<DeletionError>> {
        self.store.acting_as(actor_id).delete_entities(params).await
    }

    pub async fn update_entity_embeddings(
        &mut self,
        actor_id: ActorId,
        params: UpdateEntityEmbeddingsParams<'_>,
    ) -> Result<(), Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_entity_embeddings(params)
            .await
    }

    pub async fn reindex_entity_cache(&mut self) -> Result<(), Report<UpdateError>> {
        self.store.reindex_entity_cache().await
    }

    pub async fn cluster_entities(
        &mut self,
        actor_id: ActorId,
        params: hash_graph_store::entity::ClusterEntitiesParams,
    ) -> Result<
        hash_graph_store::entity::ClusterEntitiesResponse,
        Report<hash_graph_store::error::ClusterError>,
    > {
        self.store
            .acting_as(actor_id)
            .cluster_entities(params)
            .await
    }

    pub async fn has_permission_for_entities(
        &mut self,
        authenticated_actor: ActorId,
        params: HasPermissionForEntitiesParams<'_>,
    ) -> Result<HashMap<EntityId, Vec<EntityEditionId>>, Report<CheckPermissionError>> {
        self.store
            .acting_as(authenticated_actor)
            .has_permission_for_entities(params)
            .await
    }
}

/// The single-item store methods, acting as the actor each call names.
impl DatabaseApi<'_> {
    pub async fn create_data_type(
        &mut self,
        actor_id: ActorId,
        params: CreateDataTypeParams,
    ) -> Result<DataTypeMetadata, Report<InsertionError>> {
        self.store
            .acting_as(actor_id)
            .create_data_type(params)
            .await
    }

    pub async fn update_data_type(
        &mut self,
        actor_id: ActorId,
        params: UpdateDataTypesParams,
    ) -> Result<DataTypeMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_data_type(params)
            .await
    }

    pub async fn create_property_type(
        &mut self,
        actor_id: ActorId,
        params: CreatePropertyTypeParams,
    ) -> Result<PropertyTypeMetadata, Report<InsertionError>> {
        self.store
            .acting_as(actor_id)
            .create_property_type(params)
            .await
    }

    pub async fn update_property_type(
        &mut self,
        actor_id: ActorId,
        params: UpdatePropertyTypesParams,
    ) -> Result<PropertyTypeMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_property_type(params)
            .await
    }

    pub async fn create_entity_type(
        &mut self,
        actor_id: ActorId,
        params: CreateEntityTypeParams,
    ) -> Result<EntityTypeMetadata, Report<InsertionError>> {
        self.store
            .acting_as(actor_id)
            .create_entity_type(params)
            .await
    }

    pub async fn update_entity_type(
        &mut self,
        actor_id: ActorId,
        params: UpdateEntityTypesParams,
    ) -> Result<EntityTypeMetadata, Report<UpdateError>> {
        self.store
            .acting_as(actor_id)
            .update_entity_type(params)
            .await
    }

    pub async fn create_entity(
        &mut self,
        actor_id: ActorId,
        params: CreateEntityParams,
    ) -> Result<Entity, Report<EntityCreationError>> {
        self.store.acting_as(actor_id).create_entity(params).await
    }

    pub async fn patch_entity(
        &mut self,
        actor_id: ActorId,
        params: PatchEntityParams,
    ) -> Result<Entity, Report<UpdateError>> {
        self.store.acting_as(actor_id).patch_entity(params).await
    }
}

#[tokio::test]
async fn can_connect() {
    DatabaseTestWrapper::new().await;
}
