use alloc::borrow::Cow;
use core::iter;
use std::collections::HashSet;

use hash_graph_authorization::policies::{
    Effect,
    action::ActionName,
    resource::{EntityTypeResourceConstraint, EntityTypeResourceFilter, ResourceConstraint},
    store::{PolicyCreationParams, PrincipalStore as _},
};
use hash_graph_postgres_store::store::AsClient as _;
use hash_graph_store::{
    entity::{
        CreateEntityParams, CreateEntityPolicyParams, DeleteEntitiesParams, DeletionScope,
        EntityStore as _, HasPermissionForEntitiesParams, LinkDeletionBehavior, PatchEntityParams,
    },
    entity_type::{ArchiveEntityTypeParams, EntityTypeStore as _},
    error::EntityCreationError,
    filter::Filter,
    subgraph::temporal_axes::QueryTemporalAxesUnresolved,
};
use hash_graph_test_data::data_type;
use hash_status::StatusCode;
use serde_json::json;
use type_system::{
    knowledge::{
        entity::EntityId,
        property::{
            Property, PropertyObject, PropertyObjectWithMetadata, PropertyPatchOperation,
            PropertyPath, PropertyWithMetadata,
        },
    },
    principal::{actor::ActorId, actor_group::WebId},
};
use uuid::Uuid;

use crate::{DatabaseApi, DatabaseTestWrapper, create_second_user, person_type_id, provenance};

const CONFIG: &str = r#"{
    "$schema":"https://blockprotocol.org/types/modules/graph/0.3/schema/property-type",
    "kind":"propertyType","title":"View configuration","description":"A shared layout.",
    "$id":"https://hash.ai/@h/types/property-type/view-configuration/v/1",
    "oneOf":[{"$ref":"https://blockprotocol.org/@blockprotocol/types/data-type/object/v/1"}]
}"#;
const VIEW: &str = r#"{
    "$schema":"https://blockprotocol.org/types/modules/graph/0.3/schema/entity-type",
    "kind":"entityType","type":"object","title":"Custom view","description":"A shared view.",
    "$id":"https://hash.ai/@h/types/entity-type/custom-view/v/1",
    "properties":{"https://hash.ai/@h/types/property-type/view-configuration/":{
        "$ref":"https://hash.ai/@h/types/property-type/view-configuration/v/1"
    }}
}"#;
const TARGET: &str = r#"{
    "$schema":"https://blockprotocol.org/types/modules/graph/0.3/schema/entity-type",
    "kind":"entityType","type":"object","title":"Person","description":"A person.",
    "$id":"https://blockprotocol.org/@alice/types/entity-type/person/v/1","properties":{}
}"#;

async fn seed_views(database: &mut DatabaseTestWrapper) -> DatabaseApi<'_> {
    database
        .seed(
            [data_type::VALUE_V1, data_type::OBJECT_V1],
            [CONFIG],
            [TARGET, VIEW],
        )
        .await
        .expect("seed views")
}

async fn system_machine(api: &mut DatabaseApi<'_>) -> ActorId {
    api.store
        .get_or_create_system_machine("h")
        .await
        .expect("system machine")
        .into()
}

const VIEW_ID: &str = "756f1e5d-85fd-42ef-a674-1e781e3075b0";
const CONFIG_URL: &str = "https://hash.ai/@h/types/property-type/view-configuration/";

fn configuration(kind: &str, id: &str, name: &str, published: bool) -> serde_json::Value {
    json!({
        CONFIG_URL: {
            "https://hash.ai/@h/types/property-type/scope-key/": format!("{kind}:{}",person_type_id().base_url),
            "view": { "id": id, "name": name, "layout": { "fields": [] } },
            "published": published,
        }
    })
}

fn create(user: ActorId, kind: &str) -> CreateEntityParams {
    new_view(user, configuration(kind, VIEW_ID, "Default", false))
}

fn new_view(user: ActorId, config: serde_json::Value) -> CreateEntityParams {
    CreateEntityParams {
        web_id: WebId::new(user),
        entity_uuid: None,
        decision_time: None,
        entity_type_ids: HashSet::from(["https://hash.ai/@h/types/entity-type/custom-view/v/1"
            .parse()
            .expect("view type")]),
        properties: PropertyObjectWithMetadata::from_parts(
            serde_json::from_value(config).expect("valid view"),
            None,
        )
        .expect("view properties"),
        confidence: None,
        link_data: None,
        draft: false,
        policies: Vec::new(),
        provenance: provenance(),
        read_only: false,
    }
}

fn archive(entity_id: EntityId) -> PatchEntityParams {
    PatchEntityParams {
        expected_edition_id: None,
        entity_id,
        decision_time: None,
        entity_type_ids: HashSet::new(),
        properties: Vec::new(),
        draft: None,
        archived: Some(true),
        confidence: None,
        provenance: provenance(),
    }
}

fn edit(entity_id: EntityId, kind: &str, name: &str) -> PatchEntityParams {
    change_view(entity_id, configuration(kind, VIEW_ID, name, false))
}

fn change_view(entity_id: EntityId, config: serde_json::Value) -> PatchEntityParams {
    let object: PropertyObject = serde_json::from_value(config).expect("valid view");
    PatchEntityParams {
        properties: vec![PropertyPatchOperation::Replace {
            path: PropertyPath::default(),
            property: PropertyWithMetadata::from_parts(Property::Object(object), None)
                .expect("edited configuration"),
        }],
        archived: None,
        ..archive(entity_id)
    }
}

#[tokio::test]
async fn custom_view_scope_and_id_are_unique_and_immutable() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let view = api
        .store
        .acting_as(user)
        .create_entity(create(user, "entity"))
        .await
        .expect("type editor can create views");
    let entity_id = view.metadata.record_id.entity_id;
    let invalid = api
        .store
        .acting_as(user)
        .create_entity(create(user, "unknown"))
        .await
        .expect_err("unknown scope kind");
    assert_eq!(
        invalid.downcast_ref::<StatusCode>(),
        Some(&StatusCode::InvalidArgument)
    );
    assert!(matches!(
        invalid.current_context(),
        EntityCreationError::InvalidEntities
    ));
    let duplicate = api
        .store
        .acting_as(user)
        .create_entity(create(user, "entity"))
        .await
        .expect_err("one view with this ID per scope");
    assert_eq!(
        duplicate.downcast_ref::<StatusCode>(),
        Some(&StatusCode::AlreadyExists)
    );
    assert!(matches!(
        duplicate.current_context(),
        EntityCreationError::InvalidEntities
    ));
    let changed_id = configuration("entity", &Uuid::now_v7().to_string(), "Profile", false);
    let invalid_id = api
        .store
        .acting_as(user)
        .patch_entity(change_view(entity_id, changed_id))
        .await
        .expect_err("ID is immutable");
    assert_eq!(
        invalid_id.downcast_ref::<StatusCode>(),
        Some(&StatusCode::InvalidArgument)
    );
    let retarget = edit(entity_id, "type", "Profile");
    let changed = api
        .store
        .acting_as(user)
        .patch_entity(retarget)
        .await
        .expect_err("scope is immutable");
    assert_eq!(
        changed.downcast_ref::<StatusCode>(),
        Some(&StatusCode::InvalidArgument)
    );
}

#[tokio::test]
async fn custom_view_rejects_two_edits_from_the_same_edition() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let view = api
        .store
        .acting_as(user)
        .create_entity(create(user, "entity"))
        .await
        .expect("type editor can create views");
    let entity_id = view.metadata.record_id.entity_id;
    let mut first = edit(entity_id, "entity", "Profile");
    first.expected_edition_id = Some(view.metadata.record_id.edition_id);
    let mut stale = change_view(
        entity_id,
        configuration("entity", VIEW_ID, "Overview", true),
    );
    stale.expected_edition_id = first.expected_edition_id;
    api.store
        .acting_as(user)
        .patch_entity(first)
        .await
        .expect("current edition");
    let conflict = api
        .store
        .acting_as(user)
        .patch_entity(stale)
        .await
        .expect_err("stale edition");
    assert_eq!(
        conflict.downcast_ref::<StatusCode>(),
        Some(&StatusCode::Aborted)
    );
    assert_eq!(public_grants(&api, entity_id).await, 0);
}

#[tokio::test]
async fn custom_view_writes_require_target_type_permission() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let view = api
        .store
        .acting_as(user)
        .create_entity(create(user, "entity"))
        .await
        .expect("type editor can create views");
    let entity_id = view.metadata.record_id.entity_id;
    api.store
        .acting_as(user)
        .patch_entity(edit(entity_id, "entity", "Profile"))
        .await
        .expect("add a view before revoking access");
    // The actor still owns and can update the view entity. Revoke only the
    // permission to change the type it presents.
    api.store
        .insert_policies_into_database([PolicyCreationParams {
            name: Some("deny-person-type-edit".to_owned()),
            effect: Effect::Forbid,
            principal: None,
            actions: vec![ActionName::UpdateEntityType],
            resource: Some(ResourceConstraint::EntityType(
                EntityTypeResourceConstraint::Web {
                    web_id: WebId::new(user),
                    filter: EntityTypeResourceFilter::IsBaseUrl {
                        base_url: person_type_id().base_url,
                    },
                },
            )),
        }])
        .await
        .expect("forbid editing target");
    let creation = api
        .store
        .acting_as(user)
        .create_entity(create(user, "type"))
        .await
        .expect_err("creation denied");
    assert_eq!(
        creation.downcast_ref::<StatusCode>(),
        Some(&StatusCode::PermissionDenied)
    );
    assert!(matches!(
        creation.current_context(),
        EntityCreationError::CreationForbidden { .. }
    ));
    let publication = api
        .store
        .acting_as(user)
        .patch_entity(change_view(
            entity_id,
            configuration("entity", VIEW_ID, "Public", true),
        ))
        .await
        .expect_err("publication denied");
    assert_eq!(
        publication.downcast_ref::<StatusCode>(),
        Some(&StatusCode::PermissionDenied)
    );
    let update = api
        .store
        .acting_as(user)
        .patch_entity(archive(entity_id))
        .await
        .expect_err("archive denied");
    assert_eq!(
        update.downcast_ref::<StatusCode>(),
        Some(&StatusCode::PermissionDenied)
    );
    let deletion = api
        .store
        .acting_as(user)
        .delete_entities(DeleteEntitiesParams {
            filter: Filter::for_entity_by_entity_id(entity_id),
            include_drafts: false,
            scope: DeletionScope::Erase,
            temporal_axes: QueryTemporalAxesUnresolved::live_only(),
            decision_time: None,
        })
        .await
        .expect_err("deletion denied");
    assert_eq!(
        deletion.downcast_ref::<StatusCode>(),
        Some(&StatusCode::PermissionDenied)
    );

    let machine = system_machine(&mut api).await;
    let reset = api
        .store
        .acting_as(machine)
        .delete_entities(DeleteEntitiesParams {
            filter: Filter::for_entity_by_entity_id(entity_id),
            include_drafts: true,
            scope: DeletionScope::Erase,
            temporal_axes: QueryTemporalAxesUnresolved::all(),
            decision_time: None,
        })
        .await
        .expect("system reset without type edit permission");
    assert_eq!(reset.full_entities, 1);
}

#[tokio::test]
async fn system_can_purge_personal_web_views() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let machine = system_machine(&mut api).await;
    let personal = api
        .store
        .acting_as(user)
        .create_entity(new_view(
            user,
            configuration("entity", VIEW_ID, "Public", true),
        ))
        .await
        .expect("personal view");
    assert_eq!(
        public_grants(&api, personal.metadata.record_id.entity_id).await,
        1
    );
    let purge = api
        .store
        .acting_as(machine)
        .delete_entities(DeleteEntitiesParams {
            filter: Filter::for_entity_by_entity_id(personal.metadata.record_id.entity_id),
            include_drafts: true,
            temporal_axes: QueryTemporalAxesUnresolved::all(),
            scope: DeletionScope::Purge {
                link_behavior: LinkDeletionBehavior::Archive,
            },
            decision_time: None,
        })
        .await
        .expect("account deletion");
    assert_eq!(purge.full_entities, 1);
    assert_eq!(
        public_grants(&api, personal.metadata.record_id.entity_id).await,
        0
    );
}

#[tokio::test]
async fn owner_can_remove_an_orphaned_view_but_cannot_edit_it() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let orphan = api
        .store
        .acting_as(user)
        .create_entity(create(user, "type"))
        .await
        .expect("type view");
    let id = orphan.metadata.record_id.entity_id;
    // The fixture and archive share the same transaction timestamp. Move the
    // creation into the past so archiving leaves a nonempty interval.
    let target = person_type_id();
    api.store
        .as_client()
        .execute(
            "UPDATE ontology_temporal_metadata
         SET transaction_time = tstzrange(lower(transaction_time) - interval '1 hour', NULL)
         WHERE ontology_id = (
             SELECT ontology_id FROM ontology_ids WHERE base_url = $1 AND version = $2
         )",
            &[&target.base_url, &target.version],
        )
        .await
        .expect("backdate target");

    api.store
        .acting_as(user)
        .archive_entity_type(ArchiveEntityTypeParams {
            entity_type_id: Cow::Owned(target),
        })
        .await
        .expect("archive target");
    let denied = api
        .store
        .acting_as(user)
        .patch_entity(edit(id, "type", "new"))
        .await
        .expect_err("no writes after archival");
    assert_eq!(
        denied.downcast_ref::<StatusCode>(),
        Some(&StatusCode::PermissionDenied)
    );
    let erased = api
        .store
        .acting_as(user)
        .delete_entities(DeleteEntitiesParams {
            filter: Filter::for_entity_by_entity_id(id),
            include_drafts: true,
            temporal_axes: QueryTemporalAxesUnresolved::all(),
            scope: DeletionScope::Erase,
            decision_time: None,
        })
        .await
        .expect("owner can remove orphaned views");
    assert_eq!(erased.full_entities, 1);
}

async fn public_grants(api: &DatabaseApi<'_>, id: EntityId) -> i64 {
    api.store
        .as_client()
        .query_one(
            "SELECT COUNT(*) FROM policy_edition
         WHERE name = $1 AND principal_id IS NULL AND actor_type IS NULL AND \
             upper_inf(transaction_time)",
            &[&format!("public-view-entity-{}", id.entity_uuid)],
        )
        .await
        .expect("read public viewer policies")
        .get(0)
}

async fn can_read(api: &mut DatabaseApi<'_>, actor: ActorId, id: EntityId) -> bool {
    api.store
        .acting_as(actor)
        .has_permission_for_entities(HasPermissionForEntitiesParams {
            action: ActionName::ViewEntity,
            entity_ids: Cow::Borrowed(core::slice::from_ref(&id)),
            temporal_axes: QueryTemporalAxesUnresolved::live_only(),
            include_drafts: false,
        })
        .await
        .expect("read view permissions")
        .contains_key(&id)
}

#[tokio::test]
async fn publication_is_scoped_to_one_view_and_revoked_on_archive() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let other = ActorId::from(create_second_user(&mut api).await);
    let view = api
        .store
        .acting_as(user)
        .create_entity(create(user, "entity"))
        .await
        .expect("private view");
    let id = view.metadata.record_id.entity_id;
    let sibling_id = Uuid::now_v7().to_string();
    let sibling = api
        .store
        .acting_as(user)
        .create_entity(new_view(
            user,
            configuration("entity", &sibling_id, "Second", false),
        ))
        .await
        .expect("sibling in the same scope")
        .metadata
        .record_id
        .entity_id;
    assert!(!can_read(&mut api, other, id).await);
    for name in ["Published", "Renamed"] {
        api.store
            .acting_as(user)
            .patch_entity(change_view(
                id,
                configuration("entity", VIEW_ID, name, true),
            ))
            .await
            .expect("publish");
        assert_eq!(public_grants(&api, id).await, 1);
        assert!(can_read(&mut api, other, id).await);
        assert!(!can_read(&mut api, other, sibling).await);
    }
    let switched = api
        .store
        .acting_as(user)
        .patch_entity(change_view(
            id,
            configuration("entity", &sibling_id, "Second", true),
        ))
        .await
        .expect_err("cannot replace a public view with a different one");
    assert_eq!(
        switched.downcast_ref::<StatusCode>(),
        Some(&StatusCode::InvalidArgument)
    );
    assert!(!can_read(&mut api, other, sibling).await);
    api.store
        .acting_as(user)
        .patch_entity(edit(id, "entity", "Private"))
        .await
        .expect("unpublish");
    assert_eq!(public_grants(&api, id).await, 0);
    assert!(!can_read(&mut api, other, id).await);
    api.store
        .acting_as(user)
        .patch_entity(change_view(
            id,
            configuration("entity", VIEW_ID, "Again", true),
        ))
        .await
        .expect("republish");
    api.store
        .acting_as(user)
        .patch_entity(archive(id))
        .await
        .expect("archive");
    assert_eq!(public_grants(&api, id).await, 0);
    assert!(!can_read(&mut api, other, id).await);
}

#[tokio::test]
async fn invalid_configuration_and_generic_public_grants_are_rejected() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let mut extra = configuration("entity", VIEW_ID, "Extra", true);
    extra[CONFIG_URL]["views"] = json!([]);
    let mut missing = configuration("entity", VIEW_ID, "Missing", false);
    missing[CONFIG_URL]["view"] = json!(null);
    let mut unspecified = configuration("entity", VIEW_ID, "Malformed", false);
    unspecified[CONFIG_URL]
        .as_object_mut()
        .expect("object")
        .remove("published");
    for bad in [
        unspecified,
        extra,
        missing,
        configuration("entity", "bad", "Invalid", false),
    ] {
        let error = api
            .store
            .acting_as(user)
            .create_entity(new_view(user, bad))
            .await
            .expect_err("invalid view");
        assert!(matches!(
            error.current_context(),
            EntityCreationError::InvalidEntities
        ));
    }
    let mut bypass = create(user, "entity");
    bypass.policies.push(CreateEntityPolicyParams {
        name: "public-view-injected".to_owned(),
        effect: Effect::Permit,
        actions: vec![ActionName::ViewEntity],
        principal: None,
    });
    let denied = api
        .store
        .acting_as(user)
        .create_entity(bypass)
        .await
        .expect_err("no generic policy injection");
    assert!(matches!(
        denied.current_context(),
        EntityCreationError::InvalidEntities
    ));
}

#[tokio::test]
async fn capacity_includes_the_whole_batch_and_restored_views() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed_views(&mut database).await;
    let user = api.account_id;
    let requested = iter::repeat_with(|| {
        new_view(
            user,
            configuration("type", &Uuid::now_v7().to_string(), "Member", false),
        )
    })
    .take(32)
    .collect();
    let full = api
        .store
        .acting_as(user)
        .create_entities(requested)
        .await
        .expect("32 views");
    let overflow = api
        .store
        .acting_as(user)
        .create_entity(create(user, "type"))
        .await
        .expect_err("scope full");
    assert!(matches!(
        overflow.current_context(),
        EntityCreationError::InvalidEntities
    ));
    let first = full[0].metadata.record_id.entity_id;
    api.store
        .acting_as(user)
        .patch_entity(archive(first))
        .await
        .expect("free one slot");
    api.store
        .acting_as(user)
        .create_entity(create(user, "type"))
        .await
        .expect("replace archived view");
    let mut restore = archive(first);
    restore.archived = Some(false);
    let full_again = api
        .store
        .acting_as(user)
        .patch_entity(restore)
        .await
        .expect_err("restore would exceed limit");
    assert_eq!(
        full_again.downcast_ref::<StatusCode>(),
        Some(&StatusCode::InvalidArgument)
    );
}
