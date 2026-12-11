//! Tests for the entity outbox: which rows a write records, and in which order.

use futures::TryStreamExt as _;
use hash_graph_postgres_store::store::{
    AsClient as _, EntityChangeKind, EntityOutboxCursor, EntityOutboxEvent, TransactionId,
};
use hash_graph_store::entity::{CreateEntityParams, EntityStore as _};
use hash_graph_temporal_versioning::{ClosedTemporalBound, Timestamp};
use tokio_postgres::types::ToSql;
use type_system::knowledge::{Entity, entity::EntityId};

use crate::{DatabaseApi, DatabaseTestWrapper, alice, bob, create_person, person_params, seed};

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
