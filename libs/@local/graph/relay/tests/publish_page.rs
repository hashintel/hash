//! Tests for publishing the entity outbox.
//!
//! The relay only reads events of finished transactions, so these tests commit what they write.
//! Other test binaries commit to the same outbox, so a test records its events under a web id of
//! its own, lets its publisher ignore every other event, and deletes its events and its cursor
//! when it ends, whether it passed or not.

use core::{future, num::NonZero, panic::AssertUnwindSafe, time::Duration};
use std::{collections::HashSet, panic::resume_unwind, sync::Mutex};

use error_stack::Report;
use futures::{FutureExt as _, TryStreamExt as _};
use hash_crypto::Secret;
use hash_graph_authorization::policies::store::{
    CreateWebParameter, PolicyStore as _, PrincipalStore as _,
};
use hash_graph_postgres_store::{
    Environment, load_env,
    store::{
        AsClient, DatabaseConnectionInfo, DatabasePoolConfig, DatabaseType, EntityChangeKind,
        EntityOutboxCursor, EntityOutboxEvent, EntityOutboxMatch, PostgresStorePool,
        PostgresStoreSettings, TransactionId,
    },
};
use hash_graph_relay::{PublishError, Publisher, RelayConfig, RelayError, publish_page, run};
use hash_graph_store::pool::StorePool;
use hash_graph_temporal_versioning::Timestamp;
use pretty_assertions::assert_eq;
use tokio::{
    sync::Notify,
    time::{Instant, sleep, timeout},
};
use tokio_postgres::GenericClient as _;
use type_system::{
    knowledge::entity::{EntityId, id::EntityUuid},
    principal::{
        actor::{ActorEntityUuid, ActorId},
        actor_group::WebId,
    },
};
use uuid::Uuid;

type Store = <PostgresStorePool as StorePool>::Store<'static>;

/// How long a test waits for its committed events to pass the oldest running transaction.
const VISIBILITY_TIMEOUT: Duration = Duration::from_secs(60);

async fn connect() -> (PostgresStorePool, Store) {
    load_env(Environment::Test);
    let variable =
        |name: &str, default: &str| std::env::var(name).unwrap_or_else(|_| default.to_owned());
    let pool = PostgresStorePool::new(
        &DatabaseConnectionInfo::new(
            DatabaseType::Postgres,
            variable("HASH_GRAPH_PG_USER", "graph"),
            Secret::from_string(variable("HASH_GRAPH_PG_PASSWORD", "graph")),
            variable("HASH_GRAPH_PG_HOST", "localhost"),
            variable("HASH_GRAPH_PG_PORT", "5432")
                .parse()
                .expect("could not parse the port"),
            variable("HASH_GRAPH_PG_DATABASE", "graph"),
        ),
        &DatabasePoolConfig::default(),
        PostgresStoreSettings::default(),
    )
    .expect("could not build the connection pool");
    let store = pool
        .acquire_owned(None)
        .await
        .expect("could not acquire a database connection");
    (pool, store)
}

/// Publishes the events of one web and ignores all others.
struct Recorder {
    web_id: WebId,
    fail_on: Mutex<Option<EntityId>>,
    published: Mutex<Vec<EntityOutboxEvent>>,
}

impl Recorder {
    fn published(&self) -> Vec<EntityOutboxEvent> {
        self.published
            .lock()
            .expect("the recorder should not be poisoned")
            .clone()
    }

    fn fail_on(&self, entity_id: Option<EntityId>) {
        *self
            .fail_on
            .lock()
            .expect("the recorder should not be poisoned") = entity_id;
    }
}

impl Recorder {
    fn record(&self, event: &EntityOutboxEvent) -> Result<(), Report<PublishError>> {
        if event.entity_id.web_id != self.web_id {
            return Ok(());
        }
        let fail_on = *self
            .fail_on
            .lock()
            .expect("the recorder should not be poisoned");
        if fail_on == Some(event.entity_id) {
            return Err(Report::new(PublishError));
        }
        self.published
            .lock()
            .expect("the recorder should not be poisoned")
            .push(*event);
        Ok(())
    }
}

impl Publisher for Recorder {
    fn publish(
        &self,
        matched: &EntityOutboxMatch,
    ) -> impl Future<Output = Result<(), Report<PublishError>>> + Send {
        future::ready(self.record(&matched.event))
    }
}

/// Publishes the first event of one web and never finishes the second, which it reports through
/// `stuck`.
struct StuckPublisher {
    web_id: WebId,
    published: Mutex<Vec<EntityOutboxEvent>>,
    stuck: Notify,
}

impl Publisher for StuckPublisher {
    async fn publish(&self, matched: &EntityOutboxMatch) -> Result<(), Report<PublishError>> {
        let event = &matched.event;
        if event.entity_id.web_id != self.web_id {
            return Ok(());
        }
        let first = {
            let mut published = self
                .published
                .lock()
                .expect("the publisher should not be poisoned");
            published.is_empty().then(|| published.push(*event))
        };
        if first.is_none() {
            self.stuck.notify_one();
            future::pending::<()>().await;
        }
        Ok(())
    }
}

/// Commits three events of `web_id` in one transaction and returns them as the outbox yields
/// them.
async fn commit_events(store: &mut Store, web_id: WebId) -> [EntityOutboxEvent; 3] {
    let transaction = store
        .transaction()
        .await
        .expect("could not begin the transaction");
    let mut events = Vec::new();
    for ordinal in 0..3 {
        let change_kind = EntityChangeKind::Created;
        let actor_id = ActorEntityUuid::new(Uuid::now_v7());
        let entity_id = EntityId {
            web_id,
            entity_uuid: EntityUuid::new(Uuid::now_v7()),
            draft_id: None,
        };
        let transaction_time = Timestamp::now().remove_nanosecond();
        let decision_time = Timestamp::UNIX_EPOCH;
        let transaction_id: TransactionId = transaction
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
        events.push(EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                transaction_id,
                ordinal,
            },
            change_kind,
            actor_id,
            entity_id,
            transaction_time,
            decision_time,
        });
    }
    transaction
        .commit()
        .await
        .expect("could not commit the transaction");
    events
        .try_into()
        .expect("the loop should have recorded three events")
}

/// Runs `test` with a relay name and a web id of its own, and deletes the cursor and the events
/// recorded under them afterwards, also when `test` panics.
async fn with_relay(test: impl AsyncFnOnce(&mut Store, &str, WebId)) {
    let (_pool, mut store) = connect().await;
    let relay = Uuid::now_v7().to_string();
    let web_id = WebId::new(Uuid::now_v7());
    let outcome = AssertUnwindSafe(test(&mut store, &relay, web_id))
        .catch_unwind()
        .await;

    let (_cleanup_pool, cleanup) = connect().await;
    cleanup
        .as_client()
        .execute("DELETE FROM entity_outbox WHERE web_id = $1", &[&web_id])
        .await
        .expect("could not delete the test's outbox events");
    cleanup
        .as_client()
        .execute(
            "DELETE FROM entity_outbox_cursor WHERE relay = $1",
            &[&relay],
        )
        .await
        .expect("could not delete the test's cursor");

    if let Err(panic) = outcome {
        resume_unwind(panic);
    }
}

/// Stores the cursor directly before the transaction of `event`, so the relay starts there
/// instead of at the start of the outbox.
async fn start_before(store: &Store, relay: &str, event: &EntityOutboxEvent) {
    store
        .store_entity_outbox_cursor(
            relay,
            EntityOutboxCursor {
                transaction_id: TransactionId::new(event.cursor.transaction_id.get() - 1),
                ordinal: i32::MAX,
            },
        )
        .await
        .expect("could not store the cursor");
}

/// Publishes pages until `done` holds for the outcome of one, and returns that outcome.
async fn publish_until(
    store: &Store,
    recorder: &Recorder,
    relay: &str,
    done: impl Fn(&Result<usize, Report<RelayError>>) -> bool,
) -> Result<usize, Report<RelayError>> {
    let deadline = Instant::now() + VISIBILITY_TIMEOUT;
    loop {
        let outcome = publish_page(store, recorder, relay, NonZero::<u32>::MAX).await;
        if done(&outcome) {
            return outcome;
        }
        assert!(
            Instant::now() < deadline,
            "the relay did not get there within {VISIBILITY_TIMEOUT:?}, its last page ended with \
             {outcome:?} and it had published {:?}",
            recorder.published()
        );
        sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn publishes_in_cursor_order_and_stores_the_cursor() {
    with_relay(async |store, relay, web_id| {
        let events = commit_events(store, web_id).await;
        start_before(store, relay, &events[0]).await;
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(None),
            published: Mutex::new(Vec::new()),
        };

        publish_until(store, &recorder, relay, |_| recorder.published().len() == 3)
            .await
            .expect("could not publish the outbox");

        assert_eq!(recorder.published(), events);
        let cursor = store
            .entity_outbox_cursor(relay)
            .await
            .expect("could not read the cursor")
            .expect("the relay should have stored a cursor");
        assert!(cursor >= events[2].cursor);
    })
    .await;
}

#[tokio::test]
async fn failed_publication_keeps_the_cursor_before_the_failed_event() {
    with_relay(async |store, relay, web_id| {
        let events = commit_events(store, web_id).await;
        start_before(store, relay, &events[0]).await;
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(Some(events[1].entity_id)),
            published: Mutex::new(Vec::new()),
        };

        let failure = publish_until(store, &recorder, relay, Result::is_err)
            .await
            .expect_err("the page with the failing event should fail");
        assert_eq!(*failure.current_context(), RelayError::Publish);
        assert_eq!(recorder.published(), events[..1]);
        assert_eq!(
            store
                .entity_outbox_cursor(relay)
                .await
                .expect("could not read the cursor"),
            Some(events[0].cursor)
        );

        recorder.fail_on(None);
        publish_until(store, &recorder, relay, |_| recorder.published().len() == 3)
            .await
            .expect("could not publish the outbox");
        assert_eq!(recorder.published(), events);
    })
    .await;
}

/// Whether a connection other than the one that ran the relay can take the lock of `relay`.
async fn lock_is_free(relay: &str) -> bool {
    let (_pool, contender) = connect().await;
    contender
        .try_lock_entity_outbox_relay(relay)
        .await
        .expect("could not request the relay lock")
}

#[tokio::test]
async fn run_publishes_nothing_once_it_is_shut_down_and_releases_the_lock() {
    with_relay(async |store, relay, web_id| {
        let events = commit_events(store, web_id).await;
        start_before(store, relay, &events[0]).await;
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(None),
            published: Mutex::new(Vec::new()),
        };
        // The events are visible before the relay starts, so that it has a page to stop in.
        publish_until(
            store,
            &recorder,
            relay,
            |outcome| matches!(outcome, Ok(count) if *count > 0),
        )
        .await
        .expect("could not publish the page");
        assert_eq!(recorder.published(), events);
        start_before(store, relay, &events[0]).await;

        let config = RelayConfig {
            name: relay.to_owned(),
            page_size: NonZero::<u32>::MAX,
            poll_interval: Duration::from_millis(50),
        };
        timeout(
            VISIBILITY_TIMEOUT,
            run(store, &recorder, &config, future::ready(())),
        )
        .await
        .expect("the relay should stop once it is shut down")
        .expect("could not run the relay");

        assert_eq!(recorder.published(), events);
        assert!(lock_is_free(relay).await);
    })
    .await;
}

#[tokio::test]
async fn shutdown_interrupts_a_publication_and_keeps_the_cursor_before_it() {
    with_relay(async |store, relay, web_id| {
        let events = commit_events(store, web_id).await;
        start_before(store, relay, &events[0]).await;
        // The events are visible before the relay starts, so that its first page holds them.
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(None),
            published: Mutex::new(Vec::new()),
        };
        publish_until(
            store,
            &recorder,
            relay,
            |outcome| matches!(outcome, Ok(count) if *count > 0),
        )
        .await
        .expect("could not publish the page");
        start_before(store, relay, &events[0]).await;

        let publisher = StuckPublisher {
            web_id,
            published: Mutex::new(Vec::new()),
            stuck: Notify::new(),
        };
        let config = RelayConfig {
            name: relay.to_owned(),
            page_size: NonZero::<u32>::MAX,
            poll_interval: Duration::from_millis(50),
        };
        timeout(
            VISIBILITY_TIMEOUT,
            run(store, &publisher, &config, publisher.stuck.notified()),
        )
        .await
        .expect("the relay should stop while a publication is stuck")
        .expect("could not run the relay");

        assert_eq!(
            store
                .entity_outbox_cursor(relay)
                .await
                .expect("could not read the cursor"),
            Some(events[0].cursor)
        );
        assert!(lock_is_free(relay).await);
    })
    .await;
}

#[tokio::test]
async fn run_publishes_nothing_while_another_connection_holds_the_lock() {
    with_relay(async |store, relay, web_id| {
        let events = commit_events(store, web_id).await;
        start_before(store, relay, &events[0]).await;
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(None),
            published: Mutex::new(Vec::new()),
        };
        publish_until(
            store,
            &recorder,
            relay,
            |outcome| matches!(outcome, Ok(count) if *count > 0),
        )
        .await
        .expect("could not publish the page");
        assert_eq!(recorder.published(), events);
        start_before(store, relay, &events[0]).await;

        let (_pool, holder) = connect().await;
        assert!(
            holder
                .try_lock_entity_outbox_relay(relay)
                .await
                .expect("could not request the relay lock")
        );
        let config = RelayConfig {
            name: relay.to_owned(),
            page_size: NonZero::<u32>::MAX,
            poll_interval: Duration::from_millis(20),
        };
        timeout(
            VISIBILITY_TIMEOUT,
            run(store, &recorder, &config, sleep(Duration::from_millis(500))),
        )
        .await
        .expect("the relay should stop once it is shut down")
        .expect("could not run the relay");

        assert_eq!(recorder.published(), events);
        assert!(!lock_is_free(relay).await);
    })
    .await;
}

/// The lock is found again through `pg_locks`, which shows the hash of the relay's name as an
/// unsigned number while the hash itself can be negative.
#[tokio::test]
async fn lock_is_taken_once_whatever_the_sign_of_the_name_hash() {
    let (_pool, store) = connect().await;
    let mut signs = [None, None];
    for index in 0_u32.. {
        let name = format!("{}-{index}", Uuid::now_v7());
        let negative: bool = store
            .as_client()
            .query_one("SELECT hashtext($1) < 0", &[&name])
            .await
            .expect("could not hash the name")
            .get(0);
        signs[usize::from(negative)].get_or_insert(name);
        if signs.iter().all(Option::is_some) {
            break;
        }
    }

    for name in signs.into_iter().flatten() {
        for _ in 0..2 {
            assert!(
                store
                    .try_lock_entity_outbox_relay(&name)
                    .await
                    .expect("could not request the relay lock")
            );
        }
        assert!(
            store
                .unlock_entity_outbox_relay(&name)
                .await
                .expect("could not release the relay lock")
        );
        assert!(lock_is_free(&name).await);
    }
}

#[tokio::test]
async fn run_releases_the_lock_after_a_failed_publication() {
    with_relay(async |store, relay, web_id| {
        let events = commit_events(store, web_id).await;
        start_before(store, relay, &events[0]).await;
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(Some(events[0].entity_id)),
            published: Mutex::new(Vec::new()),
        };
        let config = RelayConfig {
            name: relay.to_owned(),
            page_size: NonZero::<u32>::MAX,
            poll_interval: Duration::from_millis(50),
        };

        let failure = timeout(
            VISIBILITY_TIMEOUT,
            run(store, &recorder, &config, future::pending()),
        )
        .await
        .expect("the relay should stop at the failing event")
        .expect_err("the relay should fail at the failing event");
        assert_eq!(*failure.current_context(), RelayError::Publish);

        assert!(lock_is_free(relay).await);
    })
    .await;
}

#[tokio::test]
async fn run_releases_a_lock_its_connection_already_holds() {
    with_relay(async |store, relay, web_id| {
        // A `run` that is dropped leaves its connection holding the lock.
        assert!(
            store
                .try_lock_entity_outbox_relay(relay)
                .await
                .expect("could not request the relay lock")
        );
        let recorder = Recorder {
            web_id,
            fail_on: Mutex::new(None),
            published: Mutex::new(Vec::new()),
        };
        let config = RelayConfig {
            name: relay.to_owned(),
            page_size: NonZero::<u32>::MIN,
            poll_interval: Duration::from_millis(50),
        };

        timeout(
            VISIBILITY_TIMEOUT,
            run(store, &recorder, &config, future::ready(())),
        )
        .await
        .expect("the relay should stop once it is shut down")
        .expect("could not run the relay");

        assert!(lock_is_free(relay).await);
    })
    .await;
}

/// Records the subscriptions that the events of one web were published with.
struct SubscriptionRecorder {
    web_id: WebId,
    published: Mutex<Vec<Vec<EntityUuid>>>,
}

impl Publisher for SubscriptionRecorder {
    fn publish(
        &self,
        matched: &EntityOutboxMatch,
    ) -> impl Future<Output = Result<(), Report<PublishError>>> + Send {
        if matched.event.entity_id.web_id == self.web_id {
            self.published
                .lock()
                .expect("the recorder should not be poisoned")
                .push(
                    matched
                        .subscriptions
                        .iter()
                        .map(|subscription| subscription.entity_uuid)
                        .collect(),
                );
        }
        future::ready(Ok(()))
    }
}

/// Inserts an enabled webhook subscription without a filter that `created_by_id` created, live on
/// both time axes since the Unix epoch.
async fn insert_subscription(
    store: &impl AsClient,
    web_id: WebId,
    created_by_id: ActorEntityUuid,
) -> EntityUuid {
    let entity_uuid = EntityUuid::new(Uuid::now_v7());
    let base_urls = [
        "https://hash.ai/@h/types/entity-type/webhook-subscription/",
        "https://hash.ai/@h/types/entity-type/graph-subscription/",
    ];
    let versioned_urls = base_urls.map(|base_url| format!("{base_url}v/1"));
    store
        .as_client()
        .execute(
            "WITH entity AS (
                INSERT INTO entity_ids (
                    web_id, entity_uuid, provenance, read_only, created_by_id,
                    created_at_transaction_time, created_at_decision_time
                ) VALUES ($1, $2, '{}', FALSE, $3, 'epoch', 'epoch')
             ), edition AS (
                INSERT INTO entity_editions (
                    entity_edition_id, properties, archived, provenance, created_by_id
                ) VALUES (
                    gen_random_uuid(), jsonb_build_object($6::text, 'enabled'), FALSE, '{}', $3
                )
                RETURNING entity_edition_id
             ), cache AS (
                INSERT INTO entity_edition_cache (
                    entity_edition_id, direct_types, type_titles, base_urls, versions,
                    versioned_urls
                )
                SELECT entity_edition_id, 1, $4::text[], $4::text[], ARRAY[1, 1]::bigint[],
                       $5::text[]
                FROM edition
             )
             INSERT INTO entity_temporal_metadata (
                web_id, entity_uuid, draft_id, entity_edition_id, decision_time, transaction_time
             )
             SELECT $1, $2, NULL, entity_edition_id, tstzrange('epoch', NULL, '[)'),
                    tstzrange('epoch', NULL, '[)')
             FROM edition",
            &[
                &web_id,
                &entity_uuid,
                &created_by_id,
                &base_urls.as_slice(),
                &versioned_urls.as_slice(),
                &"https://hash.ai/@h/types/property-type/subscription-status/",
            ],
        )
        .await
        .expect("could not insert the subscription");
    entity_uuid
}

/// Nothing of this test is committed. The relay only reads events of finished transactions, so
/// the event is recorded under one of the first transaction ids of the database cluster, which
/// every snapshot has passed, and the transaction is rolled back when the test ends.
#[tokio::test]
async fn subscription_is_published_only_if_its_creator_may_view_the_entity() {
    let (_pool, mut store) = connect().await;
    let mut transaction = store
        .transaction()
        .await
        .expect("could not begin the transaction");
    transaction
        .seed_system_policies()
        .await
        .expect("could not seed the system policies");
    let system_machine = transaction
        .get_or_create_system_machine("h")
        .await
        .expect("could not get the system machine");
    let administrator = transaction
        .create_user(None)
        .await
        .expect("could not create the administrator");
    let web_id = transaction
        .create_web(
            system_machine.into(),
            CreateWebParameter {
                id: None,
                administrator: Some(ActorId::User(administrator)),
                shortname: None,
                is_actor_web: false,
            },
        )
        .await
        .expect("could not create the web")
        .web_id;

    let of_administrator = insert_subscription(&transaction, web_id, administrator.into()).await;
    let of_unknown_actor =
        insert_subscription(&transaction, web_id, ActorEntityUuid::new(Uuid::now_v7())).await;

    // The changed entity is the administrator's subscription, which the administrator may view.
    // The ordinal keeps the event apart from those of other tests under the same transaction id.
    transaction
        .as_client()
        .execute(
            "INSERT INTO entity_outbox (
                transaction_id, ordinal, change_kind, actor_id, web_id, entity_uuid, draft_id,
                transaction_time, decision_time
             ) VALUES ($1, $2, $3, $4, $5, $6, NULL, now(), now())",
            &[
                &TransactionId::new(3),
                &i32::MAX,
                &EntityChangeKind::Updated,
                &ActorEntityUuid::from(administrator),
                &web_id,
                &of_administrator,
            ],
        )
        .await
        .expect("could not record the outbox event");

    let matched: Vec<HashSet<_>> = transaction
        .entity_outbox_matches_after(None, NonZero::<u32>::MAX)
        .try_filter(|matched| future::ready(matched.event.entity_id.web_id == web_id))
        .map_ok(|matched| {
            matched
                .subscriptions
                .iter()
                .map(|subscription| subscription.entity_uuid)
                .collect()
        })
        .try_collect()
        .await
        .expect("could not read the entity outbox");
    assert_eq!(
        matched,
        [HashSet::from([of_administrator, of_unknown_actor])],
        "the event should match both subscriptions"
    );

    let recorder = SubscriptionRecorder {
        web_id,
        published: Mutex::new(Vec::new()),
    };
    publish_page(
        &transaction,
        &recorder,
        &Uuid::now_v7().to_string(),
        NonZero::<u32>::MAX,
    )
    .await
    .expect("could not publish the page");

    assert_eq!(
        *recorder
            .published
            .lock()
            .expect("the recorder should not be poisoned"),
        [vec![of_administrator]]
    );
}
