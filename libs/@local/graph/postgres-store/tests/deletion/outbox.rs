//! Tests for the entity outbox: which rows a write records, and in which order.

use futures::TryStreamExt as _;
use hash_graph_postgres_store::store::AsClient as _;
use hash_graph_store::entity::{CreateEntityParams, EntityStore as _};
use hash_graph_temporal_versioning::{
    ClosedTemporalBound, DecisionTime, Timestamp, TransactionTime,
};
use tokio_postgres::types::ToSql;
use type_system::knowledge::{Entity, entity::EntityId};

use crate::{DatabaseApi, DatabaseTestWrapper, alice, bob, create_person, person_params, seed};

#[derive(Debug, PartialEq, Eq)]
struct OutboxEvent {
    ordinal: i32,
    change_kind: String,
    entity_id: EntityId,
    transaction_time: Timestamp<TransactionTime>,
    decision_time: Timestamp<DecisionTime>,
}

impl OutboxEvent {
    /// The event the creation of `entity` records at `ordinal`.
    fn created(ordinal: i32, entity: &Entity) -> Self {
        let ClosedTemporalBound::Inclusive(transaction_time) =
            *entity.metadata.temporal_versioning.transaction_time.start();
        let ClosedTemporalBound::Inclusive(decision_time) =
            *entity.metadata.temporal_versioning.decision_time.start();
        Self {
            ordinal,
            change_kind: "created".to_owned(),
            entity_id: entity.metadata.record_id.entity_id,
            transaction_time,
            decision_time,
        }
    }
}

/// Reads the outbox events of the test's transaction in ordinal order.
async fn outbox_events(api: &DatabaseApi<'_>) -> Vec<OutboxEvent> {
    api.store
        .as_client()
        .query_raw(
            "SELECT ordinal, change_kind::text, web_id, entity_uuid, draft_id,
                    transaction_time, decision_time
             FROM entity_outbox
             WHERE transaction_id = pg_current_xact_id()
             ORDER BY ordinal",
            [] as [&(dyn ToSql + Sync); 0],
        )
        .await
        .expect("could not query the entity outbox")
        .map_ok(|row| OutboxEvent {
            ordinal: row.get(0),
            change_kind: row.get(1),
            entity_id: EntityId {
                web_id: row.get(2),
                entity_uuid: row.get(3),
                draft_id: row.get(4),
            },
            transaction_time: row.get(5),
            decision_time: row.get(6),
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

    assert_eq!(
        outbox_events(&api).await,
        [
            OutboxEvent::created(0, &batch[0]),
            OutboxEvent::created(1, &batch[1]),
            OutboxEvent::created(2, &single),
        ]
    );
}
