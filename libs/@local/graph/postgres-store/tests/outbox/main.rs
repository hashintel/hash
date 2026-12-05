//! Tests for reading the entity outbox.
//!
//! The reader only yields events of finished transactions, so these tests commit what they write
//! instead of rolling it back. Other test binaries write to the same outbox, so each test records
//! its events under a web id of its own and deletes them when it ends, whether it passed or not.
//!
//! The reader waits for every older transaction in the database cluster, including the ones other
//! tests hold open while this suite runs. A test therefore polls until its committed events
//! appear instead of expecting them on the first read.

#![expect(
    unreachable_pub,
    reason = "the shared harness is public for the test binaries that re-export it, which this \
              one does not"
)]

#[path = "../common/mod.rs"]
mod common;

use core::{future, num::NonZero, panic::AssertUnwindSafe, time::Duration};
use std::panic::resume_unwind;

use futures::{FutureExt as _, TryStreamExt as _};
use hash_graph_postgres_store::store::{
    AsClient, EntityChangeKind, EntityOutboxCursor, EntityOutboxEvent, PostgresStore,
    TransactionId, TransactionState,
};
use hash_graph_temporal_versioning::Timestamp;
use pretty_assertions::assert_eq;
use tokio::time::{Instant, sleep};
use tokio_postgres::GenericClient as _;
use type_system::{
    knowledge::entity::{
        EntityId,
        id::{DraftId, EntityUuid},
    },
    principal::{actor::ActorEntityUuid, actor_group::WebId},
};
use uuid::Uuid;

use crate::common::DatabaseTestWrapper;

/// How long a test waits for its committed events to pass the oldest running transaction.
const VISIBILITY_TIMEOUT: Duration = Duration::from_secs(60);

fn entity_id(web_id: WebId, draft: bool) -> EntityId {
    EntityId {
        web_id,
        entity_uuid: EntityUuid::new(Uuid::now_v7()),
        draft_id: draft.then(|| DraftId::new(Uuid::now_v7())),
    }
}

/// Records an event in the store's transaction and returns it as the reader yields it.
async fn record<C: AsClient, S: TransactionState>(
    store: &PostgresStore<C, S>,
    ordinal: i32,
    change_kind: EntityChangeKind,
    entity_id: EntityId,
) -> EntityOutboxEvent {
    let actor_id = ActorEntityUuid::new(Uuid::now_v7());
    let transaction_time = Timestamp::now().remove_nanosecond();
    let decision_time = Timestamp::UNIX_EPOCH;
    let transaction_id: TransactionId = store
        .as_client()
        .query_one(
            "INSERT INTO entity_outbox (
                ordinal, change_kind, actor_id, web_id, entity_uuid, draft_id,
                transaction_time, decision_time
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING transaction_id",
            &[
                &ordinal,
                &change_kind,
                &actor_id,
                &entity_id.web_id,
                &entity_id.entity_uuid,
                &entity_id.draft_id,
                &transaction_time,
                &decision_time,
            ],
        )
        .await
        .expect("could not record the outbox event")
        .get(0);

    EntityOutboxEvent {
        cursor: EntityOutboxCursor {
            transaction_id,
            ordinal,
        },
        change_kind,
        actor_id,
        entity_id,
        transaction_time,
        decision_time,
    }
}

/// The cursor directly before every event of the transaction that recorded `event`.
const fn cursor_before(event: &EntityOutboxEvent) -> EntityOutboxCursor {
    EntityOutboxCursor {
        transaction_id: TransactionId::new(event.cursor.transaction_id.get() - 1),
        ordinal: i32::MAX,
    }
}

/// Reads the events of `web_id` after `cursor`.
async fn read<C: AsClient, S: TransactionState>(
    store: &PostgresStore<C, S>,
    cursor: Option<EntityOutboxCursor>,
    web_id: WebId,
) -> Vec<EntityOutboxEvent> {
    store
        .entity_outbox_events_after(cursor, NonZero::<u32>::MAX)
        .try_filter(|event| future::ready(event.entity_id.web_id == web_id))
        .try_collect()
        .await
        .expect("could not read the entity outbox")
}

/// Reads the events of `web_id` after `cursor` until all of `expected` have appeared.
///
/// Every read on the way has to yield a prefix of `expected`: an event must never appear before
/// one that precedes it.
async fn read_until_visible<C: AsClient, S: TransactionState>(
    store: &PostgresStore<C, S>,
    cursor: EntityOutboxCursor,
    web_id: WebId,
    expected: &[EntityOutboxEvent],
) {
    let deadline = Instant::now() + VISIBILITY_TIMEOUT;
    loop {
        let events = read(store, Some(cursor), web_id).await;
        if events == expected {
            return;
        }
        assert!(
            expected.starts_with(&events),
            "the outbox yielded {events:?}, which is not a prefix of {expected:?}"
        );
        if Instant::now() >= deadline {
            let oldest_running: TransactionId = store
                .as_client()
                .query_one("SELECT pg_snapshot_xmin(pg_current_snapshot())", &[])
                .await
                .expect("could not read the oldest running transaction")
                .get(0);
            panic!(
                "the outbox yielded only {events:?} of {expected:?} within \
                 {VISIBILITY_TIMEOUT:?}, the oldest running transaction is {oldest_running:?}"
            );
        }
        sleep(Duration::from_millis(50)).await;
    }
}

/// Runs `test` with a web id of its own and deletes the events recorded under it afterwards.
///
/// The events are deleted when `test` panics as well, because they are committed and would
/// otherwise stay in the outbox.
async fn with_web_id(test: impl AsyncFnOnce(WebId)) {
    let web_id = WebId::new(Uuid::now_v7());
    let outcome = AssertUnwindSafe(test(web_id)).catch_unwind().await;

    DatabaseTestWrapper::new()
        .await
        .connection
        .as_client()
        .execute("DELETE FROM entity_outbox WHERE web_id = $1", &[&web_id])
        .await
        .expect("could not delete the test's outbox events");

    if let Err(panic) = outcome {
        resume_unwind(panic);
    }
}

#[tokio::test]
async fn open_transaction_holds_back_later_commits() {
    with_web_id(async |web_id| {
        let mut earlier = DatabaseTestWrapper::new().await;
        let mut later = DatabaseTestWrapper::new().await;
        let reader = DatabaseTestWrapper::new().await;

        let earlier_transaction = earlier
            .connection
            .transaction()
            .await
            .expect("could not begin the earlier transaction");
        let earlier_event = record(
            &earlier_transaction,
            0,
            EntityChangeKind::Created,
            entity_id(web_id, false),
        )
        .await;
        let cursor = cursor_before(&earlier_event);

        let later_transaction = later
            .connection
            .transaction()
            .await
            .expect("could not begin the later transaction");
        let later_event = record(
            &later_transaction,
            0,
            EntityChangeKind::Created,
            entity_id(web_id, false),
        )
        .await;
        later_transaction
            .commit()
            .await
            .expect("could not commit the later transaction");

        assert_eq!(read(&reader.connection, Some(cursor), web_id).await, []);

        earlier_transaction
            .commit()
            .await
            .expect("could not commit the earlier transaction");

        read_until_visible(
            &reader.connection,
            cursor,
            web_id,
            &[earlier_event, later_event],
        )
        .await;
    })
    .await;
}

#[tokio::test]
async fn limit_splits_a_transaction() {
    with_web_id(async |web_id| {
        let mut writer = DatabaseTestWrapper::new().await;
        let reader = DatabaseTestWrapper::new().await;

        let transaction = writer
            .connection
            .transaction()
            .await
            .expect("could not begin the transaction");
        let events = [
            record(
                &transaction,
                0,
                EntityChangeKind::Created,
                entity_id(web_id, false),
            )
            .await,
            record(
                &transaction,
                1,
                EntityChangeKind::Updated,
                entity_id(web_id, true),
            )
            .await,
            record(
                &transaction,
                2,
                EntityChangeKind::Erased,
                entity_id(web_id, false),
            )
            .await,
        ];
        transaction
            .commit()
            .await
            .expect("could not commit the transaction");

        let cursor = cursor_before(&events[0]);
        read_until_visible(&reader.connection, cursor, web_id, &events).await;
        assert_eq!(read(&reader.connection, None, web_id).await, events);

        let first_page: Vec<_> = reader
            .connection
            .entity_outbox_events_after(Some(cursor), NonZero::new(2).expect("2 is not zero"))
            .try_collect()
            .await
            .expect("could not read the first page");
        assert_eq!(first_page, events[..2]);

        let second_page: Vec<_> = reader
            .connection
            .entity_outbox_events_after(Some(first_page[1].cursor), NonZero::<u32>::MIN)
            .try_collect()
            .await
            .expect("could not read the second page");
        assert_eq!(second_page, events[2..]);
    })
    .await;
}

#[tokio::test]
async fn cursor_is_absent_until_stored_and_then_replaced() {
    let mut database = DatabaseTestWrapper::new().await;
    let transaction = database
        .connection
        .transaction()
        .await
        .expect("could not begin the transaction");
    let relay = Uuid::now_v7().to_string();
    let read = async || {
        transaction
            .entity_outbox_cursor(&relay)
            .await
            .expect("could not read the cursor")
    };
    let first = EntityOutboxCursor {
        transaction_id: TransactionId::new(7),
        ordinal: 3,
    };
    let second = EntityOutboxCursor {
        transaction_id: TransactionId::new(8),
        ordinal: 0,
    };

    assert_eq!(read().await, None);
    for cursor in [first, second] {
        transaction
            .store_entity_outbox_cursor(&relay, cursor)
            .await
            .expect("could not store the cursor");
        assert_eq!(read().await, Some(cursor));
    }
}

#[tokio::test]
async fn cursor_ahead_of_the_database_cluster_is_rejected() {
    let mut database = DatabaseTestWrapper::new().await;
    let transaction = database
        .connection
        .transaction()
        .await
        .expect("could not begin the transaction");
    let relay = Uuid::now_v7().to_string();
    transaction
        .store_entity_outbox_cursor(
            &relay,
            EntityOutboxCursor {
                transaction_id: TransactionId::new(1 << 62),
                ordinal: 0,
            },
        )
        .await
        .expect("could not store the cursor");

    let _error = transaction
        .entity_outbox_cursor(&relay)
        .await
        .expect_err("a cursor from another database cluster should be rejected");
}

#[tokio::test]
async fn relay_lock_is_held_by_one_connection_per_relay() {
    let holder = DatabaseTestWrapper::new().await;
    let contender = DatabaseTestWrapper::new().await;
    let relay = Uuid::now_v7().to_string();
    let other_relay = Uuid::now_v7().to_string();
    let try_lock = async |database: &DatabaseTestWrapper, relay: &str| {
        database
            .connection
            .try_lock_entity_outbox_relay(relay)
            .await
            .expect("could not request the relay lock")
    };

    assert!(try_lock(&holder, &relay).await);
    assert!(!try_lock(&contender, &relay).await);
    assert!(try_lock(&contender, &other_relay).await);
}
