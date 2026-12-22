use std::collections::HashSet;

use hash_graph_authorization::policies::{
    Effect,
    action::ActionName,
    resource::{EntityTypeId, EntityTypeResourceConstraint, ResourceConstraint},
    store::PolicyCreationParams,
};
use hash_graph_store::{
    entity::{
        CreateEntityParams, DeleteEntitiesParams, DeletionScope, EntityStore as _,
        PatchEntityParams,
    },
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

use crate::{DatabaseTestWrapper, person_type_id, provenance};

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
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::OBJECT_V1],
            [CONFIG],
            [TARGET, VIEW],
        )
        .await
        .expect("seed views");
    let user = api.account_id;
    let view = api
        .store
        .acting_as(user)
        .create_entity(create(user, "entity"))
        .await
        .expect("type editor can create views");
    let entity_id = view.metadata.record_id.entity_id;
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
    api.store
        .acting_as(user)
        .patch_entity(edit(entity_id, "entity", &["Profile"]))
        .await
        .expect("owner can update the view");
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
async fn custom_view_writes_require_target_type_permission() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::OBJECT_V1],
            [CONFIG],
            [TARGET, VIEW],
        )
        .await
        .expect("seed views");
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
                EntityTypeResourceConstraint::Exact {
                    id: EntityTypeId::new(person_type_id()),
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
}
