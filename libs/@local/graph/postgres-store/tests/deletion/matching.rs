//! Tests for matching outbox events against graph subscriptions, with the changed entities
//! written through the store.
//!
//! The subscriptions are inserted as rows, because the harness has no subscription types. The
//! rules of their filters are tested in the `outbox` test binary.

use core::num::NonZero;
use std::collections::{HashMap, HashSet};

use futures::TryStreamExt as _;
use hash_graph_postgres_store::store::{
    AsClient as _, EntityChangeKind, EntityOutboxMatch, TransactionId,
};
use hash_graph_store::entity::{CreateEntityParams, EntityStore as _, PatchEntityParams};
use hash_graph_temporal_versioning::Timestamp;
use hash_graph_test_data::{data_type, entity_type, property_type};
use serde_json::{Value as JsonValue, json};
use type_system::{
    knowledge::{
        entity::{EntityId, id::EntityUuid},
        property::{Property, PropertyPatchOperation, PropertyPath, PropertyWithMetadata},
    },
    ontology::id::{BaseUrl, OntologyTypeMajorVersion, OntologyTypeVersion, VersionedUrl},
    principal::actor_group::WebId,
};
use uuid::Uuid;

use crate::{
    DatabaseApi, DatabaseTestWrapper, alice,
    outbox::{PURGE, delete, patch, patch_params},
    person_params,
};

const PERSON: &str = "https://blockprotocol.org/@alice/types/entity-type/person/";
const ORGANIZATION: &str = "https://blockprotocol.org/@alice/types/entity-type/organization/";
const FILTER: &str = "https://hash.ai/@h/types/property-type/subscription-filter/";
const ENTITY_TYPE_BASE_URL: &str = "https://hash.ai/@h/types/property-type/entity-type-base-url/";

/// Seeds the types of [`seed`](crate::seed) and the organization type, which has the name of a
/// person as its only property, so that a person can become an organization.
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
                entity_type::ORGANIZATION_V1,
            ],
        )
        .await
        .expect("could not seed database")
}

/// The patch that turns the person `entity_id` into an organization.
fn into_organization(entity_id: EntityId) -> PatchEntityParams {
    PatchEntityParams {
        entity_type_ids: HashSet::from([VersionedUrl {
            base_url: BaseUrl::new(ORGANIZATION.to_owned()).expect("the base URL should be valid"),
            version: OntologyTypeVersion {
                major: OntologyTypeMajorVersion::MIN,
                pre_release: None,
            },
        }]),
        properties: vec![PropertyPatchOperation::Replace {
            path: PropertyPath::default(),
            property: PropertyWithMetadata::from_parts(Property::Object(alice()), None)
                .expect("could not create property with metadata"),
        }],
        ..patch_params(entity_id)
    }
}

/// Inserts an enabled webhook subscription with `filter` into the web of the test, live on both
/// time axes since `since`.
async fn subscribe(
    api: &DatabaseApi<'_>,
    filter: Option<JsonValue>,
    since: Timestamp<()>,
) -> EntityUuid {
    let entity_uuid = EntityUuid::new(Uuid::now_v7());
    let mut properties = json!({
        "https://hash.ai/@h/types/property-type/subscription-status/": "enabled",
    });
    if let Some(filter) = filter {
        properties
            .as_object_mut()
            .expect("the properties should be an object")
            .insert(FILTER.to_owned(), filter);
    }
    let base_urls = [
        "https://hash.ai/@h/types/entity-type/webhook-subscription/",
        "https://hash.ai/@h/types/entity-type/graph-subscription/",
    ];
    let versioned_urls = base_urls.map(|base_url| format!("{base_url}v/1"));
    api.store
        .as_client()
        .execute(
            "WITH entity AS (
                INSERT INTO entity_ids (
                    web_id, entity_uuid, provenance, read_only, created_by_id,
                    created_at_transaction_time, created_at_decision_time
                ) VALUES ($1, $2, '{}', FALSE, $1, $4, $4)
             ), edition AS (
                INSERT INTO entity_editions (
                    entity_edition_id, properties, archived, provenance, created_by_id
                ) VALUES (gen_random_uuid(), $3, FALSE, '{}', $1)
                RETURNING entity_edition_id
             ), cache AS (
                INSERT INTO entity_edition_cache (
                    entity_edition_id, direct_types, type_titles, base_urls, versions,
                    versioned_urls
                )
                SELECT entity_edition_id, 1, $5::text[], $5::text[], ARRAY[1, 1]::bigint[],
                       $6::text[]
                FROM edition
             )
             INSERT INTO entity_temporal_metadata (
                web_id, entity_uuid, draft_id, entity_edition_id, decision_time, transaction_time
             )
             SELECT $1, $2, NULL, entity_edition_id, tstzrange($4, NULL, '[)'),
                    tstzrange($4, NULL, '[)')
             FROM edition",
            &[
                &WebId::new(api.account_id),
                &entity_uuid,
                &properties,
                &since,
                &base_urls.as_slice(),
                &versioned_urls.as_slice(),
            ],
        )
        .await
        .expect("could not insert the subscription");
    entity_uuid
}

/// A subscription to the entities of the type at `base_url`, live since the Unix epoch.
async fn subscribe_to(api: &DatabaseApi<'_>, base_url: &str) -> EntityUuid {
    subscribe(
        api,
        Some(json!({ ENTITY_TYPE_BASE_URL: [base_url] })),
        Timestamp::UNIX_EPOCH,
    )
    .await
}

/// Reads the events that the test recorded in `web_id`, each with the subscriptions it matches.
///
/// The reader only yields events of finished transactions, and the transaction of the test stays
/// open until it is rolled back. Its events are therefore moved to one of the first transaction
/// ids of the database cluster, which every snapshot has passed. Tests that pick the same id wait
/// for each other.
pub(crate) async fn read_matches(api: &DatabaseApi<'_>, web_id: WebId) -> Vec<EntityOutboxMatch> {
    let random_byte = Uuid::now_v7()
        .as_bytes()
        .last()
        .copied()
        .unwrap_or_default();
    let finished = TransactionId::new(3 + u64::from(random_byte & 0x0F));
    api.store
        .as_client()
        .execute(
            "UPDATE entity_outbox
             SET transaction_id = $1
             WHERE transaction_id = pg_current_xact_id()",
            &[&finished],
        )
        .await
        .expect("could not move the events of the test");

    api.store
        .entity_outbox_matches_after(None, NonZero::<u32>::MAX)
        .try_filter(|matched| core::future::ready(matched.event.entity_id.web_id == web_id))
        .try_collect()
        .await
        .expect("could not read the entity outbox")
}

/// Reads the events that the test recorded, each with the labels of the subscriptions it
/// matches.
async fn matches(
    api: &DatabaseApi<'_>,
    labels: &HashMap<EntityUuid, &'static str>,
) -> Vec<(EntityChangeKind, EntityId, Vec<&'static str>)> {
    read_matches(api, WebId::new(api.account_id))
        .await
        .into_iter()
        .map(|matched| {
            let mut matched_labels: Vec<_> = matched
                .subscriptions
                .iter()
                .map(|subscription| {
                    labels
                        .get(&subscription.entity_uuid)
                        .copied()
                        .unwrap_or("unknown")
                })
                .collect();
            matched_labels.sort_unstable();
            (
                matched.event.change_kind,
                matched.event.entity_id,
                matched_labels,
            )
        })
        .collect()
}

#[tokio::test]
async fn type_filter_reads_the_types_each_change_left() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let labels = HashMap::from([
        (subscribe_to(&api, PERSON).await, "person"),
        (subscribe_to(&api, ORGANIZATION).await, "organization"),
    ]);

    let entity_id = api
        .store
        .create_entity(api.account_id, person_params(&api, alice(), false))
        .await
        .expect("could not create entity")
        .metadata
        .record_id
        .entity_id;
    patch(&mut api, into_organization(entity_id)).await;

    assert_eq!(
        matches(&api, &labels).await,
        [
            (EntityChangeKind::Created, entity_id, vec!["person"]),
            (EntityChangeKind::Updated, entity_id, vec!["organization"]),
        ]
    );
}

#[tokio::test]
async fn backdated_change_is_matched_at_its_decision_time() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let labels = HashMap::from([
        (subscribe_to(&api, PERSON).await, "person"),
        (subscribe_to(&api, ORGANIZATION).await, "organization"),
        // Created after the decision times of the changes and before they were made.
        (
            subscribe(&api, None, Timestamp::from_unix_timestamp(1_000_000)).await,
            "newer than the decision times",
        ),
    ]);

    let params = CreateEntityParams {
        decision_time: Some(Timestamp::UNIX_EPOCH),
        ..person_params(&api, alice(), false)
    };
    let entity_id = api
        .store
        .create_entity(api.account_id, params)
        .await
        .expect("could not create entity")
        .metadata
        .record_id
        .entity_id;
    patch(
        &mut api,
        PatchEntityParams {
            decision_time: Some(Timestamp::from_unix_timestamp(86_400)),
            ..into_organization(entity_id)
        },
    )
    .await;

    assert_eq!(
        matches(&api, &labels).await,
        [
            (
                EntityChangeKind::Created,
                entity_id,
                vec!["newer than the decision times", "person"]
            ),
            (
                EntityChangeKind::Updated,
                entity_id,
                vec!["newer than the decision times", "organization"]
            ),
        ]
    );
}

#[tokio::test]
async fn type_filter_matches_an_archived_entity_and_a_published_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let labels = HashMap::from([(subscribe_to(&api, PERSON).await, "person")]);

    let archived = api
        .store
        .create_entity(api.account_id, person_params(&api, alice(), false))
        .await
        .expect("could not create entity")
        .metadata
        .record_id
        .entity_id;
    patch(
        &mut api,
        PatchEntityParams {
            archived: Some(true),
            ..patch_params(archived)
        },
    )
    .await;

    let draft = api
        .store
        .create_entity(api.account_id, person_params(&api, alice(), true))
        .await
        .expect("could not create entity")
        .metadata
        .record_id
        .entity_id;
    let published = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(false),
            ..patch_params(draft)
        },
    )
    .await
    .metadata
    .record_id
    .entity_id;

    assert_eq!(
        matches(&api, &labels).await,
        [
            (EntityChangeKind::Created, archived, vec!["person"]),
            (EntityChangeKind::Archived, archived, vec!["person"]),
            (EntityChangeKind::Created, draft, vec!["person"]),
            (EntityChangeKind::Created, published, vec!["person"]),
            (EntityChangeKind::Archived, draft, vec!["person"]),
        ]
    );
}

#[tokio::test]
async fn type_filter_matches_no_change_of_a_purged_entity() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let labels = HashMap::from([
        (subscribe_to(&api, PERSON).await, "person"),
        (
            subscribe(&api, None, Timestamp::UNIX_EPOCH).await,
            "every change",
        ),
    ]);

    let entity_id = api
        .store
        .create_entity(api.account_id, person_params(&api, alice(), false))
        .await
        .expect("could not create entity")
        .metadata
        .record_id
        .entity_id;
    delete(&mut api, entity_id, false, PURGE).await;

    assert_eq!(
        matches(&api, &labels).await,
        [
            (EntityChangeKind::Created, entity_id, vec!["every change"]),
            (EntityChangeKind::Purged, entity_id, vec!["every change"]),
        ]
    );
}
