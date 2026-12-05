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
use std::{collections::HashMap, panic::resume_unwind};

use futures::{FutureExt as _, TryStreamExt as _};
use hash_graph_postgres_store::store::{
    AsClient, EntityChangeKind, EntityOutboxCursor, EntityOutboxEvent, EntityOutboxMatch,
    MatchedSubscription, PostgresStore, TransactionId, TransactionState,
};
use hash_graph_temporal_versioning::{Timestamp, TransactionTime};
use pretty_assertions::assert_eq;
use serde_json::{Value as JsonValue, json};
use tokio::time::{Instant, sleep};
use tokio_postgres::GenericClient as _;
use type_system::{
    knowledge::entity::{
        EntityId,
        id::{DraftId, EntityUuid},
    },
    ontology::BaseUrl,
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
        .entity_outbox_matches_after(cursor, NonZero::<u32>::MAX)
        .try_filter_map(|matched| {
            future::ready(Ok(
                (matched.event.entity_id.web_id == web_id).then_some(matched.event)
            ))
        })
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
            .entity_outbox_matches_after(Some(cursor), NonZero::new(2).expect("2 is not zero"))
            .map_ok(|matched| matched.event)
            .try_collect()
            .await
            .expect("could not read the first page");
        assert_eq!(first_page, events[..2]);

        let second_page: Vec<_> = reader
            .connection
            .entity_outbox_matches_after(Some(first_page[1].cursor), NonZero::<u32>::MIN)
            .map_ok(|matched| matched.event)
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

const GRAPH_SUBSCRIPTION: &str = "https://hash.ai/@h/types/entity-type/graph-subscription/";
const WEBHOOK_SUBSCRIPTION: &str = "https://hash.ai/@h/types/entity-type/webhook-subscription/";
const STATUS: &str = "https://hash.ai/@h/types/property-type/subscription-status/";
const FILTER: &str = "https://hash.ai/@h/types/property-type/subscription-filter/";
const OPERATION: &str = "https://hash.ai/@h/types/property-type/operation/";
const ACTOR_ID: &str = "https://hash.ai/@h/types/property-type/actor-id/";
const ENTITY_TYPE_BASE_URL: &str = "https://hash.ai/@h/types/property-type/entity-type-base-url/";
const ENTITY_TYPE_URL: &str = "https://hash.ai/@h/types/property-type/entity-type-url/";

const PERSON: &str = "https://example.com/types/entity-type/person/";
const EMPLOYEE: &str = "https://example.com/types/entity-type/employee/";
const COMPANY: &str = "https://example.com/types/entity-type/company/";

/// A span of time in seconds relative to the start of a test, without an end if `until` is `None`.
#[derive(Debug, Copy, Clone)]
struct Span {
    from: f64,
    until: Option<f64>,
}

const fn since(from: f64) -> Span {
    Span { from, until: None }
}

const fn between(from: f64, until: f64) -> Span {
    Span {
        from,
        until: Some(until),
    }
}

/// The rows the tests of the subscription join write for one web, relative to one start time.
struct Seed<'store, C, S: TransactionState> {
    store: &'store PostgresStore<C, S>,
    web_id: WebId,
    start: Timestamp<TransactionTime>,
}

impl<C: AsClient, S: TransactionState> Seed<'_, C, S> {
    async fn entity(&self, draft: bool) -> EntityId {
        let entity_id = entity_id(self.web_id, draft);
        self.store
            .as_client()
            .execute(
                "INSERT INTO entity_ids (
                    web_id, entity_uuid, provenance, read_only, created_by_id,
                    created_at_transaction_time, created_at_decision_time
                 ) VALUES ($1, $2, '{}', FALSE, $2, now(), now())",
                &[&entity_id.web_id, &entity_id.entity_uuid],
            )
            .await
            .expect("could not insert the entity");
        if let Some(draft_id) = entity_id.draft_id {
            self.store
                .as_client()
                .execute(
                    "INSERT INTO entity_drafts (web_id, entity_uuid, draft_id)
                     VALUES ($1, $2, $3)",
                    &[&entity_id.web_id, &entity_id.entity_uuid, &draft_id],
                )
                .await
                .expect("could not insert the draft");
        }
        entity_id
    }

    /// Gives `entity_id` an edition of `types`, which are base URLs with a version and include the
    /// inherited types as the edition cache does.
    async fn edition(
        &self,
        entity_id: EntityId,
        types: &[(&str, i64)],
        properties: &JsonValue,
        decision_time: Span,
        transaction_time: Span,
    ) {
        let base_urls: Vec<_> = types.iter().map(|(base_url, _)| *base_url).collect();
        let versions: Vec<_> = types.iter().map(|(_, version)| *version).collect();
        let versioned_urls: Vec<_> = types
            .iter()
            .map(|(base_url, version)| format!("{base_url}v/{version}"))
            .collect();
        self.store
            .as_client()
            .execute(
                "WITH edition AS (
                    INSERT INTO entity_editions (
                        entity_edition_id, properties, archived, provenance, created_by_id
                    ) VALUES (gen_random_uuid(), $4, FALSE, '{}', $2)
                    RETURNING entity_edition_id
                 ), cache AS (
                    INSERT INTO entity_edition_cache (
                        entity_edition_id, direct_types, type_titles, base_urls, versions,
                        versioned_urls
                    )
                    SELECT entity_edition_id, 1, $5::text[], $5::text[], $6::bigint[], $7::text[]
                    FROM edition
                 )
                 INSERT INTO entity_temporal_metadata (
                    web_id, entity_uuid, draft_id, entity_edition_id, decision_time,
                    transaction_time
                 )
                 SELECT $1,
                        $2,
                        $3,
                        entity_edition_id,
                        tstzrange(
                            $8::timestamptz + make_interval(secs => $9::float8),
                            $8::timestamptz + make_interval(secs => $10::float8),
                            '[)'
                        ),
                        tstzrange(
                            $8::timestamptz + make_interval(secs => $11::float8),
                            $8::timestamptz + make_interval(secs => $12::float8),
                            '[)'
                        )
                 FROM edition",
                &[
                    &entity_id.web_id,
                    &entity_id.entity_uuid,
                    &entity_id.draft_id,
                    properties,
                    &base_urls,
                    &versions,
                    &versioned_urls,
                    &self.start,
                    &decision_time.from,
                    &decision_time.until,
                    &transaction_time.from,
                    &transaction_time.until,
                ],
            )
            .await
            .expect("could not insert the edition");
    }

    /// Inserts a live webhook subscription that has had `properties` since before the test.
    async fn subscription(&self, properties: &JsonValue) -> EntityUuid {
        let entity_id = self.entity(false).await;
        self.subscription_edition(entity_id, properties, since(-10.0))
            .await;
        entity_id.entity_uuid
    }

    /// Inserts an enabled webhook subscription with the rows that a patch through the store
    /// leaves five seconds before the test: the first edition as it was recorded, the same
    /// edition with its decision time closed, and the edition that replaced it.
    async fn rewritten_subscription(&self) -> EntityUuid {
        let entity_id = self.entity(false).await;
        for (decision_time, transaction_time) in [
            (since(-10.0), between(-10.0, -5.0)),
            (between(-10.0, -5.0), since(-5.0)),
            (since(-5.0), since(-5.0)),
        ] {
            self.edition(
                entity_id,
                &[(WEBHOOK_SUBSCRIPTION, 1), (GRAPH_SUBSCRIPTION, 1)],
                &enabled(None),
                decision_time,
                transaction_time,
            )
            .await;
        }
        entity_id.entity_uuid
    }

    async fn subscription_edition(&self, entity_id: EntityId, properties: &JsonValue, time: Span) {
        self.edition(
            entity_id,
            &[(WEBHOOK_SUBSCRIPTION, 1), (GRAPH_SUBSCRIPTION, 1)],
            properties,
            time,
            time,
        )
        .await;
    }

    /// Names `author` as the actor that wrote the edition of `entity_id` whose transaction time
    /// starts `from` seconds after the start of the test.
    async fn author(&self, entity_id: EntityId, from: f64, author: ActorEntityUuid) {
        let editions = self
            .store
            .as_client()
            .execute(
                "UPDATE entity_editions
                 SET created_by_id = $1
                 WHERE entity_edition_id IN (
                     SELECT entity_edition_id
                     FROM entity_temporal_metadata
                     WHERE entity_uuid = $2
                       AND draft_id IS NOT DISTINCT FROM $3
                       AND lower(transaction_time)
                           = $4::timestamptz + make_interval(secs => $5::float8)
                 )",
                &[
                    &author,
                    &entity_id.entity_uuid,
                    &entity_id.draft_id,
                    &self.start,
                    &from,
                ],
            )
            .await
            .expect("could not set the author of the edition");
        assert_eq!(editions, 1, "one edition should start at {from}");
    }

    /// Records a change that `actor_id` made to `entity_id` at the start of the test.
    async fn change(
        &self,
        change_kind: EntityChangeKind,
        entity_id: EntityId,
        actor_id: ActorEntityUuid,
    ) -> TransactionId {
        self.change_at(change_kind, entity_id, actor_id, 0.0).await
    }

    /// Records a change that `actor_id` made to `entity_id` `at` seconds after the start of the
    /// test.
    async fn change_at(
        &self,
        change_kind: EntityChangeKind,
        entity_id: EntityId,
        actor_id: ActorEntityUuid,
        at: f64,
    ) -> TransactionId {
        self.store
            .as_client()
            .query_one(
                "WITH time AS (
                    SELECT $6::timestamptz + make_interval(secs => $7::float8) AS time
                 )
                 INSERT INTO entity_outbox (
                    ordinal, change_kind, actor_id, web_id, entity_uuid, draft_id,
                    transaction_time, decision_time
                 )
                 SELECT 0, $1, $2, $3, $4, $5, time, time
                 FROM time
                 RETURNING transaction_id",
                &[
                    &change_kind,
                    &actor_id,
                    &entity_id.web_id,
                    &entity_id.entity_uuid,
                    &entity_id.draft_id,
                    &self.start,
                    &at,
                ],
            )
            .await
            .expect("could not record the outbox event")
            .get(0)
    }

    /// Records an update that `actor_id` made to `entity_id` with the earliest decision time the
    /// database knows.
    async fn change_at_the_earliest_time(&self, entity_id: EntityId, actor_id: ActorEntityUuid) {
        self.store
            .as_client()
            .execute(
                "INSERT INTO entity_outbox (
                    ordinal, change_kind, actor_id, web_id, entity_uuid, draft_id,
                    transaction_time, decision_time
                 ) VALUES (0, 'updated', $1, $2, $3, NULL, $4, '4714-11-24 00:00:00+00 BC')",
                &[
                    &actor_id,
                    &entity_id.web_id,
                    &entity_id.entity_uuid,
                    &self.start,
                ],
            )
            .await
            .expect("could not record the outbox event");
    }

    /// Reads the events of the web with their matches until `events` of them have appeared.
    async fn matches(&self, events: usize) -> Vec<EntityOutboxMatch> {
        let deadline = Instant::now() + VISIBILITY_TIMEOUT;
        loop {
            let matches: Vec<_> = self
                .store
                .entity_outbox_matches_after(None, NonZero::<u32>::MAX)
                .try_filter(|matched| future::ready(matched.event.entity_id.web_id == self.web_id))
                .try_collect()
                .await
                .expect("could not read the entity outbox");
            if matches.len() >= events {
                return matches;
            }
            assert!(
                Instant::now() < deadline,
                "the outbox yielded only {matches:?} of {events} events within \
                 {VISIBILITY_TIMEOUT:?}"
            );
            sleep(Duration::from_millis(50)).await;
        }
    }
}

fn subscription_properties(status: &str, filter: Option<JsonValue>) -> JsonValue {
    let mut properties = serde_json::Map::from_iter([(STATUS.to_owned(), json!(status))]);
    properties.extend(filter.map(|filter| (FILTER.to_owned(), filter)));
    JsonValue::Object(properties)
}

fn enabled(filter: Option<JsonValue>) -> JsonValue {
    subscription_properties("enabled", filter)
}

/// The labels of the subscriptions `matched` lists, in ascending order.
fn labels<'label>(
    matched: &EntityOutboxMatch,
    labels: &HashMap<EntityUuid, &'label str>,
) -> Vec<&'label str> {
    let mut matched: Vec<_> = matched
        .subscriptions
        .iter()
        .map(|subscription| {
            labels
                .get(&subscription.entity_uuid)
                .copied()
                .unwrap_or("unknown")
        })
        .collect();
    matched.sort_unstable();
    matched
}

/// Runs `test` with a web of its own and deletes what the test wrote for it afterwards, whether
/// the test passed or not.
async fn with_web(test: impl AsyncFnOnce(WebId)) {
    let web_id = WebId::new(Uuid::now_v7());
    let database = DatabaseTestWrapper::new().await;
    let client = database.connection.as_client();
    client
        .execute("INSERT INTO web (id) VALUES ($1)", &[&web_id])
        .await
        .expect("could not insert the web");

    let outcome = AssertUnwindSafe(test(web_id)).catch_unwind().await;

    for statement in [
        "DELETE FROM entity_outbox WHERE web_id = $1",
        "WITH removed AS (
            DELETE FROM entity_temporal_metadata WHERE web_id = $1 RETURNING entity_edition_id
         )
         DELETE FROM entity_editions
         WHERE entity_edition_id IN (SELECT entity_edition_id FROM removed)",
        "DELETE FROM entity_drafts WHERE web_id = $1",
        "DELETE FROM entity_ids WHERE web_id = $1",
        "DELETE FROM principal WHERE id = $1 AND principal_type = 'web'",
    ] {
        client
            .execute(statement, &[&web_id])
            .await
            .expect("could not delete what the test wrote");
    }

    if let Err(panic) = outcome {
        resume_unwind(panic);
    }
}

/// Filters with a label and whether they match a change that `actor` made as an update to an
/// employee at version 1, which inherits from a person at version 2.
fn filter_cases(
    actor: ActorEntityUuid,
    other_actor: ActorEntityUuid,
) -> Vec<(&'static str, Option<JsonValue>, bool)> {
    let person_v1 = format!("{PERSON}v/1");
    let person_v2 = format!("{PERSON}v/2");
    let employee_v1 = format!("{EMPLOYEE}v/1");
    let company_v1 = format!("{COMPANY}v/1");
    vec![
        ("no filter", None, true),
        ("empty filter", Some(json!({})), true),
        (
            "operation",
            Some(json!({ OPERATION: ["create", "update"] })),
            true,
        ),
        (
            "other operation",
            Some(json!({ OPERATION: ["archive"] })),
            false,
        ),
        (
            "actor",
            Some(json!({ ACTOR_ID: [actor.to_string()] })),
            true,
        ),
        (
            "actor in upper case",
            Some(json!({ ACTOR_ID: [actor.to_string().to_uppercase()] })),
            true,
        ),
        (
            "other actor",
            Some(json!({ ACTOR_ID: [other_actor.to_string()] })),
            false,
        ),
        (
            "inherited type at any version",
            Some(json!({ ENTITY_TYPE_BASE_URL: [PERSON] })),
            true,
        ),
        (
            "other type",
            Some(json!({ ENTITY_TYPE_BASE_URL: [COMPANY] })),
            false,
        ),
        (
            "type at its version",
            Some(json!({ ENTITY_TYPE_URL: [person_v2] })),
            true,
        ),
        (
            "type at another version",
            Some(json!({ ENTITY_TYPE_URL: [person_v1] })),
            false,
        ),
        (
            "two fields, one misses",
            Some(json!({ OPERATION: ["update"], ACTOR_ID: [other_actor.to_string()] })),
            false,
        ),
        (
            "both type lists, each by another type",
            Some(json!({ ENTITY_TYPE_BASE_URL: [PERSON], ENTITY_TYPE_URL: [employee_v1] })),
            true,
        ),
        (
            "both type lists, one misses",
            Some(json!({ ENTITY_TYPE_BASE_URL: [PERSON], ENTITY_TYPE_URL: [company_v1] })),
            false,
        ),
        (
            "empty operation list",
            Some(json!({ OPERATION: [] })),
            false,
        ),
        (
            "empty type list",
            Some(json!({ ENTITY_TYPE_BASE_URL: [] })),
            false,
        ),
        ("filter is not an object", Some(json!("update")), false),
        (
            "operation is not a list",
            Some(json!({ OPERATION: "update" })),
            false,
        ),
        (
            "actor is not a list",
            Some(json!({ ACTOR_ID: actor.to_string() })),
            false,
        ),
        (
            "type is not a list",
            Some(json!({ ENTITY_TYPE_BASE_URL: PERSON })),
            false,
        ),
        (
            "versioned type is not a list",
            Some(json!({ ENTITY_TYPE_URL: person_v2 })),
            false,
        ),
        ("field is null", Some(json!({ OPERATION: null })), false),
    ]
}

#[tokio::test]
async fn filter_fields_limit_the_matching_subscriptions() {
    with_web(async |web_id| {
        let database = DatabaseTestWrapper::new().await;
        let seed = Seed {
            store: &database.connection,
            web_id,
            start: Timestamp::now().remove_nanosecond(),
        };
        let actor = ActorEntityUuid::new(Uuid::now_v7());
        let other_actor = ActorEntityUuid::new(Uuid::now_v7());
        let changed = seed.entity(false).await;
        seed.edition(
            changed,
            &[(EMPLOYEE, 1), (PERSON, 2)],
            &json!({}),
            since(-10.0),
            since(-10.0),
        )
        .await;

        let mut subscriptions = HashMap::new();
        let mut expected = Vec::new();
        for (label, filter, matches) in filter_cases(actor, other_actor) {
            subscriptions.insert(seed.subscription(&enabled(filter)).await, label);
            if matches {
                expected.push(label);
            }
        }
        expected.sort_unstable();
        seed.change(EntityChangeKind::Updated, changed, actor).await;

        let matches = seed.matches(1).await;
        assert_eq!(matches.len(), 1);
        assert_eq!(labels(&matches[0], &subscriptions), expected);
    })
    .await;
}

/// The name the subscription types give to `change_kind`.
///
/// The query maps the kinds to these names in SQL, where a kind that is added later would match
/// no filter without a warning. The match makes that addition fail to compile here.
const fn operation(change_kind: EntityChangeKind) -> &'static str {
    match change_kind {
        EntityChangeKind::Created => "create",
        EntityChangeKind::Updated => "update",
        EntityChangeKind::Archived => "archive",
        EntityChangeKind::Unarchived => "unarchive",
        EntityChangeKind::Purged | EntityChangeKind::Erased => "delete",
    }
}

#[tokio::test]
async fn operations_are_named_as_the_subscription_types_name_them() {
    with_web(async |web_id| {
        let database = DatabaseTestWrapper::new().await;
        let seed = Seed {
            store: &database.connection,
            web_id,
            start: Timestamp::now().remove_nanosecond(),
        };
        let actor = ActorEntityUuid::new(Uuid::now_v7());
        let changed = seed.entity(false).await;
        let operations = [
            EntityChangeKind::Created,
            EntityChangeKind::Updated,
            EntityChangeKind::Archived,
            EntityChangeKind::Unarchived,
            EntityChangeKind::Purged,
            EntityChangeKind::Erased,
        ]
        .map(|change_kind| (change_kind, operation(change_kind)));

        let mut subscriptions = HashMap::new();
        for (_, operation) in operations {
            // A purge and an erasure share a name.
            if subscriptions.values().any(|&named| named == operation) {
                continue;
            }
            let filter = json!({ OPERATION: [operation] });
            subscriptions.insert(seed.subscription(&enabled(Some(filter))).await, operation);
        }
        for (change_kind, _) in operations {
            seed.change(change_kind, changed, actor).await;
        }

        let page = seed.matches(operations.len()).await;
        let matched: Vec<_> = page
            .iter()
            .map(|matched| (matched.event.change_kind, labels(matched, &subscriptions)))
            .collect();
        let expected: Vec<_> = operations
            .into_iter()
            .map(|(change_kind, operation)| (change_kind, vec![operation]))
            .collect();
        assert_eq!(matched, expected);
    })
    .await;
}

#[tokio::test]
async fn subscription_is_read_as_it_was_when_the_change_was_made() {
    with_web(async |web_id| {
        with_web(async |other_web_id| {
            let database = DatabaseTestWrapper::new().await;
            let seed = Seed {
                store: &database.connection,
                web_id,
                start: Timestamp::now().remove_nanosecond(),
            };
            let other_web = Seed {
                store: seed.store,
                web_id: other_web_id,
                start: seed.start,
            };
            let disabled = subscription_properties("disabled", None);
            let mut subscriptions = HashMap::new();

            subscriptions.insert(seed.subscription(&enabled(None)).await, "enabled");
            subscriptions.insert(seed.subscription(&disabled).await, "disabled");
            subscriptions.insert(
                other_web.subscription(&enabled(None)).await,
                "in another web",
            );

            let disabled_later = seed.entity(false).await;
            seed.subscription_edition(disabled_later, &enabled(None), between(-10.0, 10.0))
                .await;
            seed.subscription_edition(disabled_later, &disabled, since(10.0))
                .await;
            subscriptions.insert(disabled_later.entity_uuid, "disabled after the change");

            let disabled_before = seed.entity(false).await;
            seed.subscription_edition(disabled_before, &enabled(None), between(-10.0, -5.0))
                .await;
            seed.subscription_edition(disabled_before, &disabled, since(-5.0))
                .await;
            subscriptions.insert(disabled_before.entity_uuid, "disabled before the change");

            let created_later = seed.entity(false).await;
            seed.subscription_edition(created_later, &enabled(None), since(10.0))
                .await;
            subscriptions.insert(created_later.entity_uuid, "created after the change");

            let draft = seed.entity(true).await;
            seed.subscription_edition(draft, &enabled(None), since(-10.0))
                .await;
            subscriptions.insert(draft.entity_uuid, "draft");

            let archived = seed.subscription(&enabled(None)).await;
            seed.store
                .as_client()
                .execute(
                    "UPDATE entity_editions
                     SET archived = TRUE
                     WHERE entity_edition_id IN (
                         SELECT entity_edition_id
                         FROM entity_temporal_metadata
                         WHERE entity_uuid = $1
                     )",
                    &[&archived],
                )
                .await
                .expect("could not archive the subscription");
            subscriptions.insert(archived, "archived");

            let not_a_subscription = seed.entity(false).await;
            seed.edition(
                not_a_subscription,
                &[(PERSON, 1)],
                &enabled(None),
                since(-10.0),
                since(-10.0),
            )
            .await;
            subscriptions.insert(not_a_subscription.entity_uuid, "not a subscription");

            subscriptions.insert(
                seed.rewritten_subscription().await,
                "rewritten before the change",
            );

            let actor = ActorEntityUuid::new(Uuid::now_v7());
            let changed = seed.entity(false).await;
            seed.change(EntityChangeKind::Updated, changed, actor).await;
            // An earlier change in the other web is read on the same page, so the page spans the
            // time in which the rewritten subscription had its first edition.
            let changed_elsewhere = other_web.entity(false).await;
            other_web
                .change_at(EntityChangeKind::Updated, changed_elsewhere, actor, -7.0)
                .await;

            let matches = seed.matches(1).await;
            assert_eq!(matches.len(), 1);
            assert_eq!(
                labels(&matches[0], &subscriptions),
                [
                    "disabled after the change",
                    "enabled",
                    "rewritten before the change"
                ]
            );
            let matches_elsewhere = other_web.matches(1).await;
            assert_eq!(matches_elsewhere.len(), 1);
            assert_eq!(
                labels(&matches_elsewhere[0], &subscriptions),
                ["in another web"]
            );
        })
        .await;
    })
    .await;
}

#[tokio::test]
async fn type_filter_reads_the_edition_the_change_left() {
    with_web(async |web_id| {
        let database = DatabaseTestWrapper::new().await;
        let seed = Seed {
            store: &database.connection,
            web_id,
            start: Timestamp::now().remove_nanosecond(),
        };
        let actor = ActorEntityUuid::new(Uuid::now_v7());
        let by_type = json!({ ENTITY_TYPE_BASE_URL: [PERSON] });
        let subscriptions = HashMap::from([
            (seed.subscription(&enabled(None)).await, "every change"),
            (seed.subscription(&enabled(Some(by_type))).await, "by type"),
        ]);

        // Archiving ends the edition at the decision time of the change.
        let archived = seed.entity(false).await;
        seed.edition(
            archived,
            &[(PERSON, 1)],
            &json!({}),
            between(-10.0, 0.0),
            since(0.0),
        )
        .await;
        seed.change(EntityChangeKind::Archived, archived, actor)
            .await;

        // The live edition of a draft's entity has another type than the draft, and is the
        // later of the two.
        let draft = seed.entity(true).await;
        seed.edition(
            draft,
            &[(PERSON, 1)],
            &json!({}),
            since(-10.0),
            since(-10.0),
        )
        .await;
        seed.edition(
            EntityId {
                draft_id: None,
                ..draft
            },
            &[(COMPANY, 1)],
            &json!({}),
            since(-5.0),
            since(-5.0),
        )
        .await;
        seed.change(EntityChangeKind::Updated, draft, actor).await;

        // A correction that is recorded after the change gives the entity another type from a
        // decision time before the change on.
        let corrected = seed.entity(false).await;
        for (types, decision_time, transaction_time) in [
            (PERSON, since(-10.0), between(-10.0, 5.0)),
            (PERSON, between(-10.0, -9.0), since(5.0)),
            (COMPANY, since(-9.0), since(5.0)),
        ] {
            seed.edition(
                corrected,
                &[(types, 1)],
                &json!({}),
                decision_time,
                transaction_time,
            )
            .await;
        }
        seed.change(EntityChangeKind::Updated, corrected, actor)
            .await;

        // Purging deletes every edition.
        let purged = seed.entity(false).await;
        seed.change(EntityChangeKind::Purged, purged, actor).await;

        // No time lies before the earliest one the database knows. The entity has an edition, so
        // that the database has a row to compare with that time.
        let ancient = seed.entity(false).await;
        seed.edition(
            ancient,
            &[(PERSON, 1)],
            &json!({}),
            since(-10.0),
            since(-10.0),
        )
        .await;
        seed.change_at_the_earliest_time(ancient, actor).await;

        let page = seed.matches(5).await;
        let matched: Vec<_> = page
            .iter()
            .map(|matched| (matched.event.change_kind, labels(matched, &subscriptions)))
            .collect();
        assert_eq!(
            matched,
            [
                (EntityChangeKind::Archived, vec!["by type", "every change"]),
                (EntityChangeKind::Updated, vec!["by type", "every change"]),
                (EntityChangeKind::Updated, vec!["by type", "every change"]),
                (EntityChangeKind::Purged, vec!["every change"]),
                (EntityChangeKind::Updated, vec!["every change"]),
            ]
        );
    })
    .await;
}

#[tokio::test]
async fn subscription_names_everyone_who_wrote_it_up_to_the_matched_edition() {
    with_web(async |web_id| {
        let database = DatabaseTestWrapper::new().await;
        let seed = Seed {
            store: &database.connection,
            web_id,
            start: Timestamp::now().remove_nanosecond(),
        };
        let [creator, editor, drafter, later_drafter, later_editor] =
            [(); 5].map(|()| ActorEntityUuid::new(Uuid::now_v7()));

        // The change is made while the second of three live editions is in effect.
        let subscription = seed.entity(false).await;
        for (time, author) in [
            (between(-10.0, -5.0), creator),
            (between(-5.0, 10.0), editor),
            (since(10.0), later_editor),
        ] {
            seed.subscription_edition(subscription, &enabled(None), time)
                .await;
            seed.author(subscription, time.from, author).await;
        }

        // A draft counts if it was written before the edition in effect.
        for (from, author) in [(-7.0, drafter), (-3.0, later_drafter)] {
            let draft = EntityId {
                draft_id: Some(DraftId::new(Uuid::now_v7())),
                ..subscription
            };
            seed.store
                .as_client()
                .execute(
                    "INSERT INTO entity_drafts (web_id, entity_uuid, draft_id)
                     VALUES ($1, $2, $3)",
                    &[&draft.web_id, &draft.entity_uuid, &draft.draft_id],
                )
                .await
                .expect("could not insert the draft");
            seed.subscription_edition(draft, &enabled(None), since(from))
                .await;
            seed.author(draft, from, author).await;
        }

        let entity = seed.entity(false).await;
        seed.change(EntityChangeKind::Created, entity, creator)
            .await;
        let matches = seed.matches(1).await;

        let mut expected = vec![creator, editor, drafter];
        expected.sort_unstable_by_key(|&author| Uuid::from(author));
        let authors: Vec<_> = matches
            .iter()
            .flat_map(|matched| &matched.subscriptions)
            .map(|subscription| subscription.author_ids.clone())
            .collect();
        assert_eq!(authors, [expected]);
    })
    .await;
}

#[tokio::test]
async fn match_limit_counts_events() {
    with_web(async |web_id| {
        let database = DatabaseTestWrapper::new().await;
        let seed = Seed {
            store: &database.connection,
            web_id,
            start: Timestamp::now().remove_nanosecond(),
        };
        let actor = ActorEntityUuid::new(Uuid::now_v7());
        let mut subscriptions = [
            seed.subscription(&enabled(None)).await,
            seed.subscription(&enabled(None)).await,
        ];
        subscriptions.sort_unstable_by_key(|&subscription| Uuid::from(subscription));
        let first = seed.entity(false).await;
        let second = seed.entity(false).await;
        let first_transaction = seed.change(EntityChangeKind::Created, first, actor).await;
        seed.change(EntityChangeKind::Created, second, actor).await;
        seed.matches(2).await;

        let page: Vec<_> = seed
            .store
            .entity_outbox_matches_after(
                Some(EntityOutboxCursor {
                    transaction_id: TransactionId::new(first_transaction.get() - 1),
                    ordinal: i32::MAX,
                }),
                NonZero::<u32>::MIN,
            )
            .try_collect()
            .await
            .expect("could not read the entity outbox");

        // The seeded editions name their entity as their author.
        let expected = subscriptions.map(|entity_uuid| MatchedSubscription {
            entity_uuid,
            author_ids: vec![ActorEntityUuid::new(Uuid::from(entity_uuid))],
            entity_type_base_urls: [WEBHOOK_SUBSCRIPTION, GRAPH_SUBSCRIPTION]
                .map(|base_url| {
                    BaseUrl::new(base_url.to_owned()).expect("the base URL should be valid")
                })
                .to_vec(),
            properties: serde_json::from_value(enabled(None))
                .expect("the properties should be a property object"),
        });
        assert_eq!(page.len(), 1);
        assert_eq!(page[0].event.entity_id, first);
        assert_eq!(page[0].subscriptions, expected);
    })
    .await;
}
