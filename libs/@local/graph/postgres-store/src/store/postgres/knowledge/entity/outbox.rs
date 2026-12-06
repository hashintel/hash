//! The entity outbox, recording which entities a transaction changed.

use alloc::borrow::Cow;
use core::{error::Error, fmt, num::NonZero};
use std::collections::{HashMap, HashSet};

use bytes::{BufMut as _, BytesMut};
use error_stack::{Report, ResultExt as _};
use futures::{Stream, StreamExt as _, TryFutureExt as _};
use hash_graph_authorization::policies::{
    action::ActionName,
    store::{PrincipalStore as _, error::DetermineActorError},
};
use hash_graph_store::{
    entity::HasPermissionForEntitiesParams,
    error::{CheckPermissionError, QueryError, UpdateError},
    subgraph::temporal_axes::{
        PinnedTemporalAxisUnresolved, QueryTemporalAxesUnresolved, VariableTemporalAxisUnresolved,
    },
};
use hash_graph_temporal_versioning::{
    DecisionTime, LimitedTemporalBound, TemporalBound, TemporalTagged as _, Timestamp,
    TransactionTime,
};
use postgres_types::{FromSql, IsNull, Json, ToSql, Type, to_sql_checked};
use tokio_postgres::{GenericClient as _, Row};
use tracing::Instrument as _;
use type_system::{
    knowledge::{
        entity::{
            EntityId,
            id::{EntityEditionId, EntityUuid},
        },
        property::PropertyObject,
    },
    ontology::BaseUrl,
    principal::actor::{ActorEntityUuid, ActorId},
};

use crate::store::{
    error::StoreError,
    postgres::{AsClient, InTransaction, PostgresStore, TransactionState},
};

/// The base URL of the entity type every graph subscription is an instance of.
const GRAPH_SUBSCRIPTION_ENTITY_TYPE: &str =
    "https://hash.ai/@h/types/entity-type/graph-subscription/";
/// The base URLs of the properties a graph subscription keeps its status and its filter under,
/// and of the fields of that filter.
const SUBSCRIPTION_STATUS_PROPERTY: &str =
    "https://hash.ai/@h/types/property-type/subscription-status/";
const SUBSCRIPTION_FILTER_PROPERTY: &str =
    "https://hash.ai/@h/types/property-type/subscription-filter/";
const FILTER_OPERATION_PROPERTY: &str = "https://hash.ai/@h/types/property-type/operation/";
const FILTER_ACTOR_ID_PROPERTY: &str = "https://hash.ai/@h/types/property-type/actor-id/";
const FILTER_ENTITY_TYPE_BASE_URL_PROPERTY: &str =
    "https://hash.ai/@h/types/property-type/entity-type-base-url/";
const FILTER_ENTITY_TYPE_URL_PROPERTY: &str =
    "https://hash.ai/@h/types/property-type/entity-type-url/";

/// Reads one page of the outbox after a cursor, each event with the graph subscriptions it
/// matches.
///
/// A transaction's rows become visible when it commits, which can be after a transaction with a
/// higher id has committed. `pg_snapshot_xmin` is the id of the oldest transaction still running
/// in the database cluster as the statement's snapshot sees it, so every transaction below it has
/// finished and none of its rows can appear later.
///
/// The page is cut before the joins, so `LIMIT` counts events and an event without a match is
/// still returned.
///
/// The subscriptions are collected in three steps, and each is a step of its own on purpose. No
/// index leads from a web to the entities of one type, so the only cheap way in is the index on
/// the entity types. Given any other condition to start from, the planner takes it and reads
/// every entity of a web, every edition in effect at the time of the page or every edition of
/// the database.
///
/// - `subscription_types` reads the editions of all graph subscriptions through that index.
/// - `subscription_editions` reads their rows, without a condition.
/// - `subscriptions` keeps the enabled, live editions in the webs of the page that were in effect
///   between its first and its last event, so that the events are not compared with the whole
///   history of a subscription that is edited often.
///
/// Every page therefore reads every edition of every graph subscription of the database.
///
/// `author_ids` are the actors that wrote an edition of the subscription, a draft or not, up to the
/// edition that matches.
///
/// `types` is the edition of the changed entity that the change left in effect. A change that
/// ends the entity at its decision time, as the publication of a draft does to the draft, leaves
/// no edition at that time, which is why the edition up to that time counts as well: the two can
/// be told apart by the microsecond before the decision time, and the later one is taken. The
/// earliest time the database knows has no microsecond before it, and subtracting one from it
/// would fail the page. A purged or erased entity has no edition left at all, and then `types` is
/// `NULL` and a filter that lists entity types does not match.
///
/// A subscription is read as it was at the transaction time of the event, on both time axes: a
/// change that is backdated in decision time still matches the subscriptions that existed when it
/// was made.
///
/// A filter field that is absent is `NULL` and does not limit the changes. A filter that is not an
/// object, or a field that is not an array, matches nothing instead of failing the page or
/// passing for an absent one. An actor ID matches in upper and in lower case, because both are
/// valid as a UUID.
/// The earliest time a `TIMESTAMPTZ` holds: midnight of 24 November 4714 BC.
fn earliest_timestamp<A>() -> Timestamp<A> {
    Timestamp::from_unix_timestamp(-210_866_803_200)
}

const ENTITY_OUTBOX_MATCH_PAGE: &str = "
WITH page AS MATERIALIZED (
    SELECT transaction_id,
           ordinal,
           change_kind,
           actor_id,
           web_id,
           entity_uuid,
           draft_id,
           transaction_time,
           decision_time
    FROM entity_outbox
    WHERE (transaction_id, ordinal) > ($1, $2)
      AND transaction_id < pg_snapshot_xmin(pg_current_snapshot())
    ORDER BY transaction_id, ordinal
    LIMIT $3
),
span AS (
    SELECT tstzrange(min(transaction_time), max(transaction_time), '[]') AS times
    FROM page
),
subscription_types AS MATERIALIZED (
    SELECT entity_edition_id,
           base_urls
    FROM entity_edition_cache
    WHERE base_urls @> ARRAY[$4::text]
),
subscription_editions AS MATERIALIZED (
    SELECT subscription.web_id,
           subscription.entity_uuid,
           subscription.draft_id,
           subscription.transaction_time,
           subscription.decision_time,
           subscription_types.base_urls,
           entity_editions.archived,
           entity_editions.properties
    FROM subscription_types
    JOIN entity_temporal_metadata AS subscription USING (entity_edition_id)
    JOIN entity_editions USING (entity_edition_id)
),
subscriptions AS MATERIALIZED (
    SELECT subscription.web_id,
           subscription.entity_uuid,
           subscription.transaction_time,
           subscription.decision_time,
           ARRAY(
               SELECT DISTINCT written_edition.created_by_id
               FROM entity_temporal_metadata AS written
               JOIN entity_editions AS written_edition USING (entity_edition_id)
               WHERE written.web_id = subscription.web_id
                 AND written.entity_uuid = subscription.entity_uuid
                 AND lower(written.transaction_time) <= lower(subscription.transaction_time)
               ORDER BY written_edition.created_by_id
           ) AS author_ids,
           subscription.base_urls,
           subscription.properties
    FROM subscription_editions AS subscription
    WHERE subscription.draft_id IS NULL
      AND NOT subscription.archived
      AND subscription.properties ->> $5::text = 'enabled'
      AND subscription.web_id IN (SELECT web_id FROM page)
      AND subscription.transaction_time && (SELECT times FROM span)
      AND subscription.decision_time && (SELECT times FROM span)
)
SELECT page.*,
       COALESCE(matches.subscriptions, '[]') AS subscriptions,
       types.entity_edition_id
FROM page
LEFT JOIN LATERAL (
    SELECT entity_temporal_metadata.entity_edition_id,
           entity_edition_cache.base_urls,
           entity_edition_cache.versioned_urls
    FROM entity_temporal_metadata
    JOIN entity_edition_cache USING (entity_edition_id)
    WHERE entity_temporal_metadata.web_id = page.web_id
      AND entity_temporal_metadata.entity_uuid = page.entity_uuid
      AND entity_temporal_metadata.draft_id IS NOT DISTINCT FROM page.draft_id
      AND entity_temporal_metadata.transaction_time @> page.transaction_time
      AND entity_temporal_metadata.decision_time && tstzrange(
          GREATEST(page.decision_time, $11::timestamptz + interval '1 microsecond')
              - interval '1 microsecond',
          page.decision_time,
          '[]'
      )
    ORDER BY lower(entity_temporal_metadata.decision_time) DESC
    LIMIT 1
) AS types ON TRUE
LEFT JOIN LATERAL (
    SELECT jsonb_agg(
               jsonb_build_object(
                   'entityUuid', subscription.entity_uuid,
                   'authorIds', subscription.author_ids,
                   'entityTypeBaseUrls', subscription.base_urls,
                   'properties', subscription.properties
               )
               ORDER BY subscription.entity_uuid
           ) AS subscriptions
    FROM subscriptions AS subscription
    CROSS JOIN LATERAL (
        SELECT subscription.properties -> $6::text AS filter
    ) AS properties
    CROSS JOIN LATERAL (
        SELECT properties.filter -> $7::text AS operations,
               properties.filter -> $8::text AS actor_ids,
               properties.filter -> $9::text AS base_urls,
               properties.filter -> $10::text AS versioned_urls
    ) AS fields
    WHERE subscription.web_id = page.web_id
      AND subscription.transaction_time @> page.transaction_time
      AND subscription.decision_time @> page.transaction_time
      AND (properties.filter IS NULL OR jsonb_typeof(properties.filter) = 'object')
      AND (
          fields.operations IS NULL
          OR (
              jsonb_typeof(fields.operations) = 'array'
              AND fields.operations ? CASE page.change_kind
                  WHEN 'created' THEN 'create'
                  WHEN 'updated' THEN 'update'
                  WHEN 'archived' THEN 'archive'
                  WHEN 'unarchived' THEN 'unarchive'
                  WHEN 'purged' THEN 'delete'
                  WHEN 'erased' THEN 'delete'
              END
          )
      )
      AND (
          fields.actor_ids IS NULL
          OR CASE
              WHEN jsonb_typeof(fields.actor_ids) = 'array' THEN EXISTS (
                  SELECT
                  FROM jsonb_array_elements_text(fields.actor_ids) AS listed (actor_id)
                  WHERE lower(listed.actor_id) = page.actor_id::text
              )
              ELSE FALSE
          END
      )
      AND (
          fields.base_urls IS NULL
          OR (
              jsonb_typeof(fields.base_urls) = 'array'
              AND fields.base_urls ?| types.base_urls
          )
      )
      AND (
          fields.versioned_urls IS NULL
          OR (
              jsonb_typeof(fields.versioned_urls) = 'array'
              AND fields.versioned_urls ?| types.versioned_urls
          )
      )
) AS matches ON TRUE
ORDER BY page.transaction_id, page.ordinal";

/// The id Postgres assigned to a transaction, as `pg_current_xact_id()` returns it.
///
/// Ids are local to one database cluster: they order the transactions of that cluster by when
/// each first wrote, and ids of different clusters cannot be compared.
#[derive(Debug, Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct TransactionId(u64);

impl TransactionId {
    #[must_use]
    pub const fn new(id: u64) -> Self {
        Self(id)
    }

    #[must_use]
    pub const fn get(self) -> u64 {
        self.0
    }
}

impl ToSql for TransactionId {
    to_sql_checked!();

    fn to_sql(&self, _: &Type, out: &mut BytesMut) -> Result<IsNull, Box<dyn Error + Sync + Send>> {
        out.put_u64(self.0);
        Ok(IsNull::No)
    }

    fn accepts(ty: &Type) -> bool {
        *ty == Type::XID8
    }
}

impl<'row> FromSql<'row> for TransactionId {
    #[expect(
        clippy::big_endian_bytes,
        reason = "Postgres sends an `xid8` in network byte order"
    )]
    fn from_sql(_: &Type, raw: &'row [u8]) -> Result<Self, Box<dyn Error + Sync + Send>> {
        Ok(Self(u64::from_be_bytes(raw.try_into()?)))
    }

    fn accepts(ty: &Type) -> bool {
        *ty == Type::XID8
    }
}

/// What a transaction did to an entity.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash, ToSql, FromSql)]
#[postgres(name = "entity_change_kind", rename_all = "snake_case")]
pub enum EntityChangeKind {
    Created,
    /// A patch or a publication changed the entity and left it archived or unarchived as it was.
    Updated,
    /// A patch or a publication archived the entity, a publication ended the draft it published,
    /// or a deletion archived a link to the entity it deleted.
    Archived,
    /// A patch or a publication unarchived the entity.
    Unarchived,
    Purged,
    Erased,
}

/// A change to an entity that a write records in the outbox.
#[derive(Debug, Copy, Clone)]
pub(crate) struct EntityChange {
    pub kind: EntityChangeKind,
    pub entity_id: EntityId,
    pub decision_time: Timestamp<DecisionTime>,
}

/// The position of an [`EntityOutboxEvent`] in the outbox.
///
/// Cursors order events by transaction id first, which is the order in which transactions first
/// wrote and not the order in which they committed.
#[derive(Debug, Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct EntityOutboxCursor {
    /// The transaction that recorded the event.
    pub transaction_id: TransactionId,
    /// The position of the event among the events of its transaction.
    pub ordinal: i32,
}

/// A change to an entity, read from the outbox by
/// [`PostgresStore::entity_outbox_matches_after`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct EntityOutboxEvent {
    /// Where the event sits in the outbox. Reading after this cursor resumes with the next event.
    pub cursor: EntityOutboxCursor,
    pub change_kind: EntityChangeKind,
    /// The actor that made the change.
    pub actor_id: ActorEntityUuid,
    pub entity_id: EntityId,
    /// The transaction time of the write that changed the entity.
    pub transaction_time: Timestamp<TransactionTime>,
    /// The decision time at which the change takes effect.
    pub decision_time: Timestamp<DecisionTime>,
}

/// An outbox event together with the graph subscriptions it matches, read from the outbox by
/// [`PostgresStore::entity_outbox_matches_after`].
#[derive(Debug, Clone, PartialEq)]
pub struct EntityOutboxMatch {
    pub event: EntityOutboxEvent,
    /// The edition of the entity that the change left in effect, or the last one before it if the
    /// change ended the entity. [`None`] if the entity has no such edition anymore, as after a
    /// purge.
    pub edition_id: Option<EntityEditionId>,
    /// The subscriptions of the event's web that react to the event, in ascending order of their
    /// entity UUID.
    pub subscriptions: Vec<MatchedSubscription>,
}

/// A graph subscription as it was when the change it matches was made.
///
/// Its `Debug` output leaves the properties out, because they can hold what only the owner of the
/// subscription may know, such as a token in the URL of a webhook.
#[derive(Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchedSubscription {
    pub entity_uuid: EntityUuid,
    /// The actors that wrote the subscription up to the edition that matched, in ascending order.
    /// Changes are delivered to the subscription on behalf of all of them.
    pub author_ids: Vec<ActorEntityUuid>,
    /// The base URLs of the subscription's entity types and of every type they inherit from, which
    /// tell what kind of subscription it is.
    pub entity_type_base_urls: Vec<BaseUrl>,
    pub properties: PropertyObject,
}

impl fmt::Debug for MatchedSubscription {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self {
            entity_uuid,
            author_ids,
            entity_type_base_urls,
            properties: _,
        } = self;
        fmt.debug_struct("MatchedSubscription")
            .field("entity_uuid", entity_uuid)
            .field("author_ids", author_ids)
            .field("entity_type_base_urls", entity_type_base_urls)
            .finish_non_exhaustive()
    }
}

fn decode_event(row: &Row) -> Result<EntityOutboxEvent, tokio_postgres::Error> {
    Ok(EntityOutboxEvent {
        cursor: EntityOutboxCursor {
            transaction_id: row.try_get(0)?,
            ordinal: row.try_get(1)?,
        },
        change_kind: row.try_get(2)?,
        actor_id: row.try_get(3)?,
        entity_id: EntityId {
            web_id: row.try_get(4)?,
            entity_uuid: row.try_get(5)?,
            draft_id: row.try_get(6)?,
        },
        transaction_time: row.try_get(7)?,
        decision_time: row.try_get(8)?,
    })
}

impl<C, S> PostgresStore<C, S>
where
    C: AsClient,
    S: TransactionState,
{
    /// Reads up to `limit` outbox events after `cursor`, or from the start of the outbox, each
    /// with the graph subscriptions it matches.
    ///
    /// The events come in cursor order and only from transactions older than the oldest
    /// transaction still running in the database cluster. A caller that continues from the cursor
    /// of the last event it read therefore never skips or repeats an event, and an open
    /// transaction delays the events of all later ones until it finishes.
    ///
    /// A subscription matches an event if it belonged to the event's web, was live and enabled when
    /// the change was made, and its filter lets the change through: every field the filter has
    /// lists the value of the change, and a listed entity type also matches the types that inherit
    /// from it. A filter that lists entity types does not match a change to an entity whose
    /// editions were deleted since.
    ///
    /// The subscriptions are not checked against what their authors may view.
    /// [`retain_viewable_subscriptions`] does that, and nothing may be delivered to a subscription
    /// before it.
    ///
    /// # Errors
    ///
    /// The stream yields [`QueryError`] when the statement fails or a row fails to decode.
    ///
    /// [`retain_viewable_subscriptions`]: Self::retain_viewable_subscriptions
    pub fn entity_outbox_matches_after(
        &self,
        cursor: Option<EntityOutboxCursor>,
        limit: NonZero<u32>,
    ) -> impl Stream<Item = Result<EntityOutboxMatch, Report<QueryError>>> + Send + '_ {
        // No transaction has id 0, so every event lies after this pair.
        let (transaction_id, ordinal) = cursor.map_or((TransactionId(0), 0), |cursor| {
            (cursor.transaction_id, cursor.ordinal)
        });
        let limit = NonZero::<i64>::from(limit).get();

        async move {
            self.as_client()
                .query_raw(
                    ENTITY_OUTBOX_MATCH_PAGE,
                    [
                        &transaction_id as &(dyn ToSql + Sync),
                        &ordinal,
                        &limit,
                        &GRAPH_SUBSCRIPTION_ENTITY_TYPE,
                        &SUBSCRIPTION_STATUS_PROPERTY,
                        &SUBSCRIPTION_FILTER_PROPERTY,
                        &FILTER_OPERATION_PROPERTY,
                        &FILTER_ACTOR_ID_PROPERTY,
                        &FILTER_ENTITY_TYPE_BASE_URL_PROPERTY,
                        &FILTER_ENTITY_TYPE_URL_PROPERTY,
                        &earliest_timestamp::<()>(),
                    ],
                )
                .await
        }
        .instrument(tracing::info_span!(
            "SELECT entity outbox matches",
            otel.kind = "client",
            db.system = "postgresql",
            peer.service = "Postgres",
        ))
        .try_flatten_stream()
        .map(|row| {
            row.and_then(|row| {
                Ok(EntityOutboxMatch {
                    event: decode_event(&row)?,
                    edition_id: row.try_get(10)?,
                    subscriptions: row.try_get::<_, Json<Vec<MatchedSubscription>>>(9)?.0,
                })
            })
            .map_err(|error| Report::new(error).change_context(QueryError))
        })
    }

    /// Removes every subscription from `matches` that has an author who may not view the entity of
    /// its event.
    ///
    /// A change is delivered on behalf of everyone who wrote the subscription. An actor who may
    /// update the subscription of another, or turn another's entity into one, would otherwise
    /// receive what only the other may view.
    ///
    /// What counts is the edition that the change left, as the store holds it now: an author who
    /// may view an earlier or a later edition of the entity and not that one does not receive the
    /// change. An entity that was purged or erased has no edition left, so no subscription stays
    /// for its events. A subscription with an author that is not an actor anymore does not stay
    /// either, and that is logged.
    ///
    /// Only editions in effect since the oldest change in `matches` are read, to bound the work.
    /// The time starts a microsecond before that change, because a change that ends an entity,
    /// as the publication of a draft does to the draft, leaves no edition at its own decision
    /// time. No time lies before the earliest one the database knows, so a change at that time
    /// leaves every edition to be read.
    ///
    /// "Now" is the later of this process's clock and the newest transaction time in `matches`.
    /// The transaction times are the database's, and a process whose clock runs behind it would
    /// otherwise not see the entities that the newest events created.
    ///
    /// # Errors
    ///
    /// - if an actor or what they may view cannot be read. `matches` is unchanged then.
    #[tracing::instrument(level = "debug", skip_all)]
    pub async fn retain_viewable_subscriptions(
        &self,
        matches: &mut [EntityOutboxMatch],
    ) -> Result<(), Report<CheckPermissionError>> {
        let mut entities_by_author = HashMap::<_, HashSet<_>>::new();
        for matched in &*matches {
            for subscription in &matched.subscriptions {
                for &author in &subscription.author_ids {
                    entities_by_author
                        .entry(author)
                        .or_default()
                        .insert(matched.event.entity_id);
                }
            }
        }

        let Some(newest_transaction_time) = matches
            .iter()
            .map(|matched| matched.event.transaction_time)
            .max()
        else {
            return Ok(());
        };
        let now = newest_transaction_time.max(Timestamp::now());
        let since = matches
            .iter()
            .map(|matched| matched.event.decision_time)
            .min()
            .filter(|&oldest| oldest > earliest_timestamp())
            .map_or(TemporalBound::Unbounded, |oldest| {
                TemporalBound::Inclusive(oldest - time::Duration::MICROSECOND)
            });

        let mut viewable = HashSet::new();
        for (author, entity_ids) in entities_by_author {
            let actor = match self.determine_actor(author).await {
                Ok(actor) => actor,
                Err(report)
                    if matches!(
                        report.current_context(),
                        DetermineActorError::ActorNotFound { .. }
                    ) =>
                {
                    tracing::warn!(
                        %author,
                        "left out the subscriptions of an author that is not an actor"
                    );
                    continue;
                }
                Err(report) => {
                    return Err(report.change_context(CheckPermissionError::BuildPolicyContext));
                }
            };
            let entity_ids: Vec<_> = entity_ids.into_iter().collect();
            let permitted = self
                .has_permission_for_entities_impl(
                    Some(actor),
                    HasPermissionForEntitiesParams {
                        action: ActionName::ViewEntity,
                        entity_ids: Cow::Borrowed(&entity_ids),
                        temporal_axes: QueryTemporalAxesUnresolved::DecisionTime {
                            pinned: PinnedTemporalAxisUnresolved::new(Some(now)),
                            variable: VariableTemporalAxisUnresolved::new(
                                Some(since),
                                Some(LimitedTemporalBound::Inclusive(now.cast())),
                            ),
                        },
                        include_drafts: true,
                    },
                )
                .await?;
            viewable.extend(permitted.into_iter().flat_map(|(entity_id, edition_ids)| {
                edition_ids
                    .into_iter()
                    .map(move |edition_id| (author, entity_id, edition_id))
            }));
        }

        for matched in matches {
            let entity_id = matched.event.entity_id;
            let edition_id = matched.edition_id;
            matched.subscriptions.retain(|subscription| {
                // A subscription without an author would otherwise pass unchecked.
                !subscription.author_ids.is_empty()
                    && edition_id.is_some_and(|edition_id| {
                        subscription
                            .author_ids
                            .iter()
                            .all(|&author| viewable.contains(&(author, entity_id, edition_id)))
                    })
            });
        }
        Ok(())
    }

    /// Returns the cursor of the last event `relay` has published, or [`None`] if it has stored
    /// none.
    ///
    /// # Errors
    ///
    /// - if the cursor could not be read
    /// - if the cursor names a transaction that this database cluster has not reached. Transaction
    ///   ids belong to one cluster, so a cursor that a dump or logical replication copied into
    ///   another cluster can lie ahead of the events recorded there, and reading from it would skip
    ///   them. A copied cursor is only told apart while it lies ahead: once the cluster has reached
    ///   its transaction id, the cursor is taken for one of the cluster's own.
    #[tracing::instrument(level = "debug", skip(self))]
    pub async fn entity_outbox_cursor(
        &self,
        relay: &str,
    ) -> Result<Option<EntityOutboxCursor>, Report<QueryError>> {
        let row = self
            .as_client()
            .query_opt(
                "SELECT transaction_id,
                        ordinal,
                        transaction_id < pg_snapshot_xmax(pg_current_snapshot())
                 FROM entity_outbox_cursor
                 WHERE relay = $1",
                &[&relay],
            )
            .instrument(tracing::info_span!(
                "SELECT entity outbox cursor",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(QueryError)?;

        let Some(row) = row else {
            return Ok(None);
        };
        let (cursor, reached) = (|| {
            Ok((
                EntityOutboxCursor {
                    transaction_id: row.try_get(0)?,
                    ordinal: row.try_get(1)?,
                },
                row.try_get::<_, bool>(2)?,
            ))
        })()
        .map_err(|error: tokio_postgres::Error| Report::new(error).change_context(QueryError))?;
        if !reached {
            return Err(Report::new(QueryError).attach(format!(
                "the cursor of relay `{relay}` names transaction {}, which this database cluster \
                 has not reached",
                cursor.transaction_id.get()
            )));
        }
        Ok(Some(cursor))
    }

    /// Stores `cursor` as the cursor of the last event `relay` has published.
    ///
    /// # Errors
    ///
    /// - if the cursor could not be stored
    #[tracing::instrument(level = "debug", skip(self))]
    pub async fn store_entity_outbox_cursor(
        &self,
        relay: &str,
        cursor: EntityOutboxCursor,
    ) -> Result<(), Report<UpdateError>> {
        self.as_client()
            .execute(
                "
                INSERT INTO entity_outbox_cursor (relay, transaction_id, ordinal)
                VALUES ($1, $2, $3)
                ON CONFLICT (relay) DO UPDATE
                SET transaction_id = excluded.transaction_id,
                    ordinal = excluded.ordinal;",
                &[&relay, &cursor.transaction_id, &cursor.ordinal],
            )
            .instrument(tracing::info_span!(
                "UPSERT entity outbox cursor",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(UpdateError)?;

        Ok(())
    }

    /// Tries to become the only connection that publishes the outbox as `relay`.
    ///
    /// Returns `false` if another connection holds that role, and `true` if the connection of this
    /// store holds it already. The role is a session-level advisory lock: the database releases it
    /// when the connection of this store closes, also when the process holding it dies.
    ///
    /// # Errors
    ///
    /// - if the lock could not be requested
    #[tracing::instrument(level = "debug", skip(self))]
    pub async fn try_lock_entity_outbox_relay(
        &self,
        relay: &str,
    ) -> Result<bool, Report<QueryError>> {
        self.as_client()
            .query_one(
                // A session can take an advisory lock more than once and has to release it as
                // often. Taking it only once lets a single unlock release it.
                "SELECT CASE
                    WHEN EXISTS (
                        SELECT FROM pg_locks
                        WHERE locktype = 'advisory'
                          AND pid = pg_backend_pid()
                          AND classid = 'entity_outbox_cursor'::regclass::oid
                          AND objid = hashtext($1)::oid
                          AND objsubid = 2
                    ) THEN TRUE
                    ELSE pg_try_advisory_lock(
                        'entity_outbox_cursor'::regclass::oid::integer,
                        hashtext($1)
                    )
                 END",
                &[&relay],
            )
            .instrument(tracing::info_span!(
                "LOCK entity outbox relay",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .and_then(|row| row.try_get(0))
            .change_context(QueryError)
    }

    /// Gives up the role [`try_lock_entity_outbox_relay`] took for `relay`.
    ///
    /// Returns `false` if the connection of this store did not hold that role.
    ///
    /// # Errors
    ///
    /// - if the lock could not be released
    ///
    /// [`try_lock_entity_outbox_relay`]: Self::try_lock_entity_outbox_relay
    #[tracing::instrument(level = "debug", skip(self))]
    pub async fn unlock_entity_outbox_relay(
        &self,
        relay: &str,
    ) -> Result<bool, Report<QueryError>> {
        self.as_client()
            .query_one(
                "SELECT pg_advisory_unlock(
                    'entity_outbox_cursor'::regclass::oid::integer,
                    hashtext($1)
                 )",
                &[&relay],
            )
            .instrument(tracing::info_span!(
                "UNLOCK entity outbox relay",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .and_then(|row| row.try_get(0))
            .change_context(QueryError)
    }
}

impl<C> PostgresStore<C, InTransaction>
where
    C: AsClient,
{
    /// Records one outbox event per change `actor_id` made, ordered as `changes` is.
    ///
    /// # Errors
    ///
    /// - if the transaction has fewer outbox ordinals left than `changes` has elements
    /// - if the events could not be inserted
    #[tracing::instrument(level = "debug", skip(self, changes))]
    pub(crate) async fn insert_entity_outbox_events(
        &self,
        actor_id: ActorId,
        transaction_time: Timestamp<TransactionTime>,
        changes: &[EntityChange],
    ) -> Result<(), Report<StoreError>> {
        if changes.is_empty() {
            return Ok(());
        }

        let first_ordinal = self
            .transaction_state
            .reserve_outbox_ordinals(changes.len())
            .ok_or_else(|| {
                Report::new(StoreError).attach(format!(
                    "the transaction has fewer than {} outbox ordinals left",
                    changes.len()
                ))
            })?;

        let mut kinds = Vec::with_capacity(changes.len());
        let mut web_ids = Vec::with_capacity(changes.len());
        let mut entity_uuids = Vec::with_capacity(changes.len());
        let mut draft_ids = Vec::with_capacity(changes.len());
        let mut decision_times = Vec::with_capacity(changes.len());
        for change in changes {
            kinds.push(change.kind);
            web_ids.push(change.entity_id.web_id);
            entity_uuids.push(change.entity_id.entity_uuid);
            draft_ids.push(change.entity_id.draft_id);
            decision_times.push(change.decision_time);
        }

        let inserted_rows = self
            .as_client()
            .execute(
                "
                INSERT INTO entity_outbox (
                    ordinal,
                    change_kind,
                    actor_id,
                    web_id,
                    entity_uuid,
                    draft_id,
                    transaction_time,
                    decision_time
                ) SELECT
                    $1::integer + (input.ordinality - 1)::integer,
                    input.change_kind,
                    $2,
                    input.web_id,
                    input.entity_uuid,
                    input.draft_id,
                    $3,
                    input.decision_time
                FROM unnest(
                    $4::entity_change_kind[],
                    $5::uuid[],
                    $6::uuid[],
                    $7::uuid[],
                    $8::timestamptz[]
                ) WITH ORDINALITY AS input (
                    change_kind, web_id, entity_uuid, draft_id, decision_time, ordinality
                );",
                &[
                    &first_ordinal,
                    &actor_id,
                    &transaction_time,
                    &kinds,
                    &web_ids,
                    &entity_uuids,
                    &draft_ids,
                    &decision_times,
                ],
            )
            .instrument(tracing::info_span!(
                "INSERT",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(StoreError)?;
        if inserted_rows != changes.len() as u64 {
            return Err(Report::new(StoreError).attach(format!(
                "insert into `entity_outbox` affected {inserted_rows} rows but {} were provided",
                changes.len(),
            )));
        }

        Ok(())
    }

    /// Deletes every outbox event of `entities`.
    ///
    /// An id without a draft id stands for the entity together with all of its drafts.
    ///
    /// # Errors
    ///
    /// - if the events could not be deleted
    #[tracing::instrument(level = "debug", skip(self, entities))]
    pub(crate) async fn delete_entity_outbox_events(
        &self,
        entities: &[EntityId],
    ) -> Result<(), Report<StoreError>> {
        if entities.is_empty() {
            return Ok(());
        }

        let mut web_ids = Vec::with_capacity(entities.len());
        let mut entity_uuids = Vec::with_capacity(entities.len());
        let mut draft_ids = Vec::with_capacity(entities.len());
        for entity_id in entities {
            web_ids.push(entity_id.web_id);
            entity_uuids.push(entity_id.entity_uuid);
            draft_ids.push(entity_id.draft_id);
        }

        self.as_client()
            .execute(
                "
                DELETE FROM entity_outbox
                USING unnest($1::uuid[], $2::uuid[], $3::uuid[])
                    AS erased (web_id, entity_uuid, draft_id)
                WHERE entity_outbox.web_id = erased.web_id
                  AND entity_outbox.entity_uuid = erased.entity_uuid
                  AND (erased.draft_id IS NULL OR entity_outbox.draft_id = erased.draft_id);",
                &[&web_ids, &entity_uuids, &draft_ids],
            )
            .instrument(tracing::info_span!(
                "DELETE entity_outbox",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(StoreError)?;

        Ok(())
    }
}
