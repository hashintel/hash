use std::collections::HashSet;

use hash_graph_authorization::policies::{Effect, action::ActionName};
use hash_graph_store::{
    entity::{
        CreateEntityParams, CreateEntityPolicyParams, EntityQuerySorting, PatchEntityParams,
        QueryEntitiesParams, SummarizeEntitiesParams,
    },
    filter::Filter,
    subgraph::temporal_axes::{
        PinnedTemporalAxisUnresolved, QueryTemporalAxesUnresolved, VariableTemporalAxisUnresolved,
    },
};
use hash_graph_temporal_versioning::{ClosedTemporalBound, LimitedTemporalBound, TemporalBound};
use hash_graph_test_data::{data_type, entity, entity_type, property_type};
use hash_status::StatusCode;
use serde_json::json;
use type_system::{
    knowledge::{
        entity::{EntityId, id::EntityUuid, provenance::ProvidedEntityEditionProvenance},
        property::{
            Property, PropertyObject, PropertyObjectWithMetadata, PropertyPatchOperation,
            PropertyPath, PropertyWithMetadata,
        },
    },
    ontology::id::{BaseUrl, OntologyTypeMajorVersion, OntologyTypeVersion, VersionedUrl},
    principal::{actor::ActorType, actor_group::WebId},
    provenance::{OriginProvenance, OriginType},
};
use uuid::Uuid;

use crate::{DatabaseApi, DatabaseTestWrapper};

#[tokio::test]
async fn insert_duplicate_id() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::NAME_V1],
            [entity_type::ORGANIZATION_V1],
        )
        .await
        .expect("the organization types should be seeded");
    let mut params = CreateEntityParams {
        web_id: WebId::new(api.account_id),
        entity_uuid: Some(EntityUuid::new(Uuid::now_v7())),
        decision_time: None,
        entity_type_ids: HashSet::from([
            "https://blockprotocol.org/@alice/types/entity-type/organization/v/1"
                .parse()
                .expect("the organization type URL should be valid"),
        ]),
        properties: serde_json::from_value(json!({
            "value": {
                "https://blockprotocol.org/@alice/types/property-type/name/": {
                    "value": "Original organization",
                    "metadata": { "dataTypeId": null }
                }
            }
        }))
        .expect("the organization properties should be valid"),
        confidence: None,
        link_data: None,
        draft: false,
        policies: Vec::new(),
        provenance: ProvidedEntityEditionProvenance {
            actor_type: ActorType::User,
            origin: OriginProvenance::from_empty_type(OriginType::Api),
            sources: Vec::new(),
        },
        read_only: false,
    };
    let original = api
        .create_entity(api.account_id, params.clone())
        .await
        .expect("the first entity should be created");
    params.properties = PropertyObjectWithMetadata::default();
    let error = api
        .create_entity(api.account_id, params)
        .await
        .expect_err("creating the same entity ID twice should fail");
    assert_eq!(
        error.request_ref::<StatusCode>().next(),
        Some(&StatusCode::AlreadyExists),
        "duplicate entity IDs should report AlreadyExists (HTTP 409)"
    );

    let entities = api
        .query_entities(
            Some(api.account_id),
            QueryEntitiesParams {
                filter: Filter::for_entity_by_entity_id(original.metadata.record_id.entity_id),
                temporal_axes: QueryTemporalAxesUnresolved::live_only(),
                sorting: EntityQuerySorting {
                    paths: Vec::new(),
                    cursor: None,
                },
                limit: 2,
                conversions: Vec::new(),
                include_entity_types: None,
                include_drafts: false,
                include_permissions: false,
            },
        )
        .await
        .expect("the original entity should remain readable")
        .entities;
    assert_eq!(
        entities,
        [original],
        "the failed duplicate create should leave the original entity unchanged"
    );
}

#[tokio::test]
async fn insert() {
    let person: PropertyObject =
        serde_json::from_str(entity::PERSON_ALICE_V1).expect("could not parse entity");

    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [
                data_type::VALUE_V1,
                data_type::TEXT_V1,
                data_type::NUMBER_V1,
            ],
            [
                property_type::NAME_V1,
                property_type::AGE_V1,
                property_type::FAVORITE_SONG_V1,
                property_type::FAVORITE_FILM_V1,
                property_type::HOBBY_V1,
                property_type::INTERESTS_V1,
            ],
            [
                entity_type::LINK_V1,
                entity_type::link::FRIEND_OF_V1,
                entity_type::link::ACQUAINTANCE_OF_V1,
                entity_type::PERSON_V1,
            ],
        )
        .await
        .expect("could not seed database");

    let entity = api
        .create_entity(
            api.account_id,
            CreateEntityParams {
                web_id: WebId::new(api.account_id),
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([VersionedUrl {
                    base_url: BaseUrl::new(
                        "https://blockprotocol.org/@alice/types/entity-type/person/".to_owned(),
                    )
                    .expect("couldn't construct Base URL"),
                    version: OntologyTypeVersion {
                        major: OntologyTypeMajorVersion::MIN,
                        pre_release: None,
                    },
                }]),
                properties: PropertyObjectWithMetadata::from_parts(person.clone(), None)
                    .expect("could not create property with metadata object"),
                confidence: None,
                link_data: None,
                draft: false,
                policies: Vec::new(),
                provenance: ProvidedEntityEditionProvenance {
                    actor_type: ActorType::User,
                    origin: OriginProvenance::from_empty_type(OriginType::Api),
                    sources: Vec::new(),
                },
                read_only: false,
            },
        )
        .await
        .expect("could not create entity");

    let entities = Box::pin(api.query_entities(
        Some(api.account_id),
        QueryEntitiesParams {
            filter: Filter::for_entity_by_entity_id(entity.metadata.record_id.entity_id),
            temporal_axes: QueryTemporalAxesUnresolved::all(),
            sorting: EntityQuerySorting {
                paths: Vec::new(),
                cursor: None,
            },
            limit: 1000,
            conversions: Vec::new(),
            include_entity_types: None,
            include_drafts: false,
            include_permissions: false,
        },
    ))
    .await
    .expect("could not get entity")
    .entities;

    assert_eq!(entities.len(), 1);
    assert_eq!(entities[0].properties, person);
}

#[tokio::test]
async fn query() {
    let organization: PropertyObject =
        serde_json::from_str(entity::ORGANIZATION_V1).expect("could not parse entity");

    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::NAME_V1],
            [entity_type::ORGANIZATION_V1],
        )
        .await
        .expect("could not seed database");

    let entity = api
        .create_entity(
            api.account_id,
            CreateEntityParams {
                web_id: WebId::new(api.account_id),
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([VersionedUrl {
                    base_url: BaseUrl::new(
                        "https://blockprotocol.org/@alice/types/entity-type/organization/"
                            .to_owned(),
                    )
                    .expect("couldn't construct Base URL"),
                    version: OntologyTypeVersion {
                        major: OntologyTypeMajorVersion::MIN,
                        pre_release: None,
                    },
                }]),
                properties: PropertyObjectWithMetadata::from_parts(organization.clone(), None)
                    .expect("could not create property with metadata object"),
                confidence: None,
                link_data: None,
                draft: false,
                policies: Vec::new(),
                provenance: ProvidedEntityEditionProvenance {
                    actor_type: ActorType::User,
                    origin: OriginProvenance::from_empty_type(OriginType::Api),
                    sources: Vec::new(),
                },
                read_only: false,
            },
        )
        .await
        .expect("could not create entity");

    let queried_organizations = Box::pin(api.query_entities(
        Some(api.account_id),
        QueryEntitiesParams {
            filter: Filter::for_entity_by_entity_id(entity.metadata.record_id.entity_id),
            temporal_axes: QueryTemporalAxesUnresolved::all(),
            sorting: EntityQuerySorting {
                paths: Vec::new(),
                cursor: None,
            },
            limit: 1000,
            conversions: Vec::new(),
            include_entity_types: None,
            include_drafts: false,
            include_permissions: false,
        },
    ))
    .await
    .expect("could not get entity")
    .entities;

    assert_eq!(queried_organizations.len(), 1);
    assert_eq!(queried_organizations[0].properties, organization);
}

#[tokio::test]
#[expect(clippy::too_many_lines)]
async fn public_actor_reads_only_publicly_permitted_entities() {
    let organization: PropertyObject =
        serde_json::from_str(entity::ORGANIZATION_V1).expect("could not parse entity");

    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::NAME_V1],
            [entity_type::ORGANIZATION_V1],
        )
        .await
        .expect("could not seed database");

    let account_id = api.account_id;
    let create_params = |policies| CreateEntityParams {
        web_id: WebId::new(account_id),
        entity_uuid: None,
        decision_time: None,
        entity_type_ids: HashSet::from([VersionedUrl {
            base_url: BaseUrl::new(
                "https://blockprotocol.org/@alice/types/entity-type/organization/".to_owned(),
            )
            .expect("couldn't construct Base URL"),
            version: OntologyTypeVersion {
                major: OntologyTypeMajorVersion::MIN,
                pre_release: None,
            },
        }]),
        properties: PropertyObjectWithMetadata::from_parts(organization.clone(), None)
            .expect("could not create property with metadata object"),
        confidence: None,
        link_data: None,
        draft: false,
        policies,
        provenance: ProvidedEntityEditionProvenance {
            actor_type: ActorType::User,
            origin: OriginProvenance::from_empty_type(OriginType::Api),
            sources: Vec::new(),
        },
        read_only: false,
    };

    let public = api
        .create_entity(
            api.account_id,
            create_params(vec![CreateEntityPolicyParams {
                name: "entity-test-public-view".to_owned(),
                effect: Effect::Permit,
                principal: None,
                actions: vec![ActionName::ViewEntity],
            }]),
        )
        .await
        .expect("could not create the publicly viewable entity")
        .metadata
        .record_id
        .entity_id;
    let private = api
        .create_entity(api.account_id, create_params(Vec::new()))
        .await
        .expect("could not create the private entity")
        .metadata
        .record_id
        .entity_id;

    let query_as_public = |entity_id| QueryEntitiesParams {
        filter: Filter::for_entity_by_entity_id(entity_id),
        temporal_axes: QueryTemporalAxesUnresolved::all(),
        sorting: EntityQuerySorting {
            paths: Vec::new(),
            cursor: None,
        },
        limit: 1000,
        conversions: Vec::new(),
        include_entity_types: None,
        include_drafts: false,
        include_permissions: false,
    };

    let visible = Box::pin(api.query_entities(None, query_as_public(public)))
        .await
        .expect("the public read should succeed")
        .entities;
    assert_eq!(
        visible.len(),
        1,
        "a policy without a principal constraint should permit the public actor"
    );

    let hidden = Box::pin(api.query_entities(None, query_as_public(private)))
        .await
        .expect("the public read should succeed")
        .entities;
    assert!(
        hidden.is_empty(),
        "the public actor should not see entities no policy permits it to view"
    );

    // The subgraph read runs traversal and the permission pass on top of the flat query, so it
    // exercises the public actor through those paths as well.
    let mut subgraph_params = query_as_public(public);
    subgraph_params.include_permissions = true;
    let subgraph = Box::pin(api.query_entity_subgraph(
        None,
        hash_graph_store::entity::QueryEntitySubgraphParams::Paths {
            traversal_paths: Vec::new(),
            request: subgraph_params,
        },
    ))
    .await
    .expect("the public subgraph read should succeed");
    assert_eq!(
        subgraph.subgraph.roots.len(),
        1,
        "the public actor should see the permitted entity in the subgraph"
    );
    let entity_permissions = subgraph
        .entity_permissions
        .expect("the response should carry the requested permissions");
    assert!(
        entity_permissions
            .values()
            .all(|permissions| permissions.update.is_empty()),
        "the public actor should hold no update permission, got {entity_permissions:?}"
    );
}

#[tokio::test]
#[expect(clippy::too_many_lines)]
async fn update() {
    let page_v1: PropertyObject =
        serde_json::from_str(entity::PAGE_V1).expect("could not parse entity");
    let page_v2: PropertyObject =
        serde_json::from_str(entity::PAGE_V2).expect("could not parse entity");

    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::TEXT_V1],
            [entity_type::PAGE_V1],
        )
        .await
        .expect("could not seed database:");

    let v1_entity = api
        .create_entity(
            api.account_id,
            CreateEntityParams {
                web_id: WebId::new(api.account_id),
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([VersionedUrl {
                    base_url: BaseUrl::new(
                        "https://blockprotocol.org/@alice/types/entity-type/page/".to_owned(),
                    )
                    .expect("couldn't construct Base URL"),
                    version: OntologyTypeVersion {
                        major: OntologyTypeMajorVersion::MIN,
                        pre_release: None,
                    },
                }]),
                properties: PropertyObjectWithMetadata::from_parts(page_v1.clone(), None)
                    .expect("could not create property with metadata object"),
                confidence: None,
                link_data: None,
                draft: false,
                policies: Vec::new(),
                provenance: ProvidedEntityEditionProvenance {
                    actor_type: ActorType::User,
                    origin: OriginProvenance::from_empty_type(OriginType::Api),
                    sources: Vec::new(),
                },
                read_only: false,
            },
        )
        .await
        .expect("could not create entity");

    let v2_entity = api
        .patch_entity(
            api.account_id,
            PatchEntityParams {
                expected_edition_id: None,
                entity_id: v1_entity.metadata.record_id.entity_id,
                properties: vec![PropertyPatchOperation::Replace {
                    path: PropertyPath::default(),
                    property: PropertyWithMetadata::from_parts(
                        Property::Object(page_v2.clone()),
                        None,
                    )
                    .expect("could not create property with metadata"),
                }],
                entity_type_ids: HashSet::new(),
                archived: None,
                draft: None,
                decision_time: None,
                confidence: None,
                provenance: ProvidedEntityEditionProvenance {
                    actor_type: ActorType::User,
                    origin: OriginProvenance::from_empty_type(OriginType::Api),
                    sources: Vec::new(),
                },
            },
        )
        .await
        .expect("could not update entity");

    let num_entities = api
        .summarize_entities(
            api.account_id,
            SummarizeEntitiesParams {
                filter: Filter::for_entity_by_entity_id(v2_entity.metadata.record_id.entity_id),
                temporal_axes: QueryTemporalAxesUnresolved::all(),
                include_drafts: false,
                include_count: true,
                include_web_ids: false,
                include_created_by_ids: false,
                include_edition_created_by_ids: false,
                include_type_ids: false,
                include_type_titles: false,
            },
        )
        .await
        .expect("could not count entities")
        .count
        .expect("summarize_entities should include `count` when `include_count` is true");
    assert_eq!(num_entities, 2);

    let entities = Box::pin(api.query_entities(
        Some(api.account_id),
        QueryEntitiesParams {
            filter: Filter::for_entity_by_entity_id(v2_entity.metadata.record_id.entity_id),
            temporal_axes: QueryTemporalAxesUnresolved::live_only(),
            sorting: EntityQuerySorting {
                paths: Vec::new(),
                cursor: None,
            },
            limit: 1000,
            conversions: Vec::new(),
            include_entity_types: None,
            include_drafts: false,
            include_permissions: false,
        },
    ))
    .await
    .expect("could not get entity")
    .entities;
    assert_eq!(entities.len(), 1, "unexpected number of entities found");
    let entity_v2 = entities.into_iter().next().unwrap();

    assert_eq!(entity_v2.properties.properties(), page_v2.properties());

    let ClosedTemporalBound::Inclusive(entity_v1_timestamp) =
        *v1_entity.metadata.temporal_versioning.decision_time.start();

    let mut response_v1 = Box::pin(api.query_entities(
        Some(api.account_id),
        QueryEntitiesParams {
            filter: Filter::for_entity_by_entity_id(v1_entity.metadata.record_id.entity_id),
            temporal_axes: QueryTemporalAxesUnresolved::DecisionTime {
                pinned: PinnedTemporalAxisUnresolved::new(None),
                variable: VariableTemporalAxisUnresolved::new(
                    Some(TemporalBound::Inclusive(entity_v1_timestamp)),
                    Some(LimitedTemporalBound::Inclusive(entity_v1_timestamp)),
                ),
            },
            sorting: EntityQuerySorting {
                paths: Vec::new(),
                cursor: None,
            },
            limit: 1000,
            conversions: Vec::new(),
            include_entity_types: None,
            include_drafts: false,
            include_permissions: false,
        },
    ))
    .await
    .expect("could not get entities");
    assert_eq!(response_v1.entities.len(), 1);
    let entity_v1 = response_v1.entities.pop().expect("no entity found");
    assert_eq!(entity_v1.properties.properties(), page_v1.properties());

    let ClosedTemporalBound::Inclusive(entity_v2_timestamp) =
        *v2_entity.metadata.temporal_versioning.decision_time.start();
    let mut response_v2 = Box::pin(api.query_entities(
        Some(api.account_id),
        QueryEntitiesParams {
            filter: Filter::for_entity_by_entity_id(v2_entity.metadata.record_id.entity_id),
            temporal_axes: QueryTemporalAxesUnresolved::DecisionTime {
                pinned: PinnedTemporalAxisUnresolved::new(None),
                variable: VariableTemporalAxisUnresolved::new(
                    Some(TemporalBound::Inclusive(entity_v2_timestamp)),
                    Some(LimitedTemporalBound::Inclusive(entity_v2_timestamp)),
                ),
            },
            sorting: EntityQuerySorting {
                paths: Vec::new(),
                cursor: None,
            },
            limit: 1000,
            conversions: Vec::new(),
            include_entity_types: None,
            include_drafts: false,
            include_permissions: false,
        },
    ))
    .await
    .expect("could not get entities");

    // Pinned to a single point in decision time, only one edition matches, so the count is
    // per entity (contrast with the unbounded query below, which counts every edition).
    let point_in_time_count = api
        .summarize_entities(
            api.account_id,
            SummarizeEntitiesParams {
                filter: Filter::for_entity_by_entity_id(v2_entity.metadata.record_id.entity_id),
                temporal_axes: QueryTemporalAxesUnresolved::DecisionTime {
                    pinned: PinnedTemporalAxisUnresolved::new(None),
                    variable: VariableTemporalAxisUnresolved::new(
                        Some(TemporalBound::Inclusive(entity_v2_timestamp)),
                        Some(LimitedTemporalBound::Inclusive(entity_v2_timestamp)),
                    ),
                },
                include_drafts: false,
                include_count: true,
                include_web_ids: false,
                include_created_by_ids: false,
                include_edition_created_by_ids: false,
                include_type_ids: false,
                include_type_titles: false,
            },
        )
        .await
        .expect("could not count entities")
        .count;
    assert_eq!(point_in_time_count, Some(1));

    let num_entities = api
        .summarize_entities(
            api.account_id,
            SummarizeEntitiesParams {
                filter: Filter::for_entity_by_entity_id(v2_entity.metadata.record_id.entity_id),
                temporal_axes: QueryTemporalAxesUnresolved::DecisionTime {
                    pinned: PinnedTemporalAxisUnresolved::new(None),
                    variable: VariableTemporalAxisUnresolved::new(
                        Some(TemporalBound::Unbounded),
                        None,
                    ),
                },
                include_drafts: false,
                include_count: true,
                include_web_ids: false,
                include_created_by_ids: false,
                include_edition_created_by_ids: false,
                include_type_ids: false,
                include_type_titles: false,
            },
        )
        .await
        .expect("could not count entities")
        .count
        .expect("summarize_entities should include `count` when `include_count` is true");
    assert_eq!(num_entities, 2);
    let entity_v2 = response_v2.entities.pop().expect("no entity found");
    assert_eq!(entity_v2.properties.properties(), page_v2.properties());
}

/// Creates an organization in the account's web, under no policy of its own.
async fn create_organization(api: &mut DatabaseApi<'_>) -> EntityId {
    let organization: PropertyObject =
        serde_json::from_str(entity::ORGANIZATION_V1).expect("could not parse entity");
    api.create_entity(
        api.account_id,
        CreateEntityParams {
            web_id: WebId::new(api.account_id),
            entity_uuid: None,
            decision_time: None,
            entity_type_ids: HashSet::from([VersionedUrl {
                base_url: BaseUrl::new(
                    "https://blockprotocol.org/@alice/types/entity-type/organization/".to_owned(),
                )
                .expect("couldn't construct Base URL"),
                version: OntologyTypeVersion {
                    major: OntologyTypeMajorVersion::MIN,
                    pre_release: None,
                },
            }]),
            properties: PropertyObjectWithMetadata::from_parts(organization, None)
                .expect("could not create property with metadata object"),
            confidence: None,
            link_data: None,
            draft: false,
            policies: Vec::new(),
            provenance: ProvidedEntityEditionProvenance {
                actor_type: ActorType::User,
                origin: OriginProvenance::from_empty_type(OriginType::Api),
                sources: Vec::new(),
            },
            read_only: false,
        },
    )
    .await
    .expect("could not create entity")
    .metadata
    .record_id
    .entity_id
}

/// An entity the actor may not view reads as absent, not as an error.
#[tokio::test]
async fn get_entity_by_id_unpermitted() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::NAME_V1],
            [entity_type::ORGANIZATION_V1],
        )
        .await
        .expect("could not seed database");
    let entity_id = create_organization(&mut api).await;

    let owned = api
        .get_entity_by_id(Some(api.account_id), entity_id, None, None)
        .await
        .expect("the owner's read should succeed");
    assert_eq!(
        owned.map(|entity| entity.metadata.record_id.entity_id),
        Some(entity_id),
        "the owner should see the entity in its web"
    );

    let hidden = api
        .get_entity_by_id(None, entity_id, None, None)
        .await
        .expect("the public read should succeed");
    assert!(
        hidden.is_none(),
        "the public actor should not see an entity no policy permits it to view"
    );
}

/// An entity that does not exist reads as absent, not as an error.
#[tokio::test]
async fn get_entity_by_id_missing() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::NAME_V1],
            [entity_type::ORGANIZATION_V1],
        )
        .await
        .expect("could not seed database");
    let entity_id = create_organization(&mut api).await;

    let missing = api
        .get_entity_by_id(
            Some(api.account_id),
            EntityId {
                entity_uuid: EntityUuid::new(Uuid::now_v7()),
                ..entity_id
            },
            None,
            None,
        )
        .await
        .expect("the read should succeed");
    assert!(
        missing.is_none(),
        "an entity UUID nothing was created under should read as absent"
    );
}
