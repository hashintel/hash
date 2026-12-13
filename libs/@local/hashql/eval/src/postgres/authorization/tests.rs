//! Mock store for authorization unit tests.
//!
//! Returns pre-configured policies without requiring a database connection.

use alloc::alloc::Global;
use core::{fmt::Write as _, future};
use std::{collections::HashSet, path::PathBuf};

use error_stack::Report;
use hash_graph_authorization::policies::{
    ContextBuilder, Effect, MergePolicies, Policy, PolicyComponents, PolicyId, ResolvedPolicy,
    action::ActionName,
    resource::{
        DataTypeResource, EntityResource, EntityResourceConstraint, EntityResourceFilter,
        EntityTypeResource, PropertyTypeResource, ResourceConstraint,
    },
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
use hash_graph_store::filter::{
    Parameter,
    protection::{
        PropertyFilter, PropertyFilterEntityQueryPath, PropertyFilterExpression,
        PropertyFilterExpressionList, PropertyProtectionFilterConfig,
    },
};
use hashql_core::{
    heap::{Heap, SymbolAllocator as _},
    module::std_lib::graph::types::knowledge::entity as entity_types,
    symbol::sym,
    r#type::environment::Environment,
    value,
};
use hashql_mir::{
    body::{
        basic_block::BasicBlockId, constant::Constant, local::Local, operand::Operand,
        terminator::GraphReadBody,
    },
    builder::body,
    def::DefId,
    intern::Interner,
};
use insta::{Settings, assert_snapshot};
use type_system::{
    knowledge::entity::id::{EntityEditionId, EntityUuid},
    ontology::{
        BaseUrl, VersionedUrl,
        id::{OntologyTypeMajorVersion, OntologyTypeVersion},
    },
    principal::{
        actor::{ActorEntityUuid, ActorId, MachineId, UserId},
        actor_group::{ActorGroup, ActorGroupEntityUuid, ActorGroupId, Team, TeamId, WebId},
        role::{RoleName, TeamRole, TeamRoleId, WebRole, WebRoleId},
    },
};
use uuid::Uuid;

use super::{policy::PolicyTranslationUnit, protection::ProtectionTranslationUnit};
use crate::{
    context::CodeGenerationContext,
    postgres::{
        AuthorizationPatch, Parameters, PostgresCompiler, PreparedQuery, PreparedQueryPatch,
        parameters::AuxiliaryParameters,
        projections::{AuxiliaryProjections, EntityEditionColumns, Projections},
        tests::{CompilationFixture, format_body, lint_sql},
    },
};

pub(crate) struct Fixture {
    pub projections: AuxiliaryProjections,
    pub parameters: AuxiliaryParameters<Global>,
}

impl Fixture {
    pub(crate) fn new() -> Self {
        let base = Projections::new();
        let params = Parameters::new_in(Global);

        Self {
            projections: AuxiliaryProjections::new(&base),
            parameters: AuxiliaryParameters::new(&params, Global),
        }
    }

    pub(crate) fn with_shared_edition_cache() -> Self {
        let mut base = Projections::new();
        base.entity_edition_cache();
        let parameters = Parameters::new_in(Global);

        Self {
            projections: AuxiliaryProjections::new(&base),
            parameters: AuxiliaryParameters::new(&parameters, Global),
        }
    }

    pub(crate) fn policy(&mut self) -> PolicyTranslationUnit<'_, Global> {
        PolicyTranslationUnit {
            projections: &mut self.projections,
            parameters: &mut self.parameters,
            actor_id: Some(ActorId::User(UserId::new(ACTOR_UUID))),
        }
    }

    pub(crate) fn policy_anon(&mut self) -> PolicyTranslationUnit<'_, Global> {
        PolicyTranslationUnit {
            projections: &mut self.projections,
            parameters: &mut self.parameters,
            actor_id: None,
        }
    }

    pub(crate) fn protection(&mut self) -> ProtectionTranslationUnit<'_, Global> {
        ProtectionTranslationUnit {
            projections: &mut self.projections,
            parameters: &mut self.parameters,
            actor_id: Some(ActorId::User(UserId::new(ACTOR_UUID))),
        }
    }
}

/// Mock [`PolicyStore`] backed by pre-configured policies for an actor.
pub(crate) struct MockStore<F> {
    pub actor_id: Option<ActorId>,
    pub is_instance_admin: bool,
    pub policies: Vec<F>,
}

impl<F> PolicyStore for MockStore<F>
where
    F: Fn() -> ResolvedPolicy + Send + Sync,
{
    async fn create_policy(
        &mut self,
        _: ActorId,
        _: PolicyCreationParams,
    ) -> Result<PolicyId, Report<CreatePolicyError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn get_policy_by_id(
        &self,
        _: ActorId,
        _: PolicyId,
    ) -> Result<Option<Policy>, Report<GetPoliciesError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn query_policies(
        &self,
        _: ActorId,
        _: &PolicyFilter,
    ) -> Result<Vec<Policy>, Report<GetPoliciesError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    fn resolve_policies_for_actor(
        &self,
        authenticated_actor: Option<ActorId>,
        params: ResolvePoliciesParams<'_>,
    ) -> impl Future<Output = Result<Vec<ResolvedPolicy>, Report<GetPoliciesError>>> {
        assert_eq!(
            authenticated_actor, self.actor_id,
            "should resolve policies for the fixture's actor",
        );
        assert!(
            params.actions.contains(&ActionName::ViewEntity),
            "MockStore expects ViewEntity action",
        );

        future::ready(Ok(self.policies.iter().map(|policy| (policy)()).collect()))
    }

    async fn update_policy_by_id(
        &mut self,
        _: ActorId,
        _: PolicyId,
        _: &[PolicyUpdateOperation],
    ) -> Result<Policy, Report<UpdatePolicyError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn archive_policy_by_id(
        &mut self,
        _: ActorId,
        _: PolicyId,
    ) -> Result<(), Report<RemovePolicyError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn delete_policy_by_id(
        &mut self,
        _: ActorId,
        _: PolicyId,
    ) -> Result<(), Report<RemovePolicyError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn seed_system_policies(&mut self) -> Result<(), Report<EnsureSystemPoliciesError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn build_entity_type_context(
        &self,
        _: &[&VersionedUrl],
    ) -> Result<Vec<EntityTypeResource<'_>>, Report<[BuildEntityTypeContextError]>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn build_property_type_context(
        &self,
        _: &[&VersionedUrl],
    ) -> Result<Vec<PropertyTypeResource<'_>>, Report<[BuildPropertyTypeContextError]>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn build_data_type_context(
        &self,
        _: &[&VersionedUrl],
    ) -> Result<Vec<DataTypeResource<'_>>, Report<[BuildDataTypeContextError]>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn build_entity_context(
        &self,
        _: &[EntityEditionId],
    ) -> Result<Vec<EntityResource<'static>>, Report<[BuildEntityContextError]>> {
        unimplemented!("not needed for authorization expression tests")
    }
}

impl<F> PrincipalStore for MockStore<F>
where
    F: Send + Sync,
{
    async fn get_or_create_system_machine(
        &mut self,
        _: &str,
    ) -> Result<MachineId, Report<GetSystemAccountError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn create_web(
        &mut self,
        _: ActorId,
        _: CreateWebParameter,
    ) -> Result<CreateWebResponse, Report<WebCreationError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn get_web_roles(
        &mut self,
        _: ActorId,
        _: WebId,
    ) -> Result<std::collections::HashMap<WebRoleId, WebRole>, Report<WebRoleError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn get_team_roles(
        &mut self,
        _: ActorId,
        _: TeamId,
    ) -> Result<std::collections::HashMap<TeamRoleId, TeamRole>, Report<TeamRoleError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn assign_role(
        &mut self,
        _: ActorId,
        _: ActorEntityUuid,
        _: ActorGroupEntityUuid,
        _: RoleName,
    ) -> Result<RoleAssignmentStatus, Report<RoleAssignmentError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn get_actor_group_role(
        &mut self,
        _: ActorEntityUuid,
        _: ActorGroupEntityUuid,
    ) -> Result<Option<RoleName>, Report<RoleAssignmentError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn get_role_assignments(
        &mut self,
        _: ActorGroupEntityUuid,
        _: RoleName,
    ) -> Result<Vec<ActorEntityUuid>, Report<RoleAssignmentError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn unassign_role(
        &mut self,
        _: ActorId,
        _: ActorEntityUuid,
        _: ActorGroupEntityUuid,
        _: RoleName,
    ) -> Result<RoleUnassignmentStatus, Report<RoleAssignmentError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    async fn determine_actor(
        &self,
        _: ActorEntityUuid,
    ) -> Result<ActorId, Report<DetermineActorError>> {
        unimplemented!("not needed for authorization expression tests")
    }

    fn build_principal_context(
        &self,
        actor_id: ActorId,
        context_builder: &mut ContextBuilder,
    ) -> impl Future<Output = Result<(), Report<BuildPrincipalContextError>>> {
        assert_eq!(
            Some(actor_id),
            self.actor_id,
            "MockStore received unexpected actor in build_principal_context",
        );
        if self.is_instance_admin {
            context_builder.add_actor_group(&ActorGroup::Team(Team {
                id: TeamId::new(Uuid::nil()),
                name: "instance-admins".to_owned(),
                parent_id: ActorGroupId::Web(WebId::new(Uuid::nil())),
                roles: HashSet::new(),
            }));
        }

        future::ready(Ok(()))
    }
}

pub(crate) const ACTOR_UUID: Uuid = Uuid::from_u128(0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA);
pub(crate) const ENTITY_UUID_1: Uuid = Uuid::from_u128(0x1111_1111_1111_1111_1111_1111_1111_1111);
pub(crate) const ENTITY_UUID_2: Uuid = Uuid::from_u128(0x2222_2222_2222_2222_2222_2222_2222_2222);
pub(crate) const WEB_UUID_1: Uuid = Uuid::from_u128(0x3333_3333_3333_3333_3333_3333_3333_3333);

pub(crate) fn policy_components(
    actor_id: Option<ActorId>,
    policies: Vec<Box<dyn Fn() -> ResolvedPolicy + Send + Sync>>,
) -> PolicyComponents {
    let store = MockStore {
        actor_id,
        is_instance_admin: false,
        policies,
    };

    futures_lite::future::block_on(
        PolicyComponents::builder(&store, actor_id)
            .with_action(ActionName::ViewEntity, MergePolicies::Yes)
            .into_future(),
    )
    .expect("should build mock policy components")
}

const PERMIT_POLICY_UUID: Uuid = Uuid::from_u128(0xBBBB_BBBB_BBBB_BBBB_BBBB_BBBB_BBBB_BBBB);
const FORBID_POLICY_UUID: Uuid = Uuid::from_u128(0xCCCC_CCCC_CCCC_CCCC_CCCC_CCCC_CCCC_CCCC);

pub(crate) fn permit<'resource>(
    resource: impl Fn() -> Option<ResourceConstraint> + Send + Sync + 'resource,
) -> Box<dyn Fn() -> ResolvedPolicy + Send + Sync + 'resource> {
    Box::new(move || ResolvedPolicy {
        original_policy_id: PolicyId::new(PERMIT_POLICY_UUID),
        effect: Effect::Permit,
        actions: vec![ActionName::ViewEntity],
        resource: (resource)(),
    })
}

pub(crate) fn forbid<'resource>(
    resource: impl Fn() -> Option<ResourceConstraint> + Send + Sync + 'resource,
) -> Box<dyn Fn() -> ResolvedPolicy + Send + Sync + 'resource> {
    Box::new(move || ResolvedPolicy {
        original_policy_id: PolicyId::new(FORBID_POLICY_UUID),
        effect: Effect::Forbid,
        actions: vec![ActionName::ViewEntity],
        resource: (resource)(),
    })
}

pub(crate) fn policy_components_admin(
    actor_id: Option<ActorId>,
    policies: Vec<Box<dyn Fn() -> ResolvedPolicy + Send + Sync>>,
) -> PolicyComponents {
    let store = MockStore {
        actor_id,
        is_instance_admin: true,
        policies,
    };

    futures_lite::future::block_on(
        PolicyComponents::builder(&store, actor_id)
            .with_action(ActionName::ViewEntity, MergePolicies::Yes)
            .into_future(),
    )
    .expect("should build mock policy components")
}

pub(crate) fn make_url(base: &str, version: OntologyTypeMajorVersion) -> VersionedUrl {
    VersionedUrl {
        base_url: BaseUrl::new(base.to_owned()).expect("valid base URL"),
        version: OntologyTypeVersion {
            major: version,
            pre_release: None,
        },
    }
}

fn compile_and_patch<'heap>(
    fixture: &CompilationFixture<'heap>,
    heap: &'heap Heap,
    policy: &hash_graph_authorization::policies::PolicyComponents,
    properties: &PropertyProtectionFilterConfig<'_>,
) -> String {
    let mut scratch = hashql_core::heap::Scratch::new();
    let def = fixture.def();

    let mut context = CodeGenerationContext::new_in(
        &fixture.env,
        &fixture.interner,
        &fixture.bodies,
        &fixture.execution,
        heap,
        scratch.as_mut_scope(),
    );

    let mut filters = hashql_core::heap::Vec::new_in(heap);
    filters.push(GraphReadBody::Filter(def, Local::ENV));

    let read = hashql_mir::body::terminator::GraphRead {
        head: hashql_mir::body::terminator::GraphReadHead::Entity {
            axis: hashql_mir::body::operand::Operand::Place(hashql_mir::body::place::Place::local(
                Local::ENV,
            )),
        },
        body: filters,
        tail: hashql_mir::body::terminator::GraphReadTail::Collect,
        target: BasicBlockId::START,
    };

    let mut prepared_query = {
        let mut compiler = PostgresCompiler::new_in(&mut context, scratch.as_mut_scope());
        compiler.compile_graph_read(&read)
    };

    assert!(
        context.diagnostics.is_empty(),
        "unexpected diagnostics from compilation",
    );

    let patch = PreparedQueryPatch::new().layer(AuthorizationPatch::new(policy, properties));
    patch.apply(&mut prepared_query, Global);

    let body = format_body(fixture, heap);
    let sql = lint_sql(&prepared_query.transpile().to_string());
    let compiled_params = format!("{}", prepared_query.parameters);
    let auxiliary_params = format!("{:?}", prepared_query.auxiliary_parameters);

    let mut output = String::new();
    writeln!(output, "{:=^80}\n", " MIR ").expect("write to String");
    write!(output, "{body}").expect("write to String");
    writeln!(output, "\n{:=^80}\n", " SQL ").expect("write to String");
    write!(output, "{sql}").expect("write to String");
    if !compiled_params.is_empty() {
        writeln!(output, "\n{:=^80}\n", " Compiled Parameters ").expect("write to String");
        write!(output, "{compiled_params}").expect("write to String");
    }
    writeln!(output, "\n{:=^80}\n", " Auxiliary Parameters ").expect("write to String");
    write!(output, "{auxiliary_params}").expect("write to String");
    output
}

fn snapshot_settings() -> Settings {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut settings = Settings::clone_current();
    settings.set_snapshot_path(manifest_dir.join("tests/ui/postgres/authorization/integration"));
    settings.set_prepend_module_to_snapshot(false);
    settings
}

/// Applies constrained policy admission and property protection masking to a property filter.
#[test]
fn patch_with_policy_and_protection() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             field_val: String, input_val: String, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_name = v_props.name: ?;

        bb0() {
            field_val = load v_name;
            input_val = input.load! "expected";
            result = bin.== field_val input_val;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);

    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(
        actor,
        vec![
            permit(|| {
                Some(
                        hash_graph_authorization::policies::resource::ResourceConstraint::Entity(
                            hash_graph_authorization::policies::resource::EntityResourceConstraint::Exact {
                                id: EntityUuid::new(ENTITY_UUID_1),
                            },
                        ),
                    )
            }),
            permit(|| {
                Some(
                    hash_graph_authorization::policies::resource::ResourceConstraint::Web {
                        web_id: WebId::new(WEB_UUID_1),
                    },
                )
            }),
            forbid(|| {
                Some(
                        hash_graph_authorization::policies::resource::ResourceConstraint::Entity(
                            hash_graph_authorization::policies::resource::EntityResourceConstraint::Any {
                                filter: hash_graph_authorization::policies::resource::EntityResourceFilter::IsOfType {
                                    entity_type: make_url(
                                        "https://hash.ai/@h/types/entity-type/restricted/",
                                        OntologyTypeMajorVersion::MIN,
                                    ),
                                },
                            },
                        ),
                    )
            }),
        ],
    );

    let mut properties = PropertyProtectionFilterConfig::new();
    properties.protect_property(
        BaseUrl::new("https://hash.ai/@h/types/property-type/email/".to_owned())
            .expect("valid base URL"),
        PropertyFilter::Equal(
            PropertyFilterExpression::Path {
                path: PropertyFilterEntityQueryPath::Uuid,
            },
            PropertyFilterExpression::ActorId,
        ),
    );

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("patch_with_policy_and_protection", report);
}

/// Blank permit without protection rules appends `TRUE` to `WHERE` and leaves projections intact.
#[test]
fn patch_blank_permit_no_protection() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             result: Bool;

        bb0() {
            result = input.load! "flag";
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);

    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);
    let properties = PropertyProtectionFilterConfig::new();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("patch_blank_permit_no_protection", report);
}

/// Blank forbid appends `FALSE` to `WHERE` while keeping property protection masking intact.
#[test]
fn patch_blank_forbid() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             field_val: String, input_val: String, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_name = v_props.name: ?;

        bb0() {
            field_val = load v_name;
            input_val = input.load! "expected";
            result = bin.== field_val input_val;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);

    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![forbid(|| None)]);
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("patch_blank_forbid", report);
}

/// Instance admin bypasses property protection even with non-empty protection rules.
#[test]
fn patch_instance_admin() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             field_val: String, input_val: String, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_name = v_props.name: ?;

        bb0() {
            field_val = load v_name;
            input_val = input.load! "expected";
            result = bin.== field_val input_val;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);

    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components_admin(actor, vec![permit(|| None)]);
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("patch_instance_admin", report);
}

/// `TypeBaseUrls` protection filter keeps `entity_edition_cache` in scope inside `entity_editions`.
#[test]
fn patch_protection_with_type_base_urls() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             field_val: String, input_val: String, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_name = v_props.name: ?;

        bb0() {
            field_val = load v_name;
            input_val = input.load! "expected";
            result = bin.== field_val input_val;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);

    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);

    // Protection uses TypeBaseUrls path, which demands entity_edition_cache join.
    let mut properties = PropertyProtectionFilterConfig::new();
    properties.protect_property(
        BaseUrl::new("https://hash.ai/@h/types/property-type/email/".to_owned())
            .expect("valid base URL"),
        PropertyFilter::In(
            PropertyFilterExpression::Parameter {
                parameter: Parameter::Text(alloc::borrow::Cow::Borrowed(
                    "https://hash.ai/@h/types/entity-type/user/",
                )),
            },
            PropertyFilterExpressionList::Path {
                path: PropertyFilterEntityQueryPath::TypeBaseUrls,
            },
        ),
    );

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("patch_protection_with_type_base_urls", report);
}

#[test]
fn patch_empty_editions_projection() {
    use hash_graph_postgres_store::store::postgres::query::{
        Constant, SelectExpression, SelectStatement, SimpleSelect,
    };
    use hashql_mir::pass::execution::VertexType;

    let mut projections = Projections::new();
    projections.entity_edition_columns(EntityEditionColumns::EMPTY);
    let from = projections.build_from(Vec::new());
    let statement = SelectStatement::builder()
        .select_clause(
            SimpleSelect::builder()
                .selects(vec![SelectExpression::new(Constant::U32(1))])
                .from(from)
                .build(),
        )
        .build();
    let parameters = Parameters::new_in(Global);
    let auxiliary_parameters = AuxiliaryParameters::new(&parameters, Global);
    let mut query = PreparedQuery {
        vertex_type: VertexType::Entity,
        parameters,
        statement,
        columns: Vec::new_in(Global),
        projections,
        auxiliary_parameters,
    };

    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);
    let properties = PropertyProtectionFilterConfig::hash_default();
    PreparedQueryPatch::new()
        .layer(AuthorizationPatch::new(&policy, &properties))
        .apply(&mut query, Global);

    let sql = query.transpile().to_string();
    assert!(
        sql.contains("SELECT 1\nFROM \"entity_editions\" AS \"ee\""),
        "empty entity_editions projection should remain `SELECT 1` without grafting:\n{sql}",
    );
    assert!(
        !sql.contains(r#""entity_edition_cache""#),
        "empty entity_editions projection should not pull in `entity_edition_cache`:\n{sql}",
    );
}

#[test]
fn patch_archived_only() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             archived: Bool;
        @proj metadata = vertex.metadata: ?,
              archived_field = metadata.archived: Bool;

        bb0() {
            archived = load archived_field;
            return archived;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert!(
        !report.contains(r#""entity_edition_cache""#),
        "archived-only query should not join entity_edition_cache:\n{report}",
    );
    assert!(
        !report.contains(r#""properties""#),
        "archived-only query should omit `properties`:\n{report}",
    );
    assert!(
        !report.contains(r#""property_metadata""#),
        "archived-only query should omit `property_metadata`:\n{report}",
    );
    assert!(
        report.contains(r#""ee"."archived" AS "archived""#),
        "archived-only query should project `archived`:\n{report}",
    );
}

#[test]
fn patch_provenance_only() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             edition_provenance: ?, expected: ?, result: Bool;
        @proj metadata = vertex.metadata: ?,
              provenance = metadata.provenance: ?,
              edition = provenance.edition: ?;

        bb0() {
            edition_provenance = load edition;
            expected = input.load! "expected";
            result = bin.== edition_provenance expected;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert!(
        !report.contains(r#""entity_edition_cache""#),
        "edition-provenance query should not join entity_edition_cache:\n{report}",
    );
    assert!(
        !report.contains(r#""properties""#),
        "edition-provenance query should omit `properties`:\n{report}",
    );
    assert!(
        !report.contains(r#""property_metadata""#),
        "edition-provenance query should omit `property_metadata`:\n{report}",
    );
    assert!(
        report.contains(r#""ee"."created_by_id" AS "created_by_id""#)
            && report.contains(r#""ee"."provenance" AS "provenance""#),
        "edition-provenance query should project `created_by_id` and `provenance`:\n{report}",
    );
}

#[test]
fn patch_shared_edition_cache() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             field_value: ?, type_ids: ?, expected_types: ?, equal_types: Bool, equal_name: Bool,
             expected_name: ?, result: Bool;
        @proj properties_place = vertex.properties: ?,
              name_place = properties_place.name: ?,
              metadata_place = vertex.metadata: ?,
              type_ids_place = metadata_place.entity_type_ids: ?;

        bb0() {
            field_value = load name_place;
            expected_name = input.load! "expected_name";
            equal_name = bin.== field_value expected_name;
            type_ids = load type_ids_place;
            expected_types = input.load! "expected_types";
            equal_types = bin.== type_ids expected_types;
            result = bin.& equal_name equal_types;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(
        actor,
        vec![permit(|| {
            Some(ResourceConstraint::Entity(EntityResourceConstraint::Any {
                filter: EntityResourceFilter::IsOfType {
                    entity_type: make_url(
                        "https://hash.ai/@h/types/entity-type/user/",
                        OntologyTypeMajorVersion::MIN,
                    ),
                },
            }))
        })],
    );
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert_eq!(
        report.matches(r#"FROM "entity_edition_cache""#).count(),
        0,
        "entity_edition_cache must not nest inside a LATERAL subquery:\n{report}",
    );
    assert_eq!(
        report.matches(r#"JOIN "entity_edition_cache""#).count(),
        1,
        "query should join and share entity_edition_cache once:\n{report}",
    );
    assert!(
        report.contains("@> ARRAY["),
        "IsOfType policy should emit `@> ARRAY[...]::text[]`:\n{report}",
    );
    assert!(
        report.contains(r#""ee"."properties""#) && report.contains("IS NOT FALSE"),
        "entity_editions LATERAL should mask `properties`:\n{report}",
    );
    assert!(
        !report.contains(r#""property_metadata""#),
        "unrequested `property_metadata` should omit projection and `[\"value\"]` \
         parameter:\n{report}",
    );
}

#[test]
fn patch_property_metadata_only() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    // `EntityPath::PropertyMetadata` maps to `vertex.metadata.properties`.
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             metadata_value: ?, expected: ?, result: Bool;
        @proj metadata = vertex.metadata: ?,
              property_metadata = metadata.properties: ?;

        bb0() {
            metadata_value = load property_metadata;
            expected = input.load! "expected";
            result = bin.== metadata_value expected;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);
    let mut properties = PropertyProtectionFilterConfig::new();
    properties.protect_property(
        BaseUrl::new("https://hash.ai/@h/types/property-type/email/".to_owned())
            .expect("valid base URL"),
        PropertyFilter::Equal(
            PropertyFilterExpression::Path {
                path: PropertyFilterEntityQueryPath::Uuid,
            },
            PropertyFilterExpression::ActorId,
        ),
    );

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert!(
        report.contains(r#"AS "property_metadata""#)
            && (report.contains("jsonb_set(") || report.contains("JSONB_SET(")),
        "masking should wrap property_metadata in jsonb_set:\n{report}",
    );
    assert!(
        !report.contains(r#"AS "properties""#),
        "projection should omit unrequested `properties` column:\n{report}",
    );
}

#[test]
fn patch_masked_columns_only() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             properties_value: ?, metadata_value: ?, equal: Bool;
        @proj properties_place = vertex.properties: ?,
              metadata_place = vertex.metadata: ?,
              property_metadata = metadata_place.properties: ?;

        bb0() {
            properties_value = load properties_place;
            metadata_value = load property_metadata;
            equal = bin.== properties_value metadata_value;
            return equal;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(actor, vec![permit(|| None)]);
    let mut properties = PropertyProtectionFilterConfig::new();
    properties.protect_property(
        BaseUrl::new("https://hash.ai/@h/types/property-type/email/".to_owned())
            .expect("valid base URL"),
        PropertyFilter::Equal(
            PropertyFilterExpression::Path {
                path: PropertyFilterEntityQueryPath::Uuid,
            },
            PropertyFilterExpression::ActorId,
        ),
    );

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert!(
        report.contains(r#"AS "properties""#) && report.contains(r#"AS "property_metadata""#),
        "should project and mask both `properties` and `property_metadata`:\n{report}",
    );
    assert!(
        !report.contains(r#"AS "archived""#)
            && !report.contains(r#"AS "confidence""#)
            && !report.contains(r#"AS "provenance""#),
        "should omit unrequested non-sensitive `entity_editions` columns:\n{report}",
    );
}

#[test]
fn patch_full_entity_hydration() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    // calling a function forces an interpreter Data island whose `provides` set includes every
    // entity field (`properties`, `property_metadata`, `entity_type_ids`, and provenance).
    let callee_id = DefId::new(99);
    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             entity_uuid: ?, function: [fn() -> ?], result: ?;
        @proj uuid_place = vertex.entity_uuid: ?;

        bb0() {
            entity_uuid = load uuid_place;
            function = load callee_id;
            result = apply function;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(
        actor,
        vec![permit(|| {
            Some(ResourceConstraint::Entity(EntityResourceConstraint::Any {
                filter: EntityResourceFilter::IsOfBaseType {
                    entity_type: BaseUrl::new(
                        "https://hash.ai/@h/types/entity-type/user/".to_owned(),
                    )
                    .expect("valid base URL"),
                },
            }))
        })],
    );
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert_eq!(
        report.matches(r#"JOIN "entity_edition_cache""#).count(),
        1,
        "query should join entity_edition_cache once across entity_type_ids, policy, and \
         protection:\n{report}",
    );
    assert!(
        report.contains("@> ARRAY["),
        "IsOfBaseType policy should emit `@> ARRAY[...]::text[]`:\n{report}",
    );
    assert!(
        report.contains(r#"AS "properties""#) && report.contains(r#"AS "property_metadata""#),
        "full-entity hydration should project both sensitive columns:\n{report}",
    );
    assert!(
        report.contains("jsonb_set(") || report.contains("JSONB_SET("),
        "masking should wrap property_metadata in jsonb_set:\n{report}",
    );
    assert!(
        report.contains("IS NOT FALSE"),
        "masking should cover both sensitive columns:\n{report}",
    );
}

#[test]
fn patch_shared_cache_fail_closed() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             field_value: ?, expected_name: ?, equal_name: Bool,
             type_ids: ?, expected_types: ?, equal_types: Bool,
             result: Bool;
        @proj properties_place = vertex.properties: ?,
              name_place = properties_place.name: ?,
              metadata_place = vertex.metadata: ?,
              type_ids_place = metadata_place.entity_type_ids: ?;

        bb0() {
            field_value = load name_place;
            expected_name = input.load! "expected_name";
            equal_name = bin.== field_value expected_name;
            type_ids = load type_ids_place;
            expected_types = input.load! "expected_types";
            equal_types = bin.== type_ids expected_types;
            result = bin.& equal_name equal_types;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(
        actor,
        vec![
            permit(|| {
                Some(ResourceConstraint::Entity(EntityResourceConstraint::Any {
                    filter: EntityResourceFilter::IsOfBaseType {
                        entity_type: BaseUrl::new(
                            "https://hash.ai/@h/types/entity-type/user/".to_owned(),
                        )
                        .expect("valid base URL"),
                    },
                }))
            }),
            forbid(|| {
                Some(ResourceConstraint::Entity(EntityResourceConstraint::Any {
                    filter: EntityResourceFilter::IsOfType {
                        entity_type: make_url(
                            "https://hash.ai/@h/types/entity-type/restricted/",
                            OntologyTypeMajorVersion::MIN,
                        ),
                    },
                }))
            }),
        ],
    );
    let mut properties = PropertyProtectionFilterConfig::new();
    properties.protect_property(
        BaseUrl::new("https://hash.ai/@h/types/property-type/email/".to_owned())
            .expect("valid base URL"),
        PropertyFilter::In(
            PropertyFilterExpression::Parameter {
                parameter: Parameter::Text(alloc::borrow::Cow::Borrowed(
                    "https://hash.ai/@h/types/entity-type/user/",
                )),
            },
            PropertyFilterExpressionList::Path {
                path: PropertyFilterEntityQueryPath::TypeBaseUrls,
            },
        ),
    );

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert_eq!(
        report
            .matches(r#"LEFT OUTER JOIN "entity_edition_cache""#)
            .count(),
        1,
        "shared entity_edition_cache join must remain a single top-level LEFT OUTER \
         JOIN:\n{report}",
    );
    assert_eq!(
        report
            .matches(r#"INNER JOIN "entity_edition_cache""#)
            .count(),
        0,
        "auxiliary projections must not add a second INNER JOIN:\n{report}",
    );

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("patch_shared_cache_fail_closed", report);
}

#[test]
fn patch_inlined_filter() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let canonical_web_id = Operand::Constant(Constant::Primitive(value::Primitive::String(
        value::String::new(heap.alloc_symbol("550e8400-e29b-41d4-a716-446655440000")),
    )));

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: (|r#type| entity_types::types::entity(r#type, r#type.unknown(), None)),
             web_id: String, target_web: String, web_match: Bool,
             archived: Bool, read_only: Bool, disjunction: Bool, not_archived: Bool,
             flags_match: Bool, email: String, expected_email: String, email_match: Bool,
             first_conjunction: Bool, result: Bool;
        @proj metadata = vertex.metadata: ?,
              record_id = metadata.record_id: ?,
              entity_id = record_id.entity_id: ?,
              web_place = entity_id.web_id: String,
              archived_place = metadata.archived: Bool,
              read_only_place = metadata.read_only: Bool,
              properties_place = vertex.properties: ?,
              email_place = properties_place.email: String;

        bb0() {
            web_id = load web_place;
            target_web = load canonical_web_id;
            web_match = bin.== web_id target_web;
            archived = load archived_place;
            read_only = load read_only_place;
            disjunction = bin.| archived read_only;
            not_archived = un.~ archived;
            flags_match = bin.& disjunction not_archived;
            email = load email_place;
            expected_email = input.load! "expected_email";
            email_match = bin.== email expected_email;
            first_conjunction = bin.& web_match flags_match;
            result = bin.& first_conjunction email_match;
            return result;
        }
    });

    let compilation = CompilationFixture::new(&heap, env, body);
    let actor = Some(ActorId::User(UserId::new(ACTOR_UUID)));
    let policy = policy_components(
        actor,
        vec![permit(|| {
            Some(ResourceConstraint::Entity(EntityResourceConstraint::Any {
                filter: EntityResourceFilter::IsOfBaseType {
                    entity_type: BaseUrl::new(
                        "https://hash.ai/@h/types/entity-type/user/".to_owned(),
                    )
                    .expect("valid base URL"),
                },
            }))
        })],
    );
    let properties = PropertyProtectionFilterConfig::hash_default();

    let report = compile_and_patch(&compilation, &heap, &policy, &properties);

    assert!(
        !report.contains("::continuation"),
        "pure-filter query should inline into WHERE without continuations:\n{report}",
    );
    assert!(
        report.contains(r#""entity_temporal_metadata_0_0_0"."web_id" = (($3::text)::uuid)"#),
        "canonical web_id literal should produce bare SARGable uuid equality:\n{report}",
    );
    assert!(
        !report.contains(" OR ")
            && report.contains(r#"NOT ("entity_editions_0_0_1"."archived")"#)
            && report.contains(r#""entity_ids_0_0_2"."read_only""#),
        "3VL distributive factoring should eliminate OR in `(archived OR read_only) AND NOT \
         archived`:\n{report}",
    );
    assert!(
        report.contains(r#"AS "archived""#)
            && report.contains(r#"AS "properties""#)
            && !report.contains(r#"AS "property_metadata""#)
            && !report.contains(r#"AS "confidence""#)
            && !report.contains(r#"AS "provenance""#),
        "entity_editions LATERAL should project only `archived` and masked `properties`:\n{report}",
    );
    assert_eq!(
        report.matches(r#"JOIN "entity_edition_cache""#).count(),
        1,
        "query should join entity_edition_cache once across policy and protection:\n{report}",
    );
    assert!(
        report.contains("@> ARRAY[") && report.contains("IS NOT FALSE"),
        "policy and property protection should apply cleanly alongside inlined filter:\n{report}",
    );
}
