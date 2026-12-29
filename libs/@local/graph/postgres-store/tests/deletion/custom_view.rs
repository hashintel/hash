use alloc::borrow::Cow;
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
        CreateEntityParams, DeleteEntitiesParams, DeletionScope, EntityStore as _,
        LinkDeletionBehavior, PatchEntityParams,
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

use crate::{DatabaseApi, DatabaseTestWrapper, person_type_id, provenance};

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

fn configuration(kind: &str, views: &[&str]) -> PropertyObject {
    serde_json::from_value(json!({
        "https://hash.ai/@h/types/property-type/view-configuration/": {
            "https://hash.ai/@h/types/property-type/scope-key/": format!("{kind}:{}",person_type_id().base_url),
            "views": views
        }
    })).expect("valid configuration")
}

fn create(user: ActorId, kind: &str) -> CreateEntityParams {
    CreateEntityParams {
        web_id: WebId::new(user),
        entity_uuid: None,
        decision_time: None,
        entity_type_ids: HashSet::from(["https://hash.ai/@h/types/entity-type/custom-view/v/1"
            .parse()
            .expect("view type")]),
        properties: PropertyObjectWithMetadata::from_parts(configuration(kind, &[]), None)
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

fn edit(entity_id: EntityId, kind: &str, views: &[&str]) -> PatchEntityParams {
    PatchEntityParams {
        properties: vec![PropertyPatchOperation::Replace {
            path: PropertyPath::default(),
            property: PropertyWithMetadata::from_parts(
                Property::Object(configuration(kind, views)),
                None,
            )
            .expect("edited configuration"),
        }],
        archived: None,
        ..archive(entity_id)
    }
}

#[tokio::test]
async fn custom_view_scope_is_unique_and_immutable() {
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
        .expect_err("one collection per scope");
    assert_eq!(
        duplicate.downcast_ref::<StatusCode>(),
        Some(&StatusCode::AlreadyExists)
    );
    assert!(matches!(
        duplicate.current_context(),
        EntityCreationError::InvalidEntities
    ));
    let retarget = edit(entity_id, "type", &["Profile"]);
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
    let mut first = edit(entity_id, "entity", &["Profile"]);
    first.expected_edition_id = Some(view.metadata.record_id.edition_id);
    let mut stale = edit(entity_id, "entity", &["Overview"]);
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
        .patch_entity(edit(entity_id, "entity", &["Profile"]))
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
    let removal = api
        .store
        .acting_as(user)
        .patch_entity(edit(entity_id, "entity", &[]))
        .await
        .expect_err("clearing the views denied");
    assert_eq!(
        removal.downcast_ref::<StatusCode>(),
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
        .create_entity(create(user, "entity"))
        .await
        .expect("personal view");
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
        .patch_entity(edit(id, "type", &["new"]))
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
