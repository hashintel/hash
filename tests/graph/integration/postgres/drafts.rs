use std::collections::HashSet;

use hash_graph_store::entity::{CreateEntityParams, PatchEntityParams};
use hash_graph_temporal_versioning::ClosedTemporalBound;
use hash_graph_test_data::{data_type, entity, entity_type, property_type};
use pretty_assertions::assert_eq;
use time::Duration;
use type_system::{
    knowledge::{
        entity::{EntityId, provenance::ProvidedEntityEditionProvenance},
        property::{
            Property, PropertyObject, PropertyObjectWithMetadata, PropertyPatchOperation,
            PropertyPath, PropertyWithMetadata,
        },
    },
    ontology::id::{BaseUrl, OntologyTypeMajorVersion, OntologyTypeVersion, VersionedUrl},
    principal::{actor::ActorType, actor_group::WebId},
    provenance::{OriginProvenance, OriginType},
};

use crate::{DatabaseApi, DatabaseTestWrapper};

async fn seed(database: &mut DatabaseTestWrapper) -> DatabaseApi<'_> {
    database
        .seed(
            [
                data_type::VALUE_V1,
                data_type::TEXT_V1,
                data_type::NUMBER_V1,
            ],
            [
                property_type::NAME_V1,
                property_type::AGE_V1,
                property_type::TEXT_V1,
                property_type::FAVORITE_SONG_V1,
                property_type::FAVORITE_FILM_V1,
                property_type::HOBBY_V1,
                property_type::INTERESTS_V1,
            ],
            [
                entity_type::PERSON_V1,
                entity_type::PAGE_V1,
                entity_type::LINK_V1,
                entity_type::link::FRIEND_OF_V1,
                entity_type::link::ACQUAINTANCE_OF_V1,
            ],
        )
        .await
        .expect("could not seed database")
}

fn person_entity_type_id() -> VersionedUrl {
    VersionedUrl {
        base_url: BaseUrl::new(
            "https://blockprotocol.org/@alice/types/entity-type/person/".to_owned(),
        )
        .expect("couldn't construct Base URL"),
        version: OntologyTypeVersion {
            major: OntologyTypeMajorVersion::MIN,
            pre_release: None,
        },
    }
}

fn alice() -> PropertyObject {
    serde_json::from_str(entity::PERSON_ALICE_V1).expect("could not parse entity")
}

fn bob() -> PropertyObject {
    serde_json::from_str(entity::PERSON_BOB_V1).expect("could not parse entity")
}

fn charles() -> PropertyObject {
    serde_json::from_str(entity::PERSON_CHARLES_V1).expect("could not parse entity")
}

#[must_use]
async fn check_entity_exists(api: &mut DatabaseApi<'_>, id: EntityId) -> bool {
    api.get_entity_by_id(Some(api.account_id), id, None, None)
        .await
        .expect("should query the entity")
        .is_some()
}

#[tokio::test]
#[expect(clippy::too_many_lines)]
async fn initial_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = api
        .create_entity(
            api.account_id,
            CreateEntityParams {
                web_id: WebId::new(api.account_id),
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([person_entity_type_id()]),
                properties: PropertyObjectWithMetadata::from_parts(alice(), None)
                    .expect("could not create property with metadata object"),
                confidence: None,
                link_data: None,
                draft: true,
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
    assert!(entity.metadata.record_id.entity_id.draft_id.is_some());
    assert!(check_entity_exists(&mut api, entity.metadata.record_id.entity_id).await);
    assert!(entity.metadata.record_id.entity_id.draft_id.is_some());
    assert!(
        entity
            .metadata
            .provenance
            .first_non_draft_created_at_decision_time
            .is_none()
    );
    assert!(
        entity
            .metadata
            .provenance
            .first_non_draft_created_at_transaction_time
            .is_none()
    );

    let updated_entity = api
        .patch_entity(
            api.account_id,
            PatchEntityParams {
                expected_edition_id: None,
                entity_id: entity.metadata.record_id.entity_id,
                properties: vec![PropertyPatchOperation::Replace {
                    path: PropertyPath::default(),
                    property: PropertyWithMetadata::from_parts(Property::Object(bob()), None)
                        .expect("could not create property with metadata"),
                }],
                entity_type_ids: HashSet::new(),
                archived: None,
                draft: Some(true),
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

    assert_eq!(
        updated_entity.metadata.record_id.entity_id,
        entity.metadata.record_id.entity_id
    );
    assert!(check_entity_exists(&mut api, updated_entity.metadata.record_id.entity_id).await);
    assert!(
        updated_entity
            .metadata
            .record_id
            .entity_id
            .draft_id
            .is_some()
    );
    assert_eq!(
        updated_entity
            .metadata
            .provenance
            .edition
            .created_from_draft_id,
        None,
        "an edit that keeps the entity a draft should not record a published draft"
    );
    assert!(
        updated_entity
            .metadata
            .provenance
            .first_non_draft_created_at_decision_time
            .is_none()
    );
    assert!(
        updated_entity
            .metadata
            .provenance
            .first_non_draft_created_at_transaction_time
            .is_none()
    );

    let updated_live_entity = api
        .patch_entity(
            api.account_id,
            PatchEntityParams {
                expected_edition_id: None,
                entity_id: updated_entity.metadata.record_id.entity_id,
                properties: vec![PropertyPatchOperation::Replace {
                    path: PropertyPath::default(),
                    property: PropertyWithMetadata::from_parts(Property::Object(charles()), None)
                        .expect("could not create property with metadata"),
                }],
                entity_type_ids: HashSet::new(),
                archived: None,
                draft: Some(false),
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

    assert_eq!(
        updated_entity.metadata.record_id.entity_id.web_id,
        updated_live_entity.metadata.record_id.entity_id.web_id
    );
    assert_eq!(
        updated_entity.metadata.record_id.entity_id.entity_uuid,
        updated_live_entity.metadata.record_id.entity_id.entity_uuid
    );
    assert!(
        updated_live_entity
            .metadata
            .record_id
            .entity_id
            .draft_id
            .is_none()
    );

    assert!(!check_entity_exists(&mut api, updated_entity.metadata.record_id.entity_id).await);
    assert!(check_entity_exists(&mut api, updated_live_entity.metadata.record_id.entity_id).await);
    assert!(
        updated_live_entity
            .metadata
            .record_id
            .entity_id
            .draft_id
            .is_none()
    );
    assert_eq!(
        updated_live_entity
            .metadata
            .provenance
            .edition
            .created_from_draft_id,
        updated_entity.metadata.record_id.entity_id.draft_id,
        "publishing should record the draft the live edition was created from"
    );

    let ClosedTemporalBound::Inclusive(undraft_transaction_time) = updated_live_entity
        .metadata
        .temporal_versioning
        .transaction_time
        .start();
    let ClosedTemporalBound::Inclusive(undraft_decision_time) = updated_live_entity
        .metadata
        .temporal_versioning
        .decision_time
        .start();
    assert_eq!(
        updated_live_entity
            .metadata
            .provenance
            .first_non_draft_created_at_transaction_time,
        Some(*undraft_transaction_time)
    );
    assert_eq!(
        updated_live_entity
            .metadata
            .provenance
            .first_non_draft_created_at_decision_time,
        Some(*undraft_decision_time)
    );
}

#[tokio::test]
#[expect(clippy::too_many_lines)]
async fn no_initial_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = api
        .create_entity(
            api.account_id,
            CreateEntityParams {
                web_id: WebId::new(api.account_id),
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([person_entity_type_id()]),
                properties: PropertyObjectWithMetadata::from_parts(alice(), None)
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
    assert!(entity.metadata.record_id.entity_id.draft_id.is_none());
    assert!(check_entity_exists(&mut api, entity.metadata.record_id.entity_id).await);

    let ClosedTemporalBound::Inclusive(undraft_transaction_time) =
        entity.metadata.temporal_versioning.transaction_time.start();
    let ClosedTemporalBound::Inclusive(undraft_decision_time) =
        entity.metadata.temporal_versioning.decision_time.start();
    assert_eq!(
        entity
            .metadata
            .provenance
            .first_non_draft_created_at_transaction_time,
        Some(*undraft_transaction_time)
    );
    assert_eq!(
        entity
            .metadata
            .provenance
            .first_non_draft_created_at_decision_time,
        Some(*undraft_decision_time)
    );

    for _ in 0..5 {
        let updated_entity = api
            .patch_entity(
                api.account_id,
                PatchEntityParams {
                    expected_edition_id: None,
                    entity_id: entity.metadata.record_id.entity_id,
                    properties: vec![PropertyPatchOperation::Replace {
                        path: PropertyPath::default(),
                        property: PropertyWithMetadata::from_parts(Property::Object(bob()), None)
                            .expect("could not create property with metadata"),
                    }],
                    entity_type_ids: HashSet::new(),
                    archived: None,
                    draft: Some(true),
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

        assert_eq!(
            entity.metadata.record_id.entity_id.web_id,
            updated_entity.metadata.record_id.entity_id.web_id
        );
        assert_eq!(
            entity.metadata.record_id.entity_id.entity_uuid,
            updated_entity.metadata.record_id.entity_id.entity_uuid
        );
        assert!(
            updated_entity
                .metadata
                .record_id
                .entity_id
                .draft_id
                .is_some()
        );
        assert!(check_entity_exists(&mut api, entity.metadata.record_id.entity_id).await);
        assert!(check_entity_exists(&mut api, updated_entity.metadata.record_id.entity_id).await);
        assert!(
            (updated_entity
                .metadata
                .provenance
                .first_non_draft_created_at_transaction_time
                .expect("transaction time should be set")
                - *undraft_transaction_time)
                .abs()
                < Duration::milliseconds(1)
        );
        assert!(
            (updated_entity
                .metadata
                .provenance
                .first_non_draft_created_at_decision_time
                .expect("decision time should be set")
                - *undraft_decision_time)
                .abs()
                < Duration::milliseconds(1)
        );

        let updated_live_entity = api
            .patch_entity(
                api.account_id,
                PatchEntityParams {
                    expected_edition_id: None,
                    entity_id: updated_entity.metadata.record_id.entity_id,
                    properties: vec![PropertyPatchOperation::Replace {
                        path: PropertyPath::default(),
                        property: PropertyWithMetadata::from_parts(
                            Property::Object(charles()),
                            None,
                        )
                        .expect("could not create property with metadata"),
                    }],
                    entity_type_ids: HashSet::new(),
                    archived: None,
                    draft: Some(false),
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

        assert_eq!(
            entity.metadata.record_id.entity_id,
            updated_live_entity.metadata.record_id.entity_id
        );
        assert!(
            updated_live_entity
                .metadata
                .record_id
                .entity_id
                .draft_id
                .is_none()
        );
        assert!(!check_entity_exists(&mut api, updated_entity.metadata.record_id.entity_id).await);
        assert!(
            check_entity_exists(&mut api, updated_live_entity.metadata.record_id.entity_id).await
        );
        assert!(
            (updated_live_entity
                .metadata
                .provenance
                .first_non_draft_created_at_transaction_time
                .expect("transaction time should be set")
                - *undraft_transaction_time)
                .abs()
                < Duration::milliseconds(1)
        );
        assert!(
            (updated_live_entity
                .metadata
                .provenance
                .first_non_draft_created_at_decision_time
                .expect("decision time should be set")
                - *undraft_decision_time)
                .abs()
                < Duration::milliseconds(1)
        );
    }
}

#[tokio::test]
#[expect(clippy::too_many_lines)]
async fn multiple_drafts() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = api
        .create_entity(
            api.account_id,
            CreateEntityParams {
                web_id: WebId::new(api.account_id),
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([person_entity_type_id()]),
                properties: PropertyObjectWithMetadata::from_parts(alice(), None)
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
    assert!(entity.metadata.record_id.entity_id.draft_id.is_none());
    assert!(check_entity_exists(&mut api, entity.metadata.record_id.entity_id).await);
    let ClosedTemporalBound::Inclusive(undraft_transaction_time) =
        entity.metadata.temporal_versioning.transaction_time.start();
    let ClosedTemporalBound::Inclusive(undraft_decision_time) =
        entity.metadata.temporal_versioning.decision_time.start();
    assert!(
        (entity
            .metadata
            .provenance
            .first_non_draft_created_at_transaction_time
            .expect("transaction time should be set")
            - *undraft_transaction_time)
            .abs()
            < Duration::milliseconds(1)
    );
    assert!(
        (entity
            .metadata
            .provenance
            .first_non_draft_created_at_decision_time
            .expect("decision time should be set")
            - *undraft_decision_time)
            .abs()
            < Duration::milliseconds(1)
    );

    let mut drafts = Vec::new();
    for _ in 0..5 {
        let updated_entity = api
            .patch_entity(
                api.account_id,
                PatchEntityParams {
                    expected_edition_id: None,
                    entity_id: entity.metadata.record_id.entity_id,
                    properties: vec![PropertyPatchOperation::Replace {
                        path: PropertyPath::default(),
                        property: PropertyWithMetadata::from_parts(Property::Object(bob()), None)
                            .expect("could not create property with metadata"),
                    }],
                    entity_type_ids: HashSet::new(),
                    archived: None,
                    draft: Some(true),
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

        assert_eq!(
            entity.metadata.record_id.entity_id.web_id,
            updated_entity.metadata.record_id.entity_id.web_id
        );
        assert_eq!(
            entity.metadata.record_id.entity_id.entity_uuid,
            updated_entity.metadata.record_id.entity_id.entity_uuid
        );
        assert!(
            updated_entity
                .metadata
                .record_id
                .entity_id
                .draft_id
                .is_some()
        );
        assert!(check_entity_exists(&mut api, entity.metadata.record_id.entity_id).await);
        assert!(check_entity_exists(&mut api, updated_entity.metadata.record_id.entity_id).await);
        assert!(
            (updated_entity
                .metadata
                .provenance
                .first_non_draft_created_at_transaction_time
                .expect("transaction time should be set")
                - *undraft_transaction_time)
                .abs()
                < Duration::milliseconds(1)
        );
        assert!(
            (updated_entity
                .metadata
                .provenance
                .first_non_draft_created_at_decision_time
                .expect("decision time should be set")
                - *undraft_decision_time)
                .abs()
                < Duration::milliseconds(1)
        );
        drafts.push(updated_entity.metadata.record_id.entity_id);
    }

    let mut publications = Vec::new();
    for draft in drafts {
        let updated_live_entity = api
            .patch_entity(
                api.account_id,
                PatchEntityParams {
                    expected_edition_id: None,
                    entity_id: draft,
                    properties: vec![PropertyPatchOperation::Replace {
                        path: PropertyPath::default(),
                        property: PropertyWithMetadata::from_parts(
                            Property::Object(charles()),
                            None,
                        )
                        .expect("could not create property with metadata"),
                    }],
                    entity_type_ids: HashSet::new(),
                    archived: None,
                    draft: Some(false),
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

        assert_eq!(
            entity.metadata.record_id.entity_id,
            updated_live_entity.metadata.record_id.entity_id
        );
        assert!(!check_entity_exists(&mut api, draft).await);
        assert!(
            check_entity_exists(&mut api, updated_live_entity.metadata.record_id.entity_id).await
        );
        let ClosedTemporalBound::Inclusive(published_at) = updated_live_entity
            .metadata
            .temporal_versioning
            .transaction_time
            .start();
        publications.push((*published_at, draft.draft_id));

        assert!(
            (updated_live_entity
                .metadata
                .provenance
                .first_non_draft_created_at_transaction_time
                .expect("transaction time should be set")
                - *undraft_transaction_time)
                .abs()
                < Duration::milliseconds(1)
        );
        assert!(
            (updated_live_entity
                .metadata
                .provenance
                .first_non_draft_created_at_decision_time
                .expect("decision time should be set")
                - *undraft_decision_time)
                .abs()
                < Duration::milliseconds(1)
        );
    }

    for (published_at, draft_id) in publications {
        let published_entity = api
            .get_entity_by_id(
                Some(api.account_id),
                entity.metadata.record_id.entity_id,
                Some(published_at),
                None,
            )
            .await
            .expect("should query the entity")
            .expect("published edition should exist at its transaction time");
        assert_eq!(
            published_entity
                .metadata
                .provenance
                .edition
                .created_from_draft_id,
            draft_id,
            "each published edition should keep its draft reference after later publications"
        );
    }
}
