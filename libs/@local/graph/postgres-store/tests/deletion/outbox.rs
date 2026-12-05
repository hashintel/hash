//! Tests for the entity outbox: which rows a write records, and in which order.

use std::collections::HashSet;

use futures::TryStreamExt as _;
use hash_graph_postgres_store::store::{
    AsClient as _, EntityChangeKind, EntityOutboxCursor, EntityOutboxEvent, EntityOutboxMatch,
    MatchedSubscription, TransactionId,
};
use hash_graph_store::{
    entity::{
        CreateEntityParams, DeleteEntitiesParams, DeletionScope, EntityStore as _,
        LinkDeletionBehavior, PatchEntityParams,
    },
    filter::Filter,
    subgraph::temporal_axes::QueryTemporalAxesUnresolved,
};
use hash_graph_temporal_versioning::{ClosedTemporalBound, Timestamp};
use tokio_postgres::types::ToSql;
use type_system::{
    knowledge::{
        Entity,
        entity::{EntityId, id::EntityUuid},
        property::{
            Property, PropertyObject, PropertyPatchOperation, PropertyPath, PropertyWithMetadata,
        },
    },
    principal::actor::ActorEntityUuid,
};
use uuid::Uuid;

use crate::{
    DatabaseApi, DatabaseTestWrapper, alice, bob, create_link, create_person, create_second_user,
    person_params, provenance, seed,
};

/// The event the creation of `entity` records at `ordinal` in the transaction.
const fn created(
    transaction_id: TransactionId,
    ordinal: i32,
    entity: &Entity,
) -> EntityOutboxEvent {
    let ClosedTemporalBound::Inclusive(transaction_time) =
        *entity.metadata.temporal_versioning.transaction_time.start();
    let ClosedTemporalBound::Inclusive(decision_time) =
        *entity.metadata.temporal_versioning.decision_time.start();
    EntityOutboxEvent {
        cursor: EntityOutboxCursor {
            transaction_id,
            ordinal,
        },
        change_kind: EntityChangeKind::Created,
        actor_id: entity.metadata.provenance.edition.created_by_id,
        entity_id: entity.metadata.record_id.entity_id,
        transaction_time,
        decision_time,
    }
}

/// Reads the outbox events of the test's transaction in ordinal order.
///
/// The store's reader never yields them, because the transaction stays open until the test rolls
/// it back.
async fn outbox_events(api: &DatabaseApi<'_>) -> Vec<EntityOutboxEvent> {
    api.store
        .as_client()
        .query_raw(
            "SELECT transaction_id, ordinal, change_kind, actor_id, web_id, entity_uuid,
                    draft_id, transaction_time, decision_time
             FROM entity_outbox
             WHERE transaction_id = pg_current_xact_id()
             ORDER BY ordinal",
            [] as [&(dyn ToSql + Sync); 0],
        )
        .await
        .expect("could not query the entity outbox")
        .map_ok(|row| EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                transaction_id: row.get(0),
                ordinal: row.get(1),
            },
            change_kind: row.get(2),
            actor_id: row.get(3),
            entity_id: EntityId {
                web_id: row.get(4),
                entity_uuid: row.get(5),
                draft_id: row.get(6),
            },
            transaction_time: row.get(7),
            decision_time: row.get(8),
        })
        .try_collect()
        .await
        .expect("could not read the entity outbox")
}

/// The kind and entity of every event the test's transaction recorded, in ordinal order.
async fn outbox_changes(api: &DatabaseApi<'_>) -> Vec<(EntityChangeKind, EntityId)> {
    outbox_events(api)
        .await
        .into_iter()
        .map(|event| (event.change_kind, event.entity_id))
        .collect()
}

fn patch_params(entity_id: EntityId) -> PatchEntityParams {
    PatchEntityParams {
        entity_id,
        decision_time: None,
        entity_type_ids: HashSet::default(),
        properties: Vec::new(),
        draft: None,
        archived: None,
        confidence: None,
        provenance: provenance(),
    }
}

async fn patch(api: &mut DatabaseApi<'_>, params: PatchEntityParams) -> Entity {
    api.store
        .patch_entity(api.account_id, params)
        .await
        .expect("could not patch entity")
}

/// Replaces the properties of `entity_id` with those of [`bob`].
async fn rename(api: &mut DatabaseApi<'_>, entity_id: EntityId) -> Entity {
    patch(
        api,
        PatchEntityParams {
            properties: vec![PropertyPatchOperation::Replace {
                path: PropertyPath::default(),
                property: PropertyWithMetadata::from_parts(Property::Object(bob()), None)
                    .expect("could not create property with metadata"),
            }],
            ..patch_params(entity_id)
        },
    )
    .await
}

async fn delete(
    api: &mut DatabaseApi<'_>,
    entity_id: EntityId,
    include_drafts: bool,
    scope: DeletionScope,
) {
    api.store
        .delete_entities(
            api.account_id,
            DeleteEntitiesParams {
                filter: Filter::for_entity_by_entity_id(entity_id),
                include_drafts,
                scope,
                temporal_axes: QueryTemporalAxesUnresolved::live_only(),
                decision_time: None,
            },
        )
        .await
        .expect("could not delete entities");
}

const PURGE: DeletionScope = DeletionScope::Purge {
    link_behavior: LinkDeletionBehavior::Ignore,
};

#[tokio::test]
async fn create_records_one_event_per_entity_in_request_order() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let batch = vec![
        person_params(&api, alice(), false),
        CreateEntityParams {
            decision_time: Some(Timestamp::UNIX_EPOCH),
            ..person_params(&api, bob(), true)
        },
    ];
    let batch = api
        .store
        .create_entities(api.account_id, batch)
        .await
        .expect("could not create entities");
    // A second write in the same transaction continues the ordinals of the first.
    let single = create_person(&mut api, alice(), false).await;

    let events = outbox_events(&api).await;
    let transaction_id = events
        .first()
        .expect("the transaction should have recorded events")
        .cursor
        .transaction_id;
    assert_eq!(
        events,
        [
            created(transaction_id, 0, &batch[0]),
            created(transaction_id, 1, &batch[1]),
            created(transaction_id, 2, &single),
        ]
    );
}

#[tokio::test]
async fn patch_records_an_update_with_its_times() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = create_person(&mut api, alice(), false).await;
    let entity_id = entity.metadata.record_id.entity_id;
    let renamed = rename(&mut api, entity_id).await;

    let events = outbox_events(&api).await;
    let transaction_id = events
        .first()
        .expect("the transaction should have recorded events")
        .cursor
        .transaction_id;
    assert_eq!(
        events,
        [
            created(transaction_id, 0, &entity),
            EntityOutboxEvent {
                change_kind: EntityChangeKind::Updated,
                ..created(transaction_id, 1, &renamed)
            },
        ]
    );
}

#[tokio::test]
async fn patch_without_changes_records_nothing() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = create_person(&mut api, alice(), false).await;
    let entity_id = entity.metadata.record_id.entity_id;
    patch(&mut api, patch_params(entity_id)).await;

    assert_eq!(
        outbox_changes(&api).await,
        [(EntityChangeKind::Created, entity_id)]
    );
}

#[tokio::test]
async fn first_publication_creates_the_live_entity_and_archives_the_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let draft = create_person(&mut api, alice(), true).await;
    let draft_id = draft.metadata.record_id.entity_id;
    let live_id = EntityId {
        draft_id: None,
        ..draft_id
    };
    patch(
        &mut api,
        PatchEntityParams {
            draft: Some(false),
            ..patch_params(draft_id)
        },
    )
    .await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, draft_id),
            (EntityChangeKind::Created, live_id),
            (EntityChangeKind::Archived, draft_id),
        ]
    );
}

#[tokio::test]
async fn publication_over_a_live_entity_updates_it_and_archives_the_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = create_person(&mut api, alice(), false).await;
    let live_id = entity.metadata.record_id.entity_id;
    let draft = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(true),
            ..patch_params(live_id)
        },
    )
    .await;
    let draft_id = draft.metadata.record_id.entity_id;
    patch(
        &mut api,
        PatchEntityParams {
            draft: Some(false),
            ..patch_params(draft_id)
        },
    )
    .await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, live_id),
            (EntityChangeKind::Created, draft_id),
            (EntityChangeKind::Updated, live_id),
            (EntityChangeKind::Archived, draft_id),
        ]
    );
}

#[tokio::test]
async fn purge_records_the_entity_and_each_of_its_drafts() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = create_person(&mut api, alice(), false).await;
    let live_id = entity.metadata.record_id.entity_id;
    let draft = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(true),
            ..patch_params(live_id)
        },
    )
    .await;
    let draft_id = draft.metadata.record_id.entity_id;
    delete(&mut api, live_id, true, PURGE).await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, live_id),
            (EntityChangeKind::Created, draft_id),
            (EntityChangeKind::Purged, live_id),
            (EntityChangeKind::Purged, draft_id),
        ]
    );
}

/// Publishing a draft keeps its `entity_drafts` row, which the purge deletes.
#[tokio::test]
async fn purge_records_a_published_draft_as_well() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let draft = create_person(&mut api, alice(), true).await;
    let draft_id = draft.metadata.record_id.entity_id;
    let live_id = EntityId {
        draft_id: None,
        ..draft_id
    };
    patch(
        &mut api,
        PatchEntityParams {
            draft: Some(false),
            ..patch_params(draft_id)
        },
    )
    .await;
    delete(&mut api, live_id, true, PURGE).await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, draft_id),
            (EntityChangeKind::Created, live_id),
            (EntityChangeKind::Archived, draft_id),
            (EntityChangeKind::Purged, live_id),
            (EntityChangeKind::Purged, draft_id),
        ]
    );
}

#[tokio::test]
async fn purge_of_a_draft_records_only_the_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = create_person(&mut api, alice(), false).await;
    let live_id = entity.metadata.record_id.entity_id;
    let draft = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(true),
            ..patch_params(live_id)
        },
    )
    .await;
    let draft_id = draft.metadata.record_id.entity_id;
    delete(&mut api, draft_id, true, PURGE).await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, live_id),
            (EntityChangeKind::Created, draft_id),
            (EntityChangeKind::Purged, draft_id),
        ]
    );
}

/// An entity that only exists as drafts is deleted as a whole once all of its drafts are matched.
#[tokio::test]
async fn purge_of_an_unpublished_draft_records_the_entity_and_the_draft() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let draft = create_person(&mut api, alice(), true).await;
    let draft_id = draft.metadata.record_id.entity_id;
    let entity_id = EntityId {
        draft_id: None,
        ..draft_id
    };
    delete(&mut api, draft_id, true, PURGE).await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, draft_id),
            (EntityChangeKind::Purged, entity_id),
            (EntityChangeKind::Purged, draft_id),
        ]
    );
}

#[tokio::test]
async fn purge_records_the_links_it_archives() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let source = create_person(&mut api, alice(), false).await;
    let source_id = source.metadata.record_id.entity_id;
    let target = create_person(&mut api, bob(), false).await;
    let target_id = target.metadata.record_id.entity_id;
    let link = create_link(&mut api, source_id, target_id).await;
    let link_id = link.metadata.record_id.entity_id;
    delete(
        &mut api,
        target_id,
        false,
        DeletionScope::Purge {
            link_behavior: LinkDeletionBehavior::Archive,
        },
    )
    .await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, source_id),
            (EntityChangeKind::Created, target_id),
            (EntityChangeKind::Created, link_id),
            (EntityChangeKind::Archived, link_id),
            (EntityChangeKind::Purged, target_id),
        ]
    );
}

#[tokio::test]
async fn erase_leaves_only_the_erasure_of_the_entity() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let other = create_person(&mut api, alice(), false).await;
    let other_id = other.metadata.record_id.entity_id;
    let entity = create_person(&mut api, alice(), false).await;
    let live_id = entity.metadata.record_id.entity_id;
    rename(&mut api, live_id).await;
    let draft = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(true),
            ..patch_params(live_id)
        },
    )
    .await;
    let draft_id = draft.metadata.record_id.entity_id;
    delete(&mut api, live_id, true, DeletionScope::Erase).await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, other_id),
            (EntityChangeKind::Erased, live_id),
            (EntityChangeKind::Erased, draft_id),
        ]
    );
}

#[tokio::test]
async fn erase_of_a_draft_keeps_the_events_of_the_live_entity() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let entity = create_person(&mut api, alice(), false).await;
    let live_id = entity.metadata.record_id.entity_id;
    let draft = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(true),
            ..patch_params(live_id)
        },
    )
    .await;
    let draft_id = draft.metadata.record_id.entity_id;
    delete(&mut api, draft_id, true, DeletionScope::Erase).await;

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, live_id),
            (EntityChangeKind::Erased, draft_id),
        ]
    );
}

#[tokio::test]
async fn erase_of_an_entity_and_a_draft_of_another_keeps_the_other_entity() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;

    let erased = create_person(&mut api, alice(), false).await;
    let erased_id = erased.metadata.record_id.entity_id;
    let kept = create_person(&mut api, bob(), false).await;
    let kept_id = kept.metadata.record_id.entity_id;
    let draft = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(true),
            ..patch_params(kept_id)
        },
    )
    .await;
    let draft_id = draft.metadata.record_id.entity_id;
    api.store
        .delete_entities(
            api.account_id,
            DeleteEntitiesParams {
                filter: Filter::Any(vec![
                    Filter::for_entity_by_entity_id(erased_id),
                    Filter::for_entity_by_entity_id(draft_id),
                ]),
                include_drafts: true,
                scope: DeletionScope::Erase,
                temporal_axes: QueryTemporalAxesUnresolved::live_only(),
                decision_time: None,
            },
        )
        .await
        .expect("could not erase entities");

    assert_eq!(
        outbox_changes(&api).await,
        [
            (EntityChangeKind::Created, kept_id),
            (EntityChangeKind::Erased, erased_id),
            (EntityChangeKind::Erased, draft_id),
        ]
    );
}

/// A subscription that `created_by_id` created and that matches every change.
fn subscription(created_by_id: ActorEntityUuid) -> MatchedSubscription {
    MatchedSubscription {
        entity_uuid: EntityUuid::new(Uuid::now_v7()),
        created_by_id,
        entity_type_base_urls: Vec::new(),
        properties: PropertyObject::empty(),
    }
}

/// Returns the subscriptions among `subscriptions` that stay for a change to `entity`.
async fn viewable_subscriptions(
    api: &DatabaseApi<'_>,
    entity: &Entity,
    subscriptions: Vec<MatchedSubscription>,
) -> Vec<MatchedSubscription> {
    let mut page = [EntityOutboxMatch {
        event: created(TransactionId::new(1), 0, entity),
        subscriptions,
    }];
    api.store
        .retain_viewable_subscriptions(&mut page)
        .await
        .expect("could not check the permissions");
    let [matched] = page;
    matched.subscriptions
}

#[tokio::test]
async fn subscription_stays_only_if_its_creator_may_view_the_entity() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let entity = create_person(&mut api, alice(), false).await;
    let stranger = create_second_user(&mut api).await;

    let of_owner = subscription(api.account_id.into());
    let of_stranger = subscription(stranger.into());
    let of_unknown_actor = subscription(ActorEntityUuid::new(Uuid::now_v7()));

    assert_eq!(
        viewable_subscriptions(
            &api,
            &entity,
            vec![of_owner.clone(), of_stranger, of_unknown_actor],
        )
        .await,
        [of_owner]
    );
}

#[tokio::test]
async fn subscription_stays_for_an_archived_entity_and_not_for_a_purged_one() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let archived = create_person(&mut api, alice(), false).await;
    let purged = create_person(&mut api, bob(), false).await;
    patch(
        &mut api,
        PatchEntityParams {
            archived: Some(true),
            ..patch_params(archived.metadata.record_id.entity_id)
        },
    )
    .await;
    delete(&mut api, purged.metadata.record_id.entity_id, false, PURGE).await;

    let of_owner = subscription(api.account_id.into());

    assert_eq!(
        viewable_subscriptions(&api, &archived, vec![of_owner.clone()])
            .await
            .as_slice(),
        core::slice::from_ref(&of_owner)
    );
    assert_eq!(
        viewable_subscriptions(&api, &purged, vec![of_owner]).await,
        []
    );
}
