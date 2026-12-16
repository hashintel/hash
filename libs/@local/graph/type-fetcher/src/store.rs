use alloc::sync::Arc;
use core::mem;
use std::collections::{HashMap, HashSet};

use error_stack::{Report, ResultExt as _};
use hash_graph_audit::{
    ActorAttribution, CallerAttribution, Contextual, OriginAttribution, StoreContext,
};
use hash_graph_authorization::policies::{
    ContextBuilder, Policy, PolicyId, ResolvedPolicy,
    resource::{DataTypeResource, EntityResource, EntityTypeResource, PropertyTypeResource},
    store::{
        CreateWebParameter, CreateWebResponse, PolicyCreationParams, PolicyFilter, PolicyStore,
        PolicyUpdateOperation, PrincipalStore, ResolvePoliciesParams, RoleAssignmentStatus,
        RoleUnassignmentStatus,
        error::{
            BuildDataTypeContextError, BuildEntityContextError, BuildEntityTypeContextError,
            BuildPrincipalContextError, BuildPropertyTypeContextError, CreatePolicyError,
            DetermineActorError, EnsureSystemPoliciesError, GetPoliciesError,
            GetSystemAccountError, RemovePolicyError, RoleAssignmentError, TeamRoleError,
            UpdatePolicyError, WebCreationError, WebRoleError,
        },
    },
};
use hash_graph_store::{
    account::{
        AccountGroupInsertionError, AccountInsertionError, AccountStore, CreateAiActorParams,
        CreateMachineActorParams, CreateOrgWebParams, CreateTeamParams, CreateUserActorParams,
        CreateUserActorResponse, GetActorError, TeamRetrievalError, WebInsertionError,
        WebRetrievalError, WebUpdateError,
    },
    api_token::{
        ApiTokenAuthenticationError, ApiTokenCredential, ApiTokenId, ApiTokenInsertionError,
        ApiTokenMetadata, ApiTokenRetrievalError, ApiTokenRevocationError, ApiTokenStore,
        ApiTokenVerificationError, CreateApiTokenParams, WebApiTokenRevocationError,
    },
    data_type::{
        ArchiveDataTypeParams, CountDataTypesParams, CreateDataTypeParams, DataTypeStore,
        FindDataTypeConversionTargetsParams, FindDataTypeConversionTargetsResponse,
        HasPermissionForDataTypesParams, QueryDataTypeSubgraphParams,
        QueryDataTypeSubgraphResponse, QueryDataTypesParams, QueryDataTypesResponse,
        UnarchiveDataTypeParams, UpdateDataTypeEmbeddingParams, UpdateDataTypesParams,
    },
    entity::{
        ClusterEntitiesParams, ClusterEntitiesResponse, CreateEntityParams, DeleteEntitiesParams,
        DeletionSummary, EntityStore, EntityValidationReport, HasPermissionForEntitiesParams,
        PatchEntityParams, QueryEntitiesParams, QueryEntitiesResponse, QueryEntitiesTableParams,
        QueryEntitiesTableResponse, QueryEntitySubgraphParams, QueryEntitySubgraphResponse,
        SearchEntitiesParams, SearchEntitiesResponse, SummarizeEntitiesParams,
        SummarizeEntitiesResponse, UpdateEntityEmbeddingsParams, ValidateEntityParams,
    },
    entity_type::{
        ArchiveEntityTypeParams, CommonQueryEntityTypesParams, CountEntityTypesParams,
        CreateEntityTypeParams, EntityTypeStore, GetClosedMultiEntityTypesResponse,
        HasPermissionForEntityTypesParams, IncludeResolvedEntityTypeOption,
        QueryEntityTypeSubgraphParams, QueryEntityTypeSubgraphResponse, QueryEntityTypesParams,
        QueryEntityTypesResponse, SearchEntityTypesParams, SearchEntityTypesResponse,
        UnarchiveEntityTypeParams, UpdateEntityTypeEmbeddingParams, UpdateEntityTypesParams,
    },
    error::{
        CheckPermissionError, ClusterError, DeletionError, EntityCreationError, InsertionError,
        QueryError, UpdateError,
    },
    filter::{Filter, QueryRecord},
    pool::StorePool,
    property_type::{
        ArchivePropertyTypeParams, CountPropertyTypesParams, CreatePropertyTypeParams,
        HasPermissionForPropertyTypesParams, PropertyTypeStore, QueryPropertyTypeSubgraphParams,
        QueryPropertyTypeSubgraphResponse, QueryPropertyTypesParams, QueryPropertyTypesResponse,
        UnarchivePropertyTypeParams, UpdatePropertyTypeEmbeddingParams, UpdatePropertyTypesParams,
    },
    query::{ConflictBehavior, QueryResult, Read, ReadPaginated, Sorting},
    subgraph::temporal_axes::{QueryTemporalAxes, QueryTemporalAxesUnresolved},
};
use hash_graph_temporal_versioning::{DecisionTime, Timestamp, TransactionTime};
use hash_graph_types::ontology::{
    PartialDataTypeMetadata, PartialEntityTypeMetadata, PartialPropertyTypeMetadata,
};
use hash_temporal_client::TemporalClient;
use tracing::Instrument as _;
use type_system::{
    knowledge::{
        Entity,
        entity::{EntityId, id::EntityEditionId},
    },
    ontology::{
        OntologyTemporalMetadata, OntologyTypeMetadata, OntologyTypeReference, OntologyTypeSchema,
        VersionedUrl,
        data_type::{DataType, DataTypeMetadata},
        entity_type::{EntityType, EntityTypeMetadata, schema::EntityTypeReference},
        json_schema::DomainValidator,
        property_type::{PropertyType, PropertyTypeMetadata},
        provenance::{OntologyOwnership, ProvidedOntologyEditionProvenance},
    },
    principal::{
        actor::{ActorEntityUuid, ActorId, ActorType, Ai, AiId, Machine, MachineId, User, UserId},
        actor_group::{ActorGroupEntityUuid, Team, TeamId, Web, WebId},
        role::{RoleName, TeamRole, TeamRoleId, WebRole, WebRoleId},
    },
    provenance::{OriginProvenance, OriginType},
};

use crate::fetcher::{FetchedOntologyType, FetcherClient};

const MAX_FETCH_RECURSION_DEPTH: usize = 10;
const MAX_FETCH_URLS_PER_OPERATION: usize = 100;

pub trait TypeFetcher: Contextual {
    /// Fetches the provided type reference and inserts it to the Graph.
    fn insert_external_ontology_type(
        &mut self,
        reference: OntologyTypeReference<'_>,
    ) -> impl Future<Output = Result<OntologyTypeMetadata, Report<InsertionError>>> + Send
    where
        Self::Context: CallerAttribution;
}

#[derive(Debug, Clone)]
struct TypeFetcherConnectionInfo {
    address: (String, u16),
    domain_validator: DomainValidator,
}

#[derive(Debug, Clone)]
pub struct FetchingPool<P> {
    pool: P,
    connection_info: Option<TypeFetcherConnectionInfo>,
}

impl<P> FetchingPool<P> {
    pub const fn new(pool: P, address: (String, u16), domain_validator: DomainValidator) -> Self {
        Self {
            pool,
            connection_info: Some(TypeFetcherConnectionInfo {
                address,
                domain_validator,
            }),
        }
    }

    pub const fn new_offline(pool: P) -> Self {
        Self {
            pool,
            connection_info: None,
        }
    }
}

impl<P> StorePool for FetchingPool<P>
where
    P: StorePool + Send + Sync,
{
    type Error = P::Error;
    type Store<'pool, C>
        = FetchingStore<P::Store<'pool, C>>
    where
        C: Send + Sync + 'static;

    async fn acquire_in<A, O>(
        &self,
        temporal_client: Option<Arc<TemporalClient>>,
        context: StoreContext<A, O>,
    ) -> Result<Self::Store<'_, StoreContext<A, O>>, Report<Self::Error>>
    where
        A: Send + Sync + 'static,
        O: Send + Sync + 'static,
    {
        Ok(FetchingStore {
            store: self.pool.acquire_in(temporal_client, context).await?,
            connection_info: self.connection_info.clone(),
        })
    }

    async fn acquire_owned_in<A, O>(
        &self,
        temporal_client: Option<Arc<TemporalClient>>,
        context: StoreContext<A, O>,
    ) -> Result<Self::Store<'static, StoreContext<A, O>>, Report<Self::Error>>
    where
        A: Send + Sync + 'static,
        O: Send + Sync + 'static,
    {
        Ok(FetchingStore {
            store: self.pool.acquire_owned_in(temporal_client, context).await?,
            connection_info: self.connection_info.clone(),
        })
    }
}

pub struct FetchingStore<S> {
    store: S,
    connection_info: Option<TypeFetcherConnectionInfo>,
}

impl<S: Contextual> Contextual for FetchingStore<S> {
    type Context = S::Context;

    fn context(&self) -> &S::Context {
        self.store.context()
    }
}

impl<S, T> AsRef<T> for FetchingStore<S>
where
    S: AsRef<T>,
{
    fn as_ref(&self) -> &T {
        self.store.as_ref()
    }
}

impl<S> PrincipalStore for FetchingStore<S>
where
    S: PrincipalStore + Send + Sync,
{
    async fn get_or_create_system_machine(
        &mut self,
        identifier: &str,
    ) -> Result<MachineId, Report<GetSystemAccountError>>
    where
        S::Context: OriginAttribution,
    {
        self.store.get_or_create_system_machine(identifier).await
    }

    async fn create_web(
        &mut self,
        parameter: CreateWebParameter,
    ) -> Result<CreateWebResponse, Report<WebCreationError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_web(parameter).await
    }

    async fn get_web_roles(
        &mut self,
        web_id: WebId,
    ) -> Result<HashMap<WebRoleId, WebRole>, Report<WebRoleError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_web_roles(web_id).await
    }

    async fn get_team_roles(
        &mut self,
        team_id: TeamId,
    ) -> Result<HashMap<TeamRoleId, TeamRole>, Report<TeamRoleError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_team_roles(team_id).await
    }

    async fn assign_role(
        &mut self,
        actor_to_assign: ActorEntityUuid,
        actor_group_id: ActorGroupEntityUuid,
        name: RoleName,
    ) -> Result<RoleAssignmentStatus, Report<RoleAssignmentError>>
    where
        S::Context: CallerAttribution,
    {
        self.store
            .assign_role(actor_to_assign, actor_group_id, name)
            .await
    }

    async fn get_actor_group_role(
        &mut self,
        actor_id: ActorEntityUuid,
        actor_group_id: ActorGroupEntityUuid,
    ) -> Result<Option<RoleName>, Report<RoleAssignmentError>>
    where
        Self::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store
            .get_actor_group_role(actor_id, actor_group_id)
            .await
    }

    async fn get_role_assignments(
        &mut self,
        actor_group_id: ActorGroupEntityUuid,
        role: RoleName,
    ) -> Result<Vec<ActorEntityUuid>, Report<RoleAssignmentError>>
    where
        Self::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_role_assignments(actor_group_id, role).await
    }

    async fn unassign_role(
        &mut self,
        actor_to_unassign: ActorEntityUuid,
        actor_group_id: ActorGroupEntityUuid,
        name: RoleName,
    ) -> Result<RoleUnassignmentStatus, Report<RoleAssignmentError>>
    where
        S::Context: CallerAttribution,
    {
        self.store
            .unassign_role(actor_to_unassign, actor_group_id, name)
            .await
    }

    async fn determine_actor(
        &self,
        actor_entity_uuid: ActorEntityUuid,
    ) -> Result<ActorId, Report<DetermineActorError>> {
        self.store.determine_actor(actor_entity_uuid).await
    }

    async fn build_principal_context(
        &self,
        actor_id: ActorId,
        context_builder: &mut ContextBuilder,
    ) -> Result<(), Report<BuildPrincipalContextError>> {
        self.store
            .build_principal_context(actor_id, context_builder)
            .await
    }
}

impl<S> PolicyStore for FetchingStore<S>
where
    S: PolicyStore + Sync,
{
    async fn create_policy(
        &mut self,
        policy: PolicyCreationParams,
    ) -> Result<PolicyId, Report<CreatePolicyError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_policy(policy).await
    }

    async fn get_policy_by_id(
        &self,
        id: PolicyId,
    ) -> Result<Option<Policy>, Report<GetPoliciesError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_policy_by_id(id).await
    }

    async fn query_policies(
        &self,
        filter: &PolicyFilter,
    ) -> Result<Vec<Policy>, Report<GetPoliciesError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.query_policies(filter).await
    }

    async fn resolve_policies_for_actor(
        &self,
        authenticated_actor: Option<ActorId>,
        params: ResolvePoliciesParams<'_>,
    ) -> Result<Vec<ResolvedPolicy>, Report<GetPoliciesError>> {
        self.store
            .resolve_policies_for_actor(authenticated_actor, params)
            .await
    }

    async fn update_policy_by_id(
        &mut self,
        policy_id: PolicyId,
        operations: &[PolicyUpdateOperation],
    ) -> Result<Policy, Report<UpdatePolicyError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.update_policy_by_id(policy_id, operations).await
    }

    async fn archive_policy_by_id(
        &mut self,
        policy_id: PolicyId,
    ) -> Result<(), Report<RemovePolicyError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.archive_policy_by_id(policy_id).await
    }

    async fn delete_policy_by_id(
        &mut self,
        policy_id: PolicyId,
    ) -> Result<(), Report<RemovePolicyError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.delete_policy_by_id(policy_id).await
    }

    async fn seed_system_policies(&mut self) -> Result<(), Report<EnsureSystemPoliciesError>>
    where
        S::Context: OriginAttribution,
    {
        self.store.seed_system_policies().await
    }

    async fn build_entity_type_context(
        &self,
        entity_type_ids: &[&VersionedUrl],
    ) -> Result<Vec<EntityTypeResource<'_>>, Report<[BuildEntityTypeContextError]>> {
        self.store.build_entity_type_context(entity_type_ids).await
    }

    async fn build_property_type_context(
        &self,
        property_type_ids: &[&VersionedUrl],
    ) -> Result<Vec<PropertyTypeResource<'_>>, Report<[BuildPropertyTypeContextError]>> {
        self.store
            .build_property_type_context(property_type_ids)
            .await
    }

    async fn build_data_type_context(
        &self,
        data_type_ids: &[&VersionedUrl],
    ) -> Result<Vec<DataTypeResource<'_>>, Report<[BuildDataTypeContextError]>> {
        self.store.build_data_type_context(data_type_ids).await
    }

    async fn build_entity_context(
        &self,
        entity_edition_ids: &[EntityEditionId],
    ) -> Result<Vec<EntityResource<'static>>, Report<[BuildEntityContextError]>> {
        self.store.build_entity_context(entity_edition_ids).await
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash, derive_more::Display, derive_more::Error)]
pub enum FetchingStoreError {
    #[display("type fetcher is not available in offline mode")]
    Offline,
    #[display("could not connect to type fetcher")]
    NoConnection,
}

impl<S> FetchingStore<S>
where
    S: Sync,
{
    fn connection_info(&self) -> Result<&TypeFetcherConnectionInfo, Report<FetchingStoreError>> {
        self.connection_info
            .as_ref()
            .ok_or_else(|| Report::new(FetchingStoreError::Offline))
    }

    /// Creates the client to fetch types from.
    ///
    /// # Errors
    ///
    /// Returns an error if the type fetcher is not available.
    pub fn fetcher_client(&self) -> Result<FetcherClient, Report<FetchingStoreError>> {
        let connection_info = self.connection_info()?;
        let (host, port) = &connection_info.address;
        FetcherClient::new(host, *port).change_context(FetchingStoreError::NoConnection)
    }

    pub const fn store(&mut self) -> &mut S {
        &mut self.store
    }
}

#[derive(Default)]
#[expect(
    clippy::struct_field_names,
    reason = "Removing the postfix will be more confusing"
)]
struct FetchedOntologyTypes {
    data_types: Vec<(DataType, PartialDataTypeMetadata)>,
    property_types: Vec<(PropertyType, PartialPropertyTypeMetadata)>,
    entity_types: Vec<(EntityType, PartialEntityTypeMetadata)>,
}

impl<S> FetchingStore<S>
where
    S: DataTypeStore + PropertyTypeStore + EntityTypeStore + Send + Sync,
{
    async fn contains_ontology_type(
        &self,
        ontology_type_reference: OntologyTypeReference<'_>,
    ) -> Result<bool, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        let url = ontology_type_reference.url();

        if let Ok(connection_info) = self.connection_info()
            && connection_info
                .domain_validator
                .validate_url(url.base_url.as_str())
        {
            // If the domain is valid, we own the data type and it either exists or we cannot
            // reference it.
            return Ok(true);
        }

        match ontology_type_reference {
            OntologyTypeReference::DataTypeReference(_) => self
                .store
                .query_data_types(QueryDataTypesParams {
                    filter: Filter::for_versioned_url(url),
                    temporal_axes: QueryTemporalAxesUnresolved::live_only(),
                    after: None,
                    limit: None,
                    include_count: false,
                })
                .await
                .map(|response| !response.data_types.is_empty()),
            OntologyTypeReference::PropertyTypeReference(_) => self
                .store
                .query_property_types(QueryPropertyTypesParams {
                    filter: Filter::for_versioned_url(url),
                    temporal_axes: QueryTemporalAxesUnresolved::live_only(),
                    after: None,
                    limit: None,
                    include_count: false,
                })
                .await
                .map(|response| !response.property_types.is_empty()),
            OntologyTypeReference::EntityTypeReference(_) => self
                .store
                .query_entity_types(QueryEntityTypesParams {
                    request: CommonQueryEntityTypesParams {
                        filter: Filter::for_versioned_url(url),
                        temporal_axes: QueryTemporalAxesUnresolved::live_only(),
                        after: None,
                        limit: None,
                        include_count: false,
                        include_web_ids: false,
                        include_edition_created_by_ids: false,
                    },
                    include_entity_types: None,
                })
                .await
                .map(|response| !response.entity_types.is_empty()),
        }
        .attach("Could not check if ontology type exists")
    }

    #[tracing::instrument(level = "info", skip(self, ontology_type), fields(actor_id = ?self.context().actor()))]
    async fn collect_external_ontology_types<'o, T: OntologyTypeSchema + Sync>(
        &self,
        ontology_type: &'o T,
        bypassed_types: &HashSet<&VersionedUrl>,
    ) -> Result<Vec<OntologyTypeReference<'o>>, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        let mut references = Vec::new();
        for reference in ontology_type.references() {
            if !bypassed_types.contains(reference.url())
                && !self
                    .contains_ontology_type(reference)
                    .await
                    .change_context(QueryError)?
            {
                references.push(reference);
            }
        }

        Ok(references)
    }

    #[tracing::instrument(level = "info", skip(self, ontology_type_references, bypassed_types), fields(actor_id = ?self.context().actor()))]
    #[expect(clippy::too_many_lines)]
    async fn fetch_external_ontology_types(
        &self,
        ontology_type_references: impl IntoIterator<Item = VersionedUrl> + Send,
        bypassed_types: &HashSet<&VersionedUrl>,
    ) -> Result<FetchedOntologyTypes, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        let mut queue = ontology_type_references.into_iter().collect::<Vec<_>>();
        // Always seed `seen` with initial URLs to prevent re-fetching them if they
        // appear as transitive dependencies (e.g. circular references).
        let mut seen: HashSet<VersionedUrl> = queue.iter().cloned().collect();

        let mut total_urls_scheduled = queue.len();
        if total_urls_scheduled > MAX_FETCH_URLS_PER_OPERATION {
            return Err(Report::new(QueryError).attach(format!(
                "Exceeded type fetch limit: attempted to fetch {total_urls_scheduled} URLs, but \
                 at most {MAX_FETCH_URLS_PER_OPERATION} are allowed per operation"
            )));
        }

        let mut fetched_ontology_types = FetchedOntologyTypes::default();
        if queue.is_empty() {
            return Ok(fetched_ontology_types);
        }

        let fetcher = self
            .fetcher_client()
            .attach_with(|| {
                queue
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .change_context(QueryError)?;
        let mut recursion_depth: usize = 0;
        loop {
            let ontology_urls = mem::take(&mut queue);
            if ontology_urls.is_empty() {
                break;
            }

            if recursion_depth >= MAX_FETCH_RECURSION_DEPTH {
                return Err(Report::new(QueryError).attach(format!(
                    "Exceeded maximum type fetch recursion depth of {MAX_FETCH_RECURSION_DEPTH}"
                )));
            }

            let ontology_types = {
                let span = tracing::info_span!(
                    "fetching ontology types from type fetcher",
                    urls=?ontology_urls
                );
                let requested_urls = ontology_urls
                    .iter()
                    .map(ToString::to_string)
                    .collect::<Vec<_>>()
                    .join(", ");
                fetcher
                    .fetch_ontology_types(ontology_urls)
                    .instrument(span)
                    .await
                    .change_context(QueryError)
                    .attach_with(|| format!("Requested URLs from type fetcher: {requested_urls}"))?
            };

            for (ontology_type, fetched_at) in ontology_types {
                // Collect referenced URLs and store the fetched type
                let referenced_urls: Vec<VersionedUrl> = match ontology_type {
                    FetchedOntologyType::DataType(data_type) => {
                        let urls = self
                            .collect_external_ontology_types(&*data_type, bypassed_types)
                            .await?
                            .iter()
                            .map(|ref_| ref_.url().clone())
                            .collect();
                        let record_id = data_type.id().clone().into();
                        fetched_ontology_types.data_types.push((
                            *data_type,
                            PartialDataTypeMetadata {
                                record_id,
                                ownership: OntologyOwnership::Remote { fetched_at },
                            },
                        ));
                        urls
                    }
                    FetchedOntologyType::PropertyType(property_type) => {
                        let urls = self
                            .collect_external_ontology_types(&*property_type, bypassed_types)
                            .await?
                            .iter()
                            .map(|ref_| ref_.url().clone())
                            .collect();
                        let record_id = property_type.id().clone().into();
                        fetched_ontology_types.property_types.push((
                            *property_type,
                            PartialPropertyTypeMetadata {
                                record_id,
                                ownership: OntologyOwnership::Remote { fetched_at },
                            },
                        ));
                        urls
                    }
                    FetchedOntologyType::EntityType(entity_type) => {
                        let urls = self
                            .collect_external_ontology_types(&*entity_type, bypassed_types)
                            .await?
                            .iter()
                            .map(|ref_| ref_.url().clone())
                            .collect();
                        let record_id = entity_type.id().clone().into();
                        fetched_ontology_types.entity_types.push((
                            *entity_type,
                            PartialEntityTypeMetadata {
                                record_id,
                                ownership: OntologyOwnership::Remote { fetched_at },
                            },
                        ));
                        urls
                    }
                };

                // Enqueue unseen references (single place, no duplication)
                for url in referenced_urls {
                    if !seen.contains(&url) {
                        if total_urls_scheduled >= MAX_FETCH_URLS_PER_OPERATION {
                            return Err(Report::new(QueryError).attach(format!(
                                "Exceeded type fetch limit: attempted to fetch more than \
                                 {MAX_FETCH_URLS_PER_OPERATION} URLs"
                            )));
                        }
                        seen.insert(url.clone());
                        queue.push(url);
                        total_urls_scheduled += 1;
                    }
                }
            }

            recursion_depth += 1;
        }

        Ok(fetched_ontology_types)
    }

    #[tracing::instrument(level = "info", skip_all)]
    async fn insert_external_types<'o, T: OntologyTypeSchema + Sync + 'o>(
        &mut self,
        ontology_types: impl IntoIterator<Item = &'o T, IntoIter: Send> + Send,
        bypassed_types: &HashSet<&VersionedUrl>,
    ) -> Result<(), Report<InsertionError>>
    where
        S::Context: CallerAttribution,
    {
        // Without collecting it first, we get a "Higher-ranked lifetime error" because of the
        // limitations of Rust being able to look into a `Pin<Box<dyn Future>>`, which is returned
        // by `#[async_trait]` methods.
        let ontology_types = ontology_types.into_iter().collect::<Vec<_>>();

        let mut ontology_type_ids = HashSet::new();

        for ontology_type in ontology_types {
            let external_types = self
                .collect_external_ontology_types(ontology_type, bypassed_types)
                .await
                .change_context(InsertionError)?;

            ontology_type_ids.extend(
                external_types
                    .into_iter()
                    .map(|ontology_type| ontology_type.url().clone()),
            );
        }

        let fetched_ontology_types = self
            .fetch_external_ontology_types(ontology_type_ids, bypassed_types)
            .await
            .change_context(InsertionError)?;

        if !fetched_ontology_types.data_types.is_empty() {
            self.store
                .create_data_types(fetched_ontology_types.data_types.into_iter().map(
                    |(schema, metadata)| CreateDataTypeParams {
                        schema,
                        ownership: metadata.ownership,
                        conflict_behavior: ConflictBehavior::Skip,
                        provenance: ProvidedOntologyEditionProvenance {
                            actor_type: ActorType::Machine,
                            origin: OriginProvenance::from_empty_type(OriginType::Api),
                            sources: Vec::new(),
                        },
                        conversions: HashMap::new(),
                    },
                ))
                .await?;
        }

        if !fetched_ontology_types.property_types.is_empty() {
            self.store
                .create_property_types(fetched_ontology_types.property_types.into_iter().map(
                    |(schema, metadata)| CreatePropertyTypeParams {
                        schema,
                        ownership: metadata.ownership,
                        conflict_behavior: ConflictBehavior::Skip,
                        provenance: ProvidedOntologyEditionProvenance {
                            actor_type: ActorType::Machine,
                            origin: OriginProvenance::from_empty_type(OriginType::Api),
                            sources: Vec::new(),
                        },
                    },
                ))
                .await?;
        }

        if !fetched_ontology_types.entity_types.is_empty() {
            self.store
                .create_entity_types(fetched_ontology_types.entity_types.into_iter().map(
                    |(schema, metadata)| CreateEntityTypeParams {
                        schema,
                        ownership: metadata.ownership,
                        conflict_behavior: ConflictBehavior::Skip,
                        provenance: ProvidedOntologyEditionProvenance {
                            actor_type: ActorType::Machine,
                            origin: OriginProvenance::from_empty_type(OriginType::Api),
                            sources: Vec::new(),
                        },
                        fetched_from_origin: true,
                    },
                ))
                .await?;
        }

        Ok(())
    }

    #[tracing::instrument(level = "info", skip(self), fields(actor_id = ?self.context().actor()))]
    async fn insert_external_types_by_reference(
        &mut self,
        reference: OntologyTypeReference<'_>,
        on_conflict: ConflictBehavior,
        bypassed_types: &HashSet<&VersionedUrl>,
    ) -> Result<Vec<OntologyTypeMetadata>, Report<InsertionError>>
    where
        S::Context: CallerAttribution,
    {
        if on_conflict == ConflictBehavior::Fail
            || !self
                .contains_ontology_type(reference)
                .await
                .change_context(InsertionError)?
        {
            let fetched_ontology_types = self
                .fetch_external_ontology_types([reference.url().clone()], bypassed_types)
                .await
                .change_context(InsertionError)?;

            let created_data_types = if fetched_ontology_types.data_types.is_empty() {
                Vec::new()
            } else {
                self.store
                    .create_data_types(fetched_ontology_types.data_types.into_iter().map(
                        |(schema, metadata)| CreateDataTypeParams {
                            schema,
                            ownership: metadata.ownership,
                            conflict_behavior: ConflictBehavior::Skip,
                            provenance: ProvidedOntologyEditionProvenance {
                                actor_type: ActorType::Machine,
                                origin: OriginProvenance::from_empty_type(OriginType::Api),
                                sources: Vec::new(),
                            },
                            conversions: HashMap::new(),
                        },
                    ))
                    .await?
            };

            let created_property_types = if fetched_ontology_types.property_types.is_empty() {
                Vec::new()
            } else {
                self.store
                    .create_property_types(fetched_ontology_types.property_types.into_iter().map(
                        |(schema, metadata)| CreatePropertyTypeParams {
                            schema,
                            ownership: metadata.ownership,
                            conflict_behavior: ConflictBehavior::Skip,
                            provenance: ProvidedOntologyEditionProvenance {
                                actor_type: ActorType::Machine,
                                origin: OriginProvenance::from_empty_type(OriginType::Api),
                                sources: Vec::new(),
                            },
                        },
                    ))
                    .await?
            };

            let created_entity_types = if fetched_ontology_types.entity_types.is_empty() {
                Vec::new()
            } else {
                self.store
                    .create_entity_types(fetched_ontology_types.entity_types.into_iter().map(
                        |(schema, metadata)| CreateEntityTypeParams {
                            schema,
                            ownership: metadata.ownership,
                            conflict_behavior: ConflictBehavior::Skip,
                            provenance: ProvidedOntologyEditionProvenance {
                                actor_type: ActorType::Machine,
                                origin: OriginProvenance::from_empty_type(OriginType::Api),
                                sources: Vec::new(),
                            },
                            fetched_from_origin: true,
                        },
                    ))
                    .await?
            };

            Ok(created_data_types
                .into_iter()
                .map(OntologyTypeMetadata::DataType)
                .chain(
                    created_property_types
                        .into_iter()
                        .map(OntologyTypeMetadata::PropertyType),
                )
                .chain(
                    created_entity_types
                        .into_iter()
                        .map(OntologyTypeMetadata::EntityType),
                )
                .collect())
        } else {
            Ok(Vec::new())
        }
    }
}

impl<S> TypeFetcher for FetchingStore<S>
where
    S: DataTypeStore + PropertyTypeStore + EntityTypeStore + Send + Sync,
{
    #[tracing::instrument(level = "info", skip(self), fields(actor_id = ?self.context().actor()))]
    async fn insert_external_ontology_type(
        &mut self,
        reference: OntologyTypeReference<'_>,
    ) -> Result<OntologyTypeMetadata, Report<InsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.insert_external_types_by_reference(reference, ConflictBehavior::Fail, &HashSet::new())
            .await?
            .into_iter()
            .find(|metadata| {
                let record_id = metadata.record_id();
                let reference = reference.url();
                record_id.base_url == reference.base_url && record_id.version == reference.version
            })
            .ok_or_else(|| {
                Report::new(InsertionError).attach(format!(
                    "external type was not fetched: {}",
                    reference.url()
                ))
            })
    }
}

impl<I, R, S> ReadPaginated<R, S> for FetchingStore<I>
where
    I: ReadPaginated<R, S> + Send,
    R: QueryRecord,
    S: Sorting + Sync,
{
    type QueryResult = I::QueryResult;
    type ReadPaginatedStream = I::ReadPaginatedStream;

    async fn read_paginated(
        &self,
        filters: &[Filter<'_, R>],
        temporal_axes: Option<&QueryTemporalAxes>,
        sorting: &S,
        limit: Option<usize>,
        include_drafts: bool,
    ) -> Result<
        (
            Self::ReadPaginatedStream,
            <Self::QueryResult as QueryResult<R, S>>::Indices,
        ),
        Report<QueryError>,
    > {
        self.store
            .read_paginated(filters, temporal_axes, sorting, limit, include_drafts)
            .await
    }
}

impl<S, R> Read<R> for FetchingStore<S>
where
    S: Read<R> + Send,
    R: QueryRecord,
{
    type ReadStream = S::ReadStream;

    async fn read(
        &self,
        filters: &[Filter<'_, R>],
        temporal_axes: Option<&QueryTemporalAxes>,
        include_drafts: bool,
    ) -> Result<Self::ReadStream, Report<QueryError>> {
        self.store
            .read(filters, temporal_axes, include_drafts)
            .await
    }

    async fn read_one(
        &self,
        filters: &[Filter<'_, R>],
        temporal_axes: Option<&QueryTemporalAxes>,
        include_drafts: bool,
    ) -> Result<R, Report<QueryError>> {
        self.store
            .read_one(filters, temporal_axes, include_drafts)
            .await
    }
}

impl<S> ApiTokenStore for FetchingStore<S>
where
    S: ApiTokenStore + Send + Sync,
{
    async fn create_api_token(
        &mut self,
        params: CreateApiTokenParams,
    ) -> Result<ApiTokenMetadata, Report<ApiTokenInsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_api_token(params).await
    }

    async fn list_api_tokens(
        &self,
        web_id: WebId,
    ) -> Result<Vec<ApiTokenMetadata>, Report<ApiTokenRetrievalError>>
    where
        Self::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.list_api_tokens(web_id).await
    }

    async fn revoke_api_token(
        &mut self,
        web_id: WebId,
        token_id: ApiTokenId,
    ) -> Result<(), Report<ApiTokenRevocationError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.revoke_api_token(web_id, token_id).await
    }

    async fn revoke_web_api_tokens(
        &mut self,
        web_id: WebId,
    ) -> Result<u64, Report<WebApiTokenRevocationError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.revoke_web_api_tokens(web_id).await
    }

    async fn authenticate_api_token<F>(
        &mut self,
        token_id: ApiTokenId,
        verify: F,
    ) -> Result<UserId, Report<ApiTokenAuthenticationError>>
    where
        F: FnOnce(&ApiTokenCredential) -> Result<(), ApiTokenVerificationError> + Send,
        S::Context: OriginAttribution,
    {
        self.store.authenticate_api_token(token_id, verify).await
    }
}

impl<S> AccountStore for FetchingStore<S>
where
    S: AccountStore + Send + Sync,
{
    async fn create_user_actor(
        &mut self,
        params: CreateUserActorParams,
    ) -> Result<CreateUserActorResponse, Report<AccountInsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_user_actor(params).await
    }

    async fn create_machine_actor(
        &mut self,
        params: CreateMachineActorParams,
    ) -> Result<MachineId, Report<AccountInsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_machine_actor(params).await
    }

    async fn create_ai_actor(
        &mut self,
        params: CreateAiActorParams,
    ) -> Result<AiId, Report<AccountInsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_ai_actor(params).await
    }

    async fn get_user_by_id(&self, id: UserId) -> Result<Option<User>, Report<GetActorError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_user_by_id(id).await
    }

    async fn get_user_kratos_identity_id(
        &self,
        user_id: UserId,
    ) -> Result<Option<String>, Report<GetActorError>>
    where
        Self::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_user_kratos_identity_id(user_id).await
    }

    async fn get_machine_by_id(
        &self,
        id: MachineId,
    ) -> Result<Option<Machine>, Report<GetActorError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_machine_by_id(id).await
    }

    async fn get_machine_by_identifier(
        &self,
        identifier: &str,
    ) -> Result<Option<Machine>, Report<GetActorError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_machine_by_identifier(identifier).await
    }

    async fn get_ai_by_id(&self, id: AiId) -> Result<Option<Ai>, Report<GetActorError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_ai_by_id(id).await
    }

    async fn get_ai_by_identifier(
        &self,
        identifier: &str,
    ) -> Result<Option<Ai>, Report<GetActorError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_ai_by_identifier(identifier).await
    }

    async fn get_web_by_id(&self, id: WebId) -> Result<Option<Web>, Report<WebRetrievalError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_web_by_id(id).await
    }

    async fn update_web_shortname(
        &mut self,
        id: WebId,
        shortname: &str,
    ) -> Result<(), Report<WebUpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.update_web_shortname(id, shortname).await
    }

    async fn get_web_by_shortname(
        &self,
        shortname: &str,
    ) -> Result<Option<Web>, Report<WebRetrievalError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_web_by_shortname(shortname).await
    }

    async fn create_org_web(
        &mut self,
        params: CreateOrgWebParams,
    ) -> Result<CreateWebResponse, Report<WebInsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_org_web(params).await
    }

    async fn create_team(
        &mut self,
        params: CreateTeamParams,
    ) -> Result<TeamId, Report<AccountGroupInsertionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.create_team(params).await
    }

    async fn get_team_by_id(&self, id: TeamId) -> Result<Option<Team>, Report<TeamRetrievalError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_team_by_id(id).await
    }

    async fn get_team_by_name(&self, name: &str) -> Result<Option<Team>, Report<TeamRetrievalError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.get_team_by_name(name).await
    }
}

impl<S> DataTypeStore for FetchingStore<S>
where
    S: DataTypeStore + PropertyTypeStore + EntityTypeStore + Send + Sync,
{
    async fn create_data_types<P>(
        &mut self,
        params: P,
    ) -> Result<Vec<DataTypeMetadata>, Report<InsertionError>>
    where
        S::Context: CallerAttribution,
        P: IntoIterator<Item = CreateDataTypeParams> + Send,
    {
        let creation_parameters = params.into_iter().collect::<Vec<_>>();
        let requested_types = creation_parameters
            .iter()
            .map(|parameters| parameters.schema.id())
            .collect::<HashSet<_>>();

        self.insert_external_types(
            creation_parameters
                .iter()
                .map(|parameters| &parameters.schema),
            &requested_types,
        )
        .await
        .attach_with(|| {
            requested_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        })?;

        self.store.create_data_types(creation_parameters).await
    }

    async fn count_data_types(
        &self,
        params: CountDataTypesParams<'_>,
    ) -> Result<usize, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.count_data_types(params).await
    }

    async fn query_data_types(
        &self,
        params: QueryDataTypesParams<'_>,
    ) -> Result<QueryDataTypesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_data_types(params).await
    }

    async fn query_data_type_subgraph(
        &self,
        params: QueryDataTypeSubgraphParams<'_>,
    ) -> Result<QueryDataTypeSubgraphResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_data_type_subgraph(params).await
    }

    async fn update_data_types<P>(
        &mut self,
        params: P,
    ) -> Result<Vec<DataTypeMetadata>, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
        P: IntoIterator<Item = UpdateDataTypesParams, IntoIter: Send> + Send,
    {
        let update_parameters = params.into_iter().collect::<Vec<_>>();
        let requested_types = update_parameters
            .iter()
            .map(|parameters| parameters.schema.id())
            .collect::<HashSet<_>>();

        self.insert_external_types(
            update_parameters
                .iter()
                .map(|parameters| &parameters.schema),
            &requested_types,
        )
        .await
        .change_context(UpdateError)
        .attach_with(|| {
            requested_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        })?;

        self.store.update_data_types(update_parameters).await
    }

    async fn archive_data_type(
        &mut self,
        params: ArchiveDataTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.archive_data_type(params).await
    }

    async fn unarchive_data_type(
        &mut self,
        params: UnarchiveDataTypeParams,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.unarchive_data_type(params).await
    }

    async fn update_data_type_embeddings(
        &mut self,
        params: UpdateDataTypeEmbeddingParams<'_>,
    ) -> Result<(), Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.update_data_type_embeddings(params).await
    }

    async fn find_data_type_conversion_targets(
        &self,
        params: FindDataTypeConversionTargetsParams,
    ) -> Result<FindDataTypeConversionTargetsResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.find_data_type_conversion_targets(params).await
    }

    async fn reindex_data_type_cache(&mut self) -> Result<(), Report<UpdateError>>
    where
        Self::Context: OriginAttribution,
    {
        self.store.reindex_data_type_cache().await
    }

    async fn has_permission_for_data_types(
        &self,
        params: HasPermissionForDataTypesParams<'_>,
    ) -> Result<HashSet<VersionedUrl>, Report<CheckPermissionError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.has_permission_for_data_types(params).await
    }
}

impl<S> PropertyTypeStore for FetchingStore<S>
where
    S: DataTypeStore + PropertyTypeStore + EntityTypeStore + Send + Sync,
{
    async fn create_property_types<P>(
        &mut self,
        params: P,
    ) -> Result<Vec<PropertyTypeMetadata>, Report<InsertionError>>
    where
        S::Context: CallerAttribution,
        P: IntoIterator<Item = CreatePropertyTypeParams, IntoIter: Send> + Send,
    {
        let creation_parameters = params.into_iter().collect::<Vec<_>>();
        let requested_types = creation_parameters
            .iter()
            .map(|parameters| parameters.schema.id())
            .collect::<HashSet<_>>();

        self.insert_external_types(
            creation_parameters
                .iter()
                .map(|parameters| &parameters.schema),
            &requested_types,
        )
        .await
        .attach_with(|| {
            requested_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        })?;

        self.store.create_property_types(creation_parameters).await
    }

    async fn count_property_types(
        &self,
        params: CountPropertyTypesParams<'_>,
    ) -> Result<usize, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.count_property_types(params).await
    }

    async fn query_property_types(
        &self,
        params: QueryPropertyTypesParams<'_>,
    ) -> Result<QueryPropertyTypesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_property_types(params).await
    }

    async fn query_property_type_subgraph(
        &self,
        params: QueryPropertyTypeSubgraphParams<'_>,
    ) -> Result<QueryPropertyTypeSubgraphResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_property_type_subgraph(params).await
    }

    async fn update_property_types<P>(
        &mut self,
        params: P,
    ) -> Result<Vec<PropertyTypeMetadata>, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
        P: IntoIterator<Item = UpdatePropertyTypesParams, IntoIter: Send> + Send,
    {
        let update_parameters = params.into_iter().collect::<Vec<_>>();
        let requested_types = update_parameters
            .iter()
            .map(|parameters| parameters.schema.id())
            .collect::<HashSet<_>>();

        self.insert_external_types(
            update_parameters
                .iter()
                .map(|parameters| &parameters.schema),
            &requested_types,
        )
        .await
        .change_context(UpdateError)
        .attach_with(|| {
            requested_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        })?;

        self.store.update_property_types(update_parameters).await
    }

    async fn archive_property_type(
        &mut self,

        params: ArchivePropertyTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.archive_property_type(params).await
    }

    async fn unarchive_property_type(
        &mut self,

        params: UnarchivePropertyTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.unarchive_property_type(params).await
    }

    async fn update_property_type_embeddings(
        &mut self,

        params: UpdatePropertyTypeEmbeddingParams<'_>,
    ) -> Result<(), Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.update_property_type_embeddings(params).await
    }

    async fn has_permission_for_property_types(
        &self,
        params: HasPermissionForPropertyTypesParams<'_>,
    ) -> Result<HashSet<VersionedUrl>, Report<CheckPermissionError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.has_permission_for_property_types(params).await
    }
}

impl<S> EntityTypeStore for FetchingStore<S>
where
    S: DataTypeStore + PropertyTypeStore + EntityTypeStore + Send + Sync,
{
    async fn create_entity_types<P>(
        &mut self,
        params: P,
    ) -> Result<Vec<EntityTypeMetadata>, Report<InsertionError>>
    where
        S::Context: CallerAttribution,
        P: IntoIterator<Item = CreateEntityTypeParams, IntoIter: Send> + Send,
    {
        let creation_parameters = params.into_iter().collect::<Vec<_>>();
        let requested_types = creation_parameters
            .iter()
            .map(|parameters| parameters.schema.id())
            .collect::<HashSet<_>>();

        self.insert_external_types(
            creation_parameters
                .iter()
                .map(|parameters| &parameters.schema),
            &requested_types,
        )
        .await
        .attach_with(|| {
            requested_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        })?;

        self.store.create_entity_types(creation_parameters).await
    }

    async fn count_entity_types(
        &self,
        params: CountEntityTypesParams<'_>,
    ) -> Result<usize, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.count_entity_types(params).await
    }

    async fn query_entity_types(
        &self,
        params: QueryEntityTypesParams<'_>,
    ) -> Result<QueryEntityTypesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_entity_types(params).await
    }

    async fn search_entity_types(
        &self,
        params: SearchEntityTypesParams,
    ) -> Result<SearchEntityTypesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.search_entity_types(params).await
    }

    async fn get_closed_multi_entity_types<I, J>(
        &self,
        entity_type_ids: I,
        temporal_axes: QueryTemporalAxesUnresolved,
        include_resolved: Option<IncludeResolvedEntityTypeOption>,
    ) -> Result<GetClosedMultiEntityTypesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
        I: IntoIterator<Item = J> + Send,
        J: IntoIterator<Item = VersionedUrl> + Send,
    {
        self.store
            .get_closed_multi_entity_types(entity_type_ids, temporal_axes, include_resolved)
            .await
    }

    async fn query_entity_type_subgraph(
        &self,
        params: QueryEntityTypeSubgraphParams<'_>,
    ) -> Result<QueryEntityTypeSubgraphResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_entity_type_subgraph(params).await
    }

    async fn update_entity_types<P>(
        &mut self,
        params: P,
    ) -> Result<Vec<EntityTypeMetadata>, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
        P: IntoIterator<Item = UpdateEntityTypesParams, IntoIter: Send> + Send,
    {
        let update_parameters = params.into_iter().collect::<Vec<_>>();
        let requested_types = update_parameters
            .iter()
            .map(|parameters| parameters.schema.id())
            .collect::<HashSet<_>>();

        self.insert_external_types(
            update_parameters
                .iter()
                .map(|parameters| &parameters.schema),
            &requested_types,
        )
        .await
        .change_context(UpdateError)
        .attach_with(|| {
            requested_types
                .iter()
                .map(ToString::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        })?;

        self.store.update_entity_types(update_parameters).await
    }

    async fn archive_entity_type(
        &mut self,

        params: ArchiveEntityTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.archive_entity_type(params).await
    }

    async fn unarchive_entity_type(
        &mut self,

        params: UnarchiveEntityTypeParams<'_>,
    ) -> Result<OntologyTemporalMetadata, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.unarchive_entity_type(params).await
    }

    async fn update_entity_type_embeddings(
        &mut self,

        params: UpdateEntityTypeEmbeddingParams<'_>,
    ) -> Result<(), Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.update_entity_type_embeddings(params).await
    }

    async fn reindex_entity_type_cache(&mut self) -> Result<(), Report<UpdateError>>
    where
        Self::Context: OriginAttribution,
    {
        self.store.reindex_entity_type_cache().await
    }

    async fn has_permission_for_entity_types(
        &self,
        params: HasPermissionForEntityTypesParams<'_>,
    ) -> Result<HashSet<VersionedUrl>, Report<CheckPermissionError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.has_permission_for_entity_types(params).await
    }
}

impl<S> EntityStore for FetchingStore<S>
where
    S: DataTypeStore + PropertyTypeStore + EntityTypeStore + EntityStore + Send + Sync,
{
    async fn create_entities(
        &mut self,
        params: Vec<CreateEntityParams>,
    ) -> Result<Vec<Entity>, Report<EntityCreationError>>
    where
        S::Context: CallerAttribution,
    {
        let type_ids = params
            .iter()
            .flat_map(|params| &params.entity_type_ids)
            .collect::<HashSet<_>>();

        for entity_type_id in type_ids {
            let entity_type_reference = EntityTypeReference {
                url: entity_type_id.clone(),
            };
            self.insert_external_types_by_reference(
                OntologyTypeReference::EntityTypeReference(&entity_type_reference),
                ConflictBehavior::Skip,
                &HashSet::new(),
            )
            .await
            .change_context(EntityCreationError::Store)?;
        }

        self.store.create_entities(params).await
    }

    async fn validate_entities(
        &self,
        params: Vec<ValidateEntityParams<'_>>,
    ) -> Result<HashMap<usize, EntityValidationReport>, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.validate_entities(params).await
    }

    async fn query_entities(
        &mut self,
        params: QueryEntitiesParams<'_>,
    ) -> Result<QueryEntitiesResponse<'static>, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_entities(params).await
    }

    async fn search_entities(
        &mut self,
        params: SearchEntitiesParams,
    ) -> Result<SearchEntitiesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.search_entities(params).await
    }

    async fn query_entity_subgraph(
        &mut self,
        params: QueryEntitySubgraphParams<'_>,
    ) -> Result<QueryEntitySubgraphResponse<'static>, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store.query_entity_subgraph(params).await
    }

    async fn get_entity_by_id(
        &mut self,
        entity_id: EntityId,
        transaction_time: Option<Timestamp<TransactionTime>>,
        decision_time: Option<Timestamp<DecisionTime>>,
    ) -> Result<Option<Entity>, Report<QueryError>>
    where
        S::Context: ActorAttribution,
    {
        self.store
            .get_entity_by_id(entity_id, transaction_time, decision_time)
            .await
    }

    async fn summarize_entities(
        &self,
        params: SummarizeEntitiesParams<'_>,
    ) -> Result<SummarizeEntitiesResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.summarize_entities(params).await
    }

    async fn query_entities_table(
        &mut self,
        params: QueryEntitiesTableParams,
    ) -> Result<QueryEntitiesTableResponse, Report<QueryError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.query_entities_table(params).await
    }

    async fn patch_entities(
        &mut self,
        params: Vec<PatchEntityParams>,
    ) -> Result<Vec<Entity>, Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        for param in &params {
            for entity_type_id in &param.entity_type_ids {
                self.insert_external_types_by_reference(
                    OntologyTypeReference::EntityTypeReference(&EntityTypeReference {
                        url: entity_type_id.clone(),
                    }),
                    ConflictBehavior::Skip,
                    &HashSet::new(),
                )
                .await
                .change_context(UpdateError)?;
            }
        }

        self.store.patch_entities(params).await
    }

    async fn delete_entities(
        &mut self,
        params: DeleteEntitiesParams<'_>,
    ) -> Result<DeletionSummary, Report<DeletionError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.delete_entities(params).await
    }

    async fn update_entity_embeddings(
        &mut self,
        params: UpdateEntityEmbeddingsParams<'_>,
    ) -> Result<(), Report<UpdateError>>
    where
        S::Context: CallerAttribution,
    {
        self.store.update_entity_embeddings(params).await
    }

    async fn cluster_entities(
        &self,
        params: ClusterEntitiesParams,
    ) -> Result<ClusterEntitiesResponse, Report<ClusterError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.cluster_entities(params).await
    }

    async fn reindex_entity_cache(&mut self) -> Result<(), Report<UpdateError>>
    where
        Self::Context: OriginAttribution,
    {
        self.store.reindex_entity_cache().await
    }

    async fn has_permission_for_entities(
        &self,
        params: HasPermissionForEntitiesParams<'_>,
    ) -> Result<HashMap<EntityId, Vec<EntityEditionId>>, Report<CheckPermissionError>>
    where
        S::Context: ActorAttribution<Actor = ActorId>,
    {
        self.store.has_permission_for_entities(params).await
    }
}
