use std::collections::HashMap;

use error_stack::{Report, ResultExt as _};
use hash_graph_audit::{Internal, StoreContext};
use hash_graph_authorization::policies::store::{PolicyStore as _, PrincipalStore as _};
use hash_graph_postgres_store::store::{AsClient as _, NoTransaction, PostgresStore};
use hash_graph_store::{
    account::{AccountStore as _, CreateUserActorParams},
    data_type::{CreateDataTypeParams, DataTypeStore as _},
    entity::{
        CreateEntityParams, DeleteEntitiesParams, DeletionScope, EntityStore as _,
        LinkDeletionBehavior, PatchEntityParams,
    },
    entity_type::{CreateEntityTypeParams, EntityTypeStore as _},
    filter::Filter,
    migration::StoreMigration as _,
    property_type::{CreatePropertyTypeParams, PropertyTypeStore as _},
    query::ConflictBehavior,
    subgraph::temporal_axes::QueryTemporalAxesUnresolved,
};
use hash_graph_test_data::{data_type, entity, entity_type, property_type};
use tokio_postgres::Client;
use type_system::{
    knowledge::{
        Confidence,
        entity::{EntityId, Link, LinkEndpoint, provenance::ProvidedEntityEditionProvenance},
        property::{PropertyObject, PropertyObjectWithMetadata, metadata::PropertyProvenance},
    },
    ontology::{
        data_type::DataType,
        entity_type::EntityType,
        id::VersionedUrl,
        property_type::PropertyType,
        provenance::{OntologyOwnership, ProvidedOntologyEditionProvenance},
    },
    principal::{
        actor::{ActorId, ActorType, MachineId},
        actor_group::WebId,
    },
    provenance::{OriginProvenance, OriginType},
};

use crate::error::SetupError;

/// Entity IDs created during seeding, needed by tests to construct queries
/// and provide inputs.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct SeededEntities {
    pub alice: EntityId,
    pub bob: EntityId,
    pub organization: EntityId,
    pub friend_link: EntityId,
    pub draft_alice: EntityId,
    /// A person whose live edition was replaced by a published draft.
    ///
    /// The ended edition carries `edition.archived_by_id`, and the current one carries
    /// `createdFromDraftId`.
    pub published_bob: EntityId,
    /// A person purged after creation, leaving only its `entity_ids` tombstone.
    pub purged_bob: EntityId,
}

const SEED_KEY: &str = "orchestrator_test_seed";

fn entity_type_id(json: &str) -> VersionedUrl {
    serde_json::from_str::<EntityType>(json)
        .expect("could not parse entity type")
        .id
}

const fn entity_provenance() -> ProvidedEntityEditionProvenance {
    ProvidedEntityEditionProvenance {
        actor_type: ActorType::User,
        origin: OriginProvenance::from_empty_type(OriginType::Api),
        sources: Vec::new(),
    }
}

/// The provenance of the seeded organization, in the JSON the store writes.
///
/// A flow of two steps wrote the edition for a machine. The first source sets every optional
/// field and names `entity_id`, and the second sets none.
fn flow_provenance(entity_id: EntityId) -> ProvidedEntityEditionProvenance {
    serde_json::from_value(serde_json::json!({
        "actorType": "machine",
        "origin": {
            "type": "flow",
            "stepIds": ["collect", "infer"],
            "id": "flow-run",
            "version": "7",
            "semanticVersion": "1.2.3",
            "environment": "staging",
            "deviceId": "device",
            "sessionId": "session",
            "apiKeyPublicId": "key",
            "userAgent": "orchestrator-test/1.0",
        },
        "sources": [
            {
                "type": "webpage",
                "entityId": entity_id,
                "authors": ["Ada", "Grace"],
                "location": {
                    "name": "Example",
                    "uri": "https://example.com/",
                    "description": "A page",
                },
                "firstPublished": "2020-01-02T03:04:05Z",
                "lastUpdated": "2021-01-02T03:04:05.678Z",
                "loadedAt": "2022-01-02T03:04:05+01:00",
            },
            { "type": "document" },
        ],
    }))
    .expect("could not parse entity provenance")
}

/// Ensures the state table exists and returns the previously seeded entities
/// if seeding was already completed.
async fn load_existing_seed(
    store: &PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
) -> Result<Option<SeededEntities>, Report<SetupError>> {
    let client = store.as_client();

    client
        .execute(
            "CREATE TABLE IF NOT EXISTS _orchestrator_test_state (
                key TEXT PRIMARY KEY,
                value JSONB
            )",
            &[],
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not create state table")?;

    let row = client
        .query_opt(
            "SELECT value FROM _orchestrator_test_state WHERE key = $1",
            &[&SEED_KEY],
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not query seed state")?;

    match row {
        Some(row) => {
            let value: serde_json::Value = row.get(0);
            let entities: SeededEntities = serde_json::from_value(value)
                .change_context(SetupError::Seed)
                .attach("could not deserialize stored seed state")?;
            Ok(Some(entities))
        }
        None => Ok(None),
    }
}

async fn save_seed(
    store: &PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
    entities: &SeededEntities,
) -> Result<(), Report<SetupError>> {
    let value = serde_json::to_value(entities)
        .change_context(SetupError::Seed)
        .attach("could not serialize seed state")?;

    store
        .as_client()
        .execute(
            "INSERT INTO _orchestrator_test_state (key, value) VALUES ($1, $2)",
            &[&SEED_KEY, &value],
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not persist seed state")?;

    Ok(())
}

/// Returns the entities that a completed [`setup`] stored in this database.
pub(crate) async fn load(
    store: &PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
) -> Result<SeededEntities, Report<SetupError>> {
    load_existing_seed(store).await?.ok_or_else(|| {
        Report::new(SetupError::Seed).attach("the database is marked as seeded and has no seed")
    })
}

/// Connects to the database, runs migrations, and seeds test data if needed.
///
/// On a reused container where seeding already completed, returns the
/// previously stored entity IDs without creating duplicates.
pub(crate) async fn setup(
    store: &mut PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
) -> Result<SeededEntities, Report<SetupError>> {
    store
        .run_migrations()
        .await
        .change_context(SetupError::Migration)?;
    store
        .seed_system_policies()
        .await
        .change_context(SetupError::Seed)
        .attach("could not seed system policies")?;

    if let Some(entities) = load_existing_seed(store).await? {
        return Ok(entities);
    }

    let entities = seed_data(store).await?;
    save_seed(store, &entities).await?;

    Ok(entities)
}

/// Seeds all ontology types (data types, property types, entity types).
async fn seed_ontology(
    store: &mut PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
    actor_id: ActorId,
    ownership: &OntologyOwnership,
) -> Result<(), Report<SetupError>> {
    let ontology_provenance = ProvidedOntologyEditionProvenance {
        actor_type: ActorType::User,
        origin: OriginProvenance::from_empty_type(OriginType::Api),
        sources: Vec::new(),
    };

    store
        .acting_as(actor_id)
        .create_data_types(
            [
                data_type::VALUE_V1,
                data_type::TEXT_V1,
                data_type::NUMBER_V1,
            ]
            .into_iter()
            .map(|json| CreateDataTypeParams {
                schema: serde_json::from_str::<DataType>(json).expect("could not parse data type"),
                ownership: ownership.clone(),
                conflict_behavior: ConflictBehavior::Skip,
                provenance: ontology_provenance.clone(),
                conversions: HashMap::new(),
            }),
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not seed data types")?;

    store
        .acting_as(actor_id)
        .create_property_types(
            [
                // Leaf property types (no property type refs).
                property_type::NAME_V1,
                property_type::AGE_V1,
                property_type::FAVORITE_FILM_V1,
                property_type::FAVORITE_SONG_V1,
                property_type::HOBBY_V1,
                // Composite (refs leaf property types above).
                property_type::INTERESTS_V1,
            ]
            .into_iter()
            .map(|json| CreatePropertyTypeParams {
                schema: serde_json::from_str::<PropertyType>(json)
                    .expect("could not parse property type"),
                ownership: ownership.clone(),
                conflict_behavior: ConflictBehavior::Skip,
                provenance: ontology_provenance.clone(),
            }),
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not seed property types")?;

    store
        .acting_as(actor_id)
        .create_entity_types(
            [
                entity_type::LINK_V1,
                entity_type::link::FRIEND_OF_V1,
                entity_type::link::ACQUAINTANCE_OF_V1,
                entity_type::PERSON_V1,
                entity_type::ORGANIZATION_V1,
            ]
            .into_iter()
            .map(|json| CreateEntityTypeParams {
                schema: serde_json::from_str::<EntityType>(json)
                    .expect("could not parse entity type"),
                ownership: ownership.clone(),
                conflict_behavior: ConflictBehavior::Skip,
                provenance: ontology_provenance.clone(),
                fetched_from_origin: false,
            }),
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not seed entity types")?;

    Ok(())
}

/// Creates a non-link entity from a property JSON fixture and entity type JSON.
async fn create_entity(
    store: &mut PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
    actor_id: ActorId,
    web_id: WebId,
    entity_type_json: &str,
    properties_json: &str,
    draft: bool,
    provenance: ProvidedEntityEditionProvenance,
) -> Result<EntityId, Report<SetupError>> {
    let properties: PropertyObject =
        serde_json::from_str(properties_json).expect("could not parse entity properties");

    let entity = store
        .acting_as(actor_id)
        .create_entity(CreateEntityParams {
            web_id,
            entity_uuid: None,
            decision_time: None,
            entity_type_ids: std::collections::HashSet::from([entity_type_id(entity_type_json)]),
            properties: PropertyObjectWithMetadata::from_parts(properties, None)
                .expect("could not create property metadata"),
            confidence: None,
            link_data: None,
            draft,
            policies: Vec::new(),
            provenance,
            read_only: false,
        })
        .await
        .change_context(SetupError::Seed)?;

    Ok(entity.metadata.record_id.entity_id)
}

/// Patches only the draft state of an entity and returns the resulting entity ID.
async fn patch_draft(
    store: &mut PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
    actor_id: ActorId,
    entity_id: EntityId,
    draft: bool,
) -> Result<EntityId, Report<SetupError>> {
    let entity = store
        .acting_as(actor_id)
        .patch_entity(PatchEntityParams {
            expected_edition_id: None,
            entity_id,
            decision_time: None,
            entity_type_ids: std::collections::HashSet::new(),
            properties: Vec::new(),
            draft: Some(draft),
            archived: None,
            confidence: None,
            provenance: entity_provenance(),
        })
        .await
        .change_context(SetupError::Seed)?;

    Ok(entity.metadata.record_id.entity_id)
}

#[expect(clippy::too_many_lines)]
async fn seed_data(
    store: &mut PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>,
) -> Result<SeededEntities, Report<SetupError>> {
    let system_account_id: MachineId = store
        .get_or_create_system_machine("h")
        .await
        .change_context(SetupError::Seed)
        .attach("could not create system machine")?;
    let user_id = store
        .acting_as(ActorId::from(system_account_id))
        .create_user_actor(CreateUserActorParams {
            user_id: None,
            shortname: Some("orchestrator-test".to_owned()),
            registration_complete: true,
        })
        .await
        .change_context(SetupError::Seed)
        .attach("could not create test user")?
        .user_id;

    let actor_id: ActorId = user_id.into();
    let web_id: WebId = user_id.into();
    let ownership = OntologyOwnership::Local { web_id };

    seed_ontology(store, actor_id, &ownership).await?;

    let alice = create_entity(
        store,
        actor_id,
        web_id,
        entity_type::PERSON_V1,
        entity::PERSON_ALICE_V1,
        false,
        entity_provenance(),
    )
    .await?;

    let bob = create_entity(
        store,
        actor_id,
        web_id,
        entity_type::PERSON_V1,
        entity::PERSON_BOB_V1,
        false,
        entity_provenance(),
    )
    .await?;

    let organization = create_entity(
        store,
        actor_id,
        web_id,
        entity_type::ORGANIZATION_V1,
        entity::ORGANIZATION_V1,
        false,
        flow_provenance(alice),
    )
    .await?;

    let draft_alice = create_entity(
        store,
        actor_id,
        web_id,
        entity_type::PERSON_V1,
        entity::PERSON_ALICE_V1,
        true,
        entity_provenance(),
    )
    .await?;

    let friend_link = store
        .acting_as(actor_id)
        .create_entity(CreateEntityParams {
            web_id,
            entity_uuid: None,
            decision_time: None,
            entity_type_ids: std::collections::HashSet::from([entity_type_id(
                entity_type::link::FRIEND_OF_V1,
            )]),
            properties: PropertyObjectWithMetadata::from_parts(PropertyObject::empty(), None)
                .expect("could not create property metadata"),
            confidence: Confidence::new(0.7),
            link_data: Some(Link::Directed {
                source: LinkEndpoint {
                    entity_id: alice,
                    confidence: Confidence::new(0.9),
                    provenance: serde_json::from_value(serde_json::json!({
                        "sources": [{ "type": "integration", "authors": ["Linus"] }],
                    }))
                    .expect("could not parse link provenance"),
                },
                target: LinkEndpoint {
                    entity_id: bob,
                    confidence: Confidence::new(0.8),
                    provenance: PropertyProvenance::default(),
                },
            }),
            draft: false,
            policies: Vec::new(),
            provenance: entity_provenance(),
            read_only: false,
        })
        .await
        .change_context(SetupError::Seed)
        .attach("could not create friend-of link entity")?;

    // The provenance column of an edge may hold `NULL`, which the store reads as no sources. The
    // store itself writes an empty object, and the right endpoint is set to `NULL` by hand.
    let friend_link_uuid = friend_link.metadata.record_id.entity_id.entity_uuid;
    let updated = store
        .as_client()
        .execute(
            "UPDATE entity_edge SET provenance = NULL
             WHERE source_entity_uuid = $1
               AND kind = 'has-right-entity'
               AND direction = 'outgoing'",
            &[&friend_link_uuid],
        )
        .await
        .change_context(SetupError::Seed)
        .attach("could not clear the right endpoint's provenance")?;
    assert_eq!(
        updated, 1,
        "the link must have exactly one outgoing right edge"
    );

    // Live, then a draft of it, then the draft published over the live edition. Publication
    // closes the live edition and stamps `archivedById` on it, and the published edition records
    // the draft it came from in `createdFromDraftId`.
    let published_bob = create_entity(
        store,
        actor_id,
        web_id,
        entity_type::PERSON_V1,
        entity::PERSON_BOB_V1,
        false,
        entity_provenance(),
    )
    .await?;

    let bob_draft = patch_draft(store, actor_id, published_bob, true)
        .await
        .attach("could not start a draft of the live entity")?;
    patch_draft(store, actor_id, bob_draft, false)
        .await
        .attach("could not publish the draft")?;

    let purged_bob = create_entity(
        store,
        actor_id,
        web_id,
        entity_type::PERSON_V1,
        entity::PERSON_BOB_V1,
        false,
        entity_provenance(),
    )
    .await?;

    let summary = store
        .acting_as(actor_id)
        .delete_entities(DeleteEntitiesParams {
            filter: Filter::for_entity_by_entity_id(purged_bob),
            temporal_axes: QueryTemporalAxesUnresolved::all(),
            include_drafts: true,
            scope: DeletionScope::Purge {
                link_behavior: LinkDeletionBehavior::Error,
            },
            decision_time: None,
        })
        .await
        .change_context(SetupError::Seed)
        .attach("could not purge entity")?;
    assert_eq!(
        summary.full_entities, 1,
        "the purge must remove exactly the seeded entity"
    );

    Ok(SeededEntities {
        alice,
        bob,
        organization,
        friend_link: friend_link.metadata.record_id.entity_id,
        draft_alice,
        published_bob,
        purged_bob,
    })
}
