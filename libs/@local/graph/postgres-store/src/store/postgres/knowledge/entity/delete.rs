use core::{iter, ops::AddAssign};
use std::collections::{HashMap, HashSet, hash_map::Entry};

use error_stack::{Report, ResultExt as _};
use futures::TryStreamExt as _;
use hash_graph_store::{
    entity::{
        DeleteEntitiesParams, DeletionScope, DeletionSummary, EntityQueryPath, LinkDeletionBehavior,
    },
    error::DeletionError,
    filter::Filter,
    subgraph::temporal_axes::QueryTemporalAxes,
};
use hash_graph_temporal_versioning::{
    DecisionTime, TemporalTagged as _, Timestamp, TransactionTime,
};
use hash_status::StatusCode;
use postgres_types::ToSql;
use tokio_postgres::GenericClient as _;
use tracing::Instrument as _;
use type_system::{
    knowledge::{
        Entity,
        entity::id::{DraftId, EntityEditionId, EntityId, EntityUuid},
    },
    principal::{actor::ActorId, actor_group::WebId},
};

use super::outbox::{EntityChange, EntityChangeKind};
use crate::store::{
    AsClient, InTransaction, PostgresStore,
    postgres::query::{Distinctness, SelectCompiler},
};

/// Per-table row counts from [`delete_target_data`](PostgresStore::delete_target_data).
#[derive(Default)]
struct SatelliteDeletionCounts {
    is_of_type: u64,
    embeddings: u64,
    temporal_metadata: u64,
    editions: u64,
    drafts: u64,
}

impl AddAssign for SatelliteDeletionCounts {
    fn add_assign(&mut self, rhs: Self) {
        self.is_of_type += rhs.is_of_type;
        self.embeddings += rhs.embeddings;
        self.temporal_metadata += rhs.temporal_metadata;
        self.editions += rhs.editions;
        self.drafts += rhs.drafts;
    }
}

/// Parallel vecs for `UNNEST`-based batch operations on full entities.
struct FullEntityDeletionTarget {
    web_ids: Vec<WebId>,
    entity_uuids: Vec<EntityUuid>,
}

struct DraftOnlyDeletionTarget {
    draft_ids: Vec<DraftId>,
}

#[derive(Clone, Copy)]
enum DeletionTarget<'a> {
    Full(&'a FullEntityDeletionTarget),
    Drafts(&'a DraftOnlyDeletionTarget),
}

/// Entity deletion operations.
///
/// All methods require a transaction to guarantee correctness of the locking protocol:
///
/// 1. `collect_entity_edition_ids` acquires `FOR UPDATE` on `entity_temporal_metadata` rows,
///    serializing with concurrent [`patch_entity`] calls (which use `FOR NO KEY UPDATE NOWAIT`).
/// 2. `lock_entity_ids_for_erase` acquires `FOR UPDATE` on `entity_ids` rows (erase scope only),
///    serializing with concurrent link creation (which needs `KEY SHARE` for FK checks).
///
/// Without a transaction these locks would be released immediately, defeating the purpose.
///
/// [`patch_entity`]: hash_graph_store::entity::EntityStore::patch_entity
impl<C> PostgresStore<C, InTransaction>
where
    C: AsClient,
{
    /// Finds entities matching `filter` and partitions them into full vs draft-only deletions.
    ///
    /// A published match (or a match that subsumes all drafts of a draft-only entity) produces
    /// a [`FullEntityDeletionTarget`]. Draft matches on entities with a published version or
    /// unmatched drafts remain [`DraftOnlyDeletionTarget`].
    async fn select_entities_for_deletion(
        &self,
        filter: &Filter<'_, Entity>,
        include_drafts: bool,
        temporal_axes: &QueryTemporalAxes,
    ) -> Result<(FullEntityDeletionTarget, DraftOnlyDeletionTarget), Report<DeletionError>> {
        let mut compiler = SelectCompiler::new(Some(temporal_axes), include_drafts);
        compiler
            .add_filter(filter)
            .change_context(DeletionError::Store)?;

        let web_id_index = compiler.add_distinct_selection_with_ordering(
            &EntityQueryPath::WebId,
            Distinctness::Distinct,
            None,
        );
        let entity_uuid_index = compiler.add_distinct_selection_with_ordering(
            &EntityQueryPath::Uuid,
            Distinctness::Distinct,
            None,
        );
        let draft_id_index = compiler.add_distinct_selection_with_ordering(
            &EntityQueryPath::DraftId,
            Distinctness::Distinct,
            None,
        );

        let (statement, parameters) = compiler.compile();

        // Empty draft ID vec → full entity deletion; non-empty → draft-only deletion.
        let mut entity_ids = HashMap::<(WebId, EntityUuid), Vec<DraftId>>::new();

        self.as_client()
            .query_raw(&statement, parameters)
            .instrument(tracing::info_span!(
                "SELECT entities for deletion",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)?
            .try_for_each(|row| {
                let web_id: WebId = row.get(web_id_index);
                let entity_uuid: EntityUuid = row.get(entity_uuid_index);
                let draft_id: Option<DraftId> = row.get(draft_id_index);

                match (entity_ids.entry((web_id, entity_uuid)), draft_id) {
                    (Entry::Vacant(entry), Some(draft_id)) => {
                        entry.insert(vec![draft_id]);
                    }
                    (Entry::Vacant(entry), None) => {
                        entry.insert(Vec::new());
                    }
                    (Entry::Occupied(mut entry), Some(draft_id)) => {
                        let tracked = entry.get_mut();
                        if !tracked.is_empty() {
                            tracked.push(draft_id);
                        }
                    }
                    (Entry::Occupied(mut entry), None) => {
                        entry.get_mut().clear();
                    }
                }

                async { Ok(()) }
            })
            .await
            .change_context(DeletionError::Store)?;

        if include_drafts {
            self.promote_draft_only_entities(&mut entity_ids).await?;
        }

        let mut full_web_ids = Vec::new();
        let mut full_entity_uuids = Vec::new();
        let mut draft_ids = Vec::new();

        for ((web_id, entity_uuid), drafts) in entity_ids {
            if drafts.is_empty() {
                full_web_ids.push(web_id);
                full_entity_uuids.push(entity_uuid);
            } else {
                draft_ids.extend(drafts);
            }
        }

        Ok((
            FullEntityDeletionTarget {
                web_ids: full_web_ids,
                entity_uuids: full_entity_uuids,
            },
            DraftOnlyDeletionTarget { draft_ids },
        ))
    }

    /// Promotes draft-only entities to full deletes when eligible.
    ///
    /// An entity is promoted when all its drafts are in the matched set and no published version
    /// exists, so that deletion provenance can be stamped on `entity_ids`.
    async fn promote_draft_only_entities(
        &self,
        entity_ids: &mut HashMap<(WebId, EntityUuid), Vec<DraftId>>,
    ) -> Result<(), Report<DeletionError>> {
        let (draft_only_web_ids, draft_only_entity_uuids) = entity_ids
            .iter()
            .filter(|(_, drafts)| !drafts.is_empty())
            .map(|((web_id, entity_uuid), _)| (*web_id, *entity_uuid))
            .collect::<(Vec<WebId>, Vec<EntityUuid>)>();

        if draft_only_web_ids.is_empty() {
            return Ok(());
        }

        let all_matched_draft_ids = entity_ids
            .iter()
            .filter(|(_, drafts)| !drafts.is_empty())
            .flat_map(|(_, drafts)| drafts.iter().copied())
            .collect::<Vec<DraftId>>();

        // Entities that have a published version or drafts outside our matched set.
        let entities_with_remaining_data = self
            .as_client()
            .query_raw(
                "SELECT DISTINCT web_id, entity_uuid
                 FROM entity_temporal_metadata
                 WHERE (web_id, entity_uuid) IN (
                     SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                 )
                 AND (draft_id IS NULL
                      OR NOT (draft_id = ANY($3::UUID[])))",
                [
                    &draft_only_web_ids as &(dyn ToSql + Sync),
                    &draft_only_entity_uuids,
                    &all_matched_draft_ids,
                ],
            )
            .instrument(tracing::info_span!(
                "SELECT entities with remaining data",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)?
            .map_ok(|row| {
                let web_id: WebId = row.get(0);
                let entity_uuid: EntityUuid = row.get(1);
                (web_id, entity_uuid)
            })
            .try_collect::<HashSet<(WebId, EntityUuid)>>()
            .await
            .change_context(DeletionError::Store)?;

        for (web_id, entity_uuid) in draft_only_web_ids.iter().zip(&draft_only_entity_uuids) {
            let key = (*web_id, *entity_uuid);
            if !entities_with_remaining_data.contains(&key)
                && let Some(drafts) = entity_ids.get_mut(&key)
            {
                drafts.clear();
            }
        }

        Ok(())
    }

    /// Collects edition IDs and acquires `FOR UPDATE` locks on `entity_temporal_metadata` rows.
    ///
    /// The `FOR UPDATE` lock serializes with concurrent [`patch_entity`] calls, which acquire
    /// `FOR NO KEY UPDATE NOWAIT` via [`lock_entity_edition`]. This means:
    ///
    /// - If we lock first, the concurrent patch immediately fails with `RaceConditionOnUpdate`.
    /// - If the patch locks first, we block until it commits. Since this is a separate statement
    ///   from [`select_entities_for_deletion`], it gets a fresh `READ COMMITTED` snapshot that
    ///   includes any edition IDs the patch inserted.
    ///
    /// The result may contain duplicate edition IDs (no `DISTINCT`, incompatible with
    /// `FOR UPDATE`). Downstream `DELETE ... WHERE entity_edition_id = ANY(...)` handles
    /// duplicates correctly.
    ///
    /// [`patch_entity`]: hash_graph_store::entity::EntityStore::patch_entity
    /// [`lock_entity_edition`]: PostgresStore::lock_entity_edition
    /// [`select_entities_for_deletion`]: Self::select_entities_for_deletion
    async fn collect_entity_edition_ids(
        &mut self,
        target: DeletionTarget<'_>,
    ) -> Result<Vec<EntityEditionId>, Report<DeletionError>> {
        let rows = match target {
            DeletionTarget::Full(entities) => self
                .as_mut_client()
                .query(
                    "SELECT entity_edition_id FROM entity_temporal_metadata
                     WHERE (web_id, entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     FOR UPDATE",
                    &[&entities.web_ids, &entities.entity_uuids],
                )
                .instrument(tracing::info_span!(
                    "SELECT entity_edition_ids FOR UPDATE",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store)?,
            DeletionTarget::Drafts(drafts) => self
                .as_mut_client()
                .query(
                    "SELECT entity_edition_id FROM entity_temporal_metadata
                     WHERE draft_id = ANY($1::UUID[])
                     FOR UPDATE",
                    &[&drafts.draft_ids],
                )
                .instrument(tracing::info_span!(
                    "SELECT entity_edition_ids FOR UPDATE",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store)?,
        };
        Ok(rows
            .into_iter()
            .map(|row| row.get::<_, EntityEditionId>(0))
            .collect())
    }

    async fn delete_entity_embeddings(
        &mut self,
        target: DeletionTarget<'_>,
    ) -> Result<u64, Report<DeletionError>> {
        match target {
            DeletionTarget::Full(entities) => self
                .as_mut_client()
                .execute(
                    "DELETE FROM entity_embeddings
                     WHERE (web_id, entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )",
                    &[&entities.web_ids, &entities.entity_uuids],
                )
                .instrument(tracing::info_span!(
                    "DELETE entity_embeddings",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store),
            DeletionTarget::Drafts(drafts) => self
                .as_mut_client()
                .execute(
                    "DELETE FROM entity_embeddings
                     WHERE draft_id = ANY($1::UUID[])",
                    &[&drafts.draft_ids],
                )
                .instrument(tracing::info_span!(
                    "DELETE entity_embeddings",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store),
        }
    }

    async fn delete_entity_is_of_type(
        &mut self,
        edition_ids: &[EntityEditionId],
    ) -> Result<u64, Report<DeletionError>> {
        self.as_mut_client()
            .execute(
                "DELETE FROM entity_is_of_type
                 WHERE entity_edition_id = ANY($1::UUID[])",
                &[&edition_ids],
            )
            .instrument(tracing::info_span!(
                "DELETE entity_is_of_type",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)
    }

    async fn delete_entity_temporal_metadata(
        &mut self,
        target: DeletionTarget<'_>,
    ) -> Result<u64, Report<DeletionError>> {
        match target {
            DeletionTarget::Full(entities) => self
                .as_mut_client()
                .execute(
                    "DELETE FROM entity_temporal_metadata
                     WHERE (web_id, entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )",
                    &[&entities.web_ids, &entities.entity_uuids],
                )
                .instrument(tracing::info_span!(
                    "DELETE entity_temporal_metadata",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store),
            DeletionTarget::Drafts(drafts) => self
                .as_mut_client()
                .execute(
                    "DELETE FROM entity_temporal_metadata
                     WHERE draft_id = ANY($1::UUID[])",
                    &[&drafts.draft_ids],
                )
                .instrument(tracing::info_span!(
                    "DELETE entity_temporal_metadata",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store),
        }
    }

    async fn delete_entity_editions(
        &mut self,
        edition_ids: &[EntityEditionId],
    ) -> Result<u64, Report<DeletionError>> {
        self.as_mut_client()
            .execute(
                "DELETE FROM entity_editions
                 WHERE entity_edition_id = ANY($1::UUID[])",
                &[&edition_ids],
            )
            .instrument(tracing::info_span!(
                "DELETE entity_editions",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)
    }

    async fn delete_entity_drafts(
        &mut self,
        target: DeletionTarget<'_>,
    ) -> Result<Vec<EntityId>, Report<DeletionError>> {
        let rows = match target {
            DeletionTarget::Full(entities) => self
                .as_mut_client()
                .query_raw(
                    "DELETE FROM entity_drafts
                     WHERE (web_id, entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     RETURNING web_id, entity_uuid, draft_id",
                    [
                        &entities.web_ids as &(dyn ToSql + Sync),
                        &entities.entity_uuids,
                    ],
                )
                .instrument(tracing::info_span!(
                    "DELETE entity_drafts",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store)?,
            DeletionTarget::Drafts(drafts) => self
                .as_mut_client()
                .query_raw(
                    "DELETE FROM entity_drafts
                     WHERE draft_id = ANY($1::UUID[])
                     RETURNING web_id, entity_uuid, draft_id",
                    [&drafts.draft_ids as &(dyn ToSql + Sync)],
                )
                .instrument(tracing::info_span!(
                    "DELETE entity_drafts",
                    otel.kind = "client",
                    db.system = "postgresql",
                    peer.service = "Postgres",
                ))
                .await
                .change_context(DeletionError::Store)?,
        };
        rows.map_ok(|row| EntityId {
            web_id: row.get(0),
            entity_uuid: row.get(1),
            draft_id: Some(row.get(2)),
        })
        .try_collect()
        .await
        .change_context(DeletionError::Store)
    }

    /// Removes all `entity_edge` rows belonging to entities in the deletion batch.
    ///
    /// Each link relationship is denormalized into four rows (two per endpoint): an `outgoing` row
    /// (`source=link, target=endpoint`) and a paired `incoming` row (`source=endpoint,
    /// target=link`). This deletes exactly the rows owned by batch entities:
    /// - `source IN (batch) AND direction = 'outgoing'` — the canonical outgoing edges
    /// - `target IN (batch) AND direction = 'incoming'` — the denormalized incoming copies
    ///
    /// Rows belonging to link entities *outside* the batch (where the batch entity appears as an
    /// endpoint) are intentionally preserved — the tombstone in `entity_ids` satisfies their FKs.
    ///
    /// # Invariant
    ///
    /// Correctness depends on outgoing/incoming edges always being created in pairs. For every
    /// `(source=endpoint, target=link, direction='incoming')` row there must exist a corresponding
    /// `(source=link, target=endpoint, direction='outgoing')` row. If this pairing is broken
    /// (e.g. by direct DB manipulation),
    /// [`count_incoming_link_edges`](Self::count_incoming_link_edges) may miss the orphaned
    /// incoming row and [`delete_entity_ids`](Self::delete_entity_ids) will fail with an FK
    /// violation. This invariant is enforced by application code in `create_entities`, not by a
    /// database constraint.
    ///
    /// Only applies to full entity deletions (`entity_edge` has no `draft_id`).
    ///
    /// Rows belonging to link entities *outside* the batch (where the batch entity appears as an
    /// endpoint) are intentionally preserved:
    /// - For purge: the tombstone in `entity_ids` satisfies their FKs.
    /// - For erase: [`handle_incoming_link_edges`](Self::handle_incoming_link_edges) has already
    ///   rejected deletion if any external link exists, so no external edges remain.
    async fn delete_entity_edge(
        &mut self,
        target: &FullEntityDeletionTarget,
    ) -> Result<u64, Report<DeletionError>> {
        self.as_mut_client()
            .execute(
                "DELETE FROM entity_edge
                 WHERE (
                     (source_web_id, source_entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     AND direction = 'outgoing'
                 )
                 OR (
                     (target_web_id, target_entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     AND direction = 'incoming'
                 )",
                &[&target.web_ids, &target.entity_uuids],
            )
            .instrument(tracing::info_span!(
                "DELETE entity_edge",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)
    }

    /// Archives all link entities outside the deletion batch that reference entities inside it.
    ///
    /// Finds link entities via `entity_edge` where `direction = 'outgoing'`, the link entity
    /// (source) is outside the batch, and the referenced entity (target) is inside. For each
    /// matching link entity, performs a temporal archive on both published and draft versions:
    /// closes the `decision_time` range, inserts a historical `entity_temporal_metadata` row with a
    /// closed `transaction_time` range, and sets `archivedById` provenance.
    ///
    /// All operations run in a single CTE within the caller's transaction.
    ///
    /// Returns the id of every archived link entity, drafts included.
    async fn archive_incoming_link_edges(
        &mut self,
        actor_id: ActorId,
        target: &FullEntityDeletionTarget,
        transaction_time: Timestamp<TransactionTime>,
        decision_time: Timestamp<DecisionTime>,
    ) -> Result<Vec<EntityId>, Report<DeletionError>> {
        let archived: Vec<_> = self
            .as_mut_client()
            .query_raw(
                "
                WITH to_archive AS (
                    SELECT DISTINCT e.source_web_id AS web_id,
                                    e.source_entity_uuid AS entity_uuid
                    FROM entity_edge e
                    WHERE e.direction = 'outgoing'
                      AND (e.target_web_id, e.target_entity_uuid) IN (
                          SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                      )
                      AND (e.source_web_id, e.source_entity_uuid) NOT IN (
                          SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                      )
                ),
                old_values AS (
                    SELECT etm.web_id, etm.entity_uuid, etm.draft_id,
                           etm.entity_edition_id,
                           etm.decision_time AS old_decision_time,
                           etm.transaction_time AS old_transaction_time
                    FROM entity_temporal_metadata etm
                    JOIN to_archive ta USING (web_id, entity_uuid)
                    WHERE etm.transaction_time @> $3::timestamptz
                      AND etm.decision_time @> $4::timestamptz
                    FOR NO KEY UPDATE
                ),
                closed AS (
                    UPDATE entity_temporal_metadata etm
                    SET transaction_time = tstzrange($3::timestamptz, NULL, '[)'),
                        decision_time = tstzrange(
                            lower(etm.decision_time), $4::timestamptz, '[)'
                        )
                    FROM old_values ov
                    WHERE etm.web_id = ov.web_id
                      AND etm.entity_uuid = ov.entity_uuid
                      AND etm.draft_id IS NOT DISTINCT FROM ov.draft_id
                      AND etm.transaction_time @> $3::timestamptz
                      AND etm.decision_time @> $4::timestamptz
                    RETURNING ov.*
                ),
                _historical AS (
                    INSERT INTO entity_temporal_metadata (
                        web_id, entity_uuid, draft_id, entity_edition_id,
                        transaction_time, decision_time
                    )
                    SELECT web_id, entity_uuid, draft_id, entity_edition_id,
                           tstzrange(
                               lower(old_transaction_time), $3::timestamptz, '[)'
                           ),
                           old_decision_time
                    FROM closed
                ),
                _provenance AS (
                    UPDATE entity_editions
                    SET provenance = provenance
                        || jsonb_build_object('archivedById', $5::UUID)
                    WHERE entity_edition_id IN (
                        SELECT entity_edition_id FROM closed
                    )
                )
                SELECT DISTINCT web_id, entity_uuid, draft_id FROM closed",
                [
                    &target.web_ids as &(dyn ToSql + Sync),
                    &target.entity_uuids,
                    &transaction_time,
                    &decision_time,
                    &actor_id,
                ],
            )
            .instrument(tracing::info_span!(
                "ARCHIVE incoming_link_edges",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)?
            .map_ok(|row| EntityId {
                web_id: row.get(0),
                entity_uuid: row.get(1),
                draft_id: row.get(2),
            })
            .try_collect()
            .await
            .change_context(DeletionError::Store)?;
        Ok(archived)
    }

    /// Validates and handles incoming links based on the deletion scope.
    ///
    /// - [`DeletionScope::Erase`] — rejects if **any** incoming link exists (live or archived),
    ///   because `entity_ids` will be physically deleted and any remaining edge would FK-violate.
    /// - [`LinkDeletionBehavior::Error`] — rejects if any **live** incoming link exists. Archived
    ///   links are ignored because the tombstone satisfies their FKs.
    /// - [`LinkDeletionBehavior::Archive`] — temporally archives live incoming link entities by
    ///   closing their `decision_time` range.
    /// - [`LinkDeletionBehavior::Ignore`] — no-op.
    async fn handle_incoming_link_edges(
        &mut self,
        actor_id: ActorId,
        scope: &DeletionScope,
        target: &FullEntityDeletionTarget,
        transaction_time: Timestamp<TransactionTime>,
        decision_time: Timestamp<DecisionTime>,
    ) -> Result<Vec<EntityId>, Report<DeletionError>> {
        match scope {
            DeletionScope::Erase => {
                let count = self.count_incoming_link_edges(target, None).await?;
                if count > 0 {
                    return Err(Report::new(DeletionError::IncomingLinksExist { count }));
                }
                Ok(Vec::new())
            }
            DeletionScope::Purge {
                link_behavior: LinkDeletionBehavior::Error,
            } => {
                let count = self
                    .count_incoming_link_edges(target, Some((transaction_time, decision_time)))
                    .await?;
                if count > 0 {
                    return Err(Report::new(DeletionError::IncomingLinksExist { count }));
                }
                Ok(Vec::new())
            }
            DeletionScope::Purge {
                link_behavior: LinkDeletionBehavior::Archive,
            } => {
                self.archive_incoming_link_edges(actor_id, target, transaction_time, decision_time)
                    .await
            }
            DeletionScope::Purge {
                link_behavior: LinkDeletionBehavior::Ignore,
            } => Ok(Vec::new()),
        }
    }

    /// Counts incoming links from entities outside the deletion batch.
    ///
    /// When `temporal_filter` is `Some`, only counts links whose source entity has live temporal
    /// metadata (open `decision_time` and `transaction_time` containing the given timestamps).
    /// This is the semantic check for [`LinkDeletionBehavior::Error`]: archived links are already
    /// "dead" and shouldn't block purge, since the tombstone satisfies their FKs.
    ///
    /// When `temporal_filter` is `None`, counts **all** incoming links regardless of temporal
    /// state. This is the FK-safety check for [`DeletionScope::Erase`]: any edge — even from an
    /// archived link — would cause an FK violation when `entity_ids` is physically deleted.
    async fn count_incoming_link_edges(
        &self,
        target: &FullEntityDeletionTarget,
        temporal_filter: Option<(Timestamp<TransactionTime>, Timestamp<DecisionTime>)>,
    ) -> Result<u64, Report<DeletionError>> {
        let span = tracing::info_span!(
            "SELECT COUNT incoming_link_edges",
            otel.kind = "client",
            db.system = "postgresql",
            peer.service = "Postgres",
        );
        let row = if let Some((transaction_time, decision_time)) = temporal_filter {
            self.as_client()
                .query_one(
                    "SELECT COUNT(DISTINCT (e.source_web_id, e.source_entity_uuid))
                     FROM entity_edge e
                     JOIN entity_temporal_metadata etm
                       ON etm.web_id = e.source_web_id
                      AND etm.entity_uuid = e.source_entity_uuid
                     WHERE (e.target_web_id, e.target_entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     AND (e.source_web_id, e.source_entity_uuid) NOT IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     AND e.direction = 'outgoing'
                     AND etm.transaction_time @> $3::timestamptz
                     AND etm.decision_time @> $4::timestamptz",
                    &[
                        &target.web_ids,
                        &target.entity_uuids,
                        &transaction_time,
                        &decision_time,
                    ],
                )
                .instrument(span)
                .await
        } else {
            self.as_client()
                .query_one(
                    "SELECT COUNT(DISTINCT (source_web_id, source_entity_uuid))
                     FROM entity_edge
                     WHERE (target_web_id, target_entity_uuid) IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     AND (source_web_id, source_entity_uuid) NOT IN (
                         SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                     )
                     AND direction = 'outgoing'",
                    &[&target.web_ids, &target.entity_uuids],
                )
                .instrument(span)
                .await
        }
        .change_context(DeletionError::Store)?;
        Ok(row.get::<_, i64>(0).cast_unsigned())
    }

    /// Stamps the deletion tombstone columns on the targets' `entity_ids` rows.
    ///
    /// Purge removes every edition and temporal row, so the tombstone is the only record that
    /// the entity existed and was deleted: who deleted it and when, on both temporal axes. The
    /// columns mirror [`EntityDeletionProvenance`], and the partial index on
    /// `deleted_at_transaction_time` makes deletions queryable by recency.
    ///
    /// A row that already carries a tombstone is skipped: of two concurrent purges of an entity,
    /// the later one affects no row.
    ///
    /// [`EntityDeletionProvenance`]: type_system::knowledge::entity::provenance::EntityDeletionProvenance
    async fn update_entity_ids_provenance(
        &mut self,
        target: &FullEntityDeletionTarget,
        actor_id: ActorId,
        decision_time: Timestamp<DecisionTime>,
        transaction_time: Timestamp<TransactionTime>,
    ) -> Result<u64, Report<DeletionError>> {
        self.as_mut_client()
            .execute(
                "UPDATE entity_ids
                 SET deleted_by_id = $3,
                     deleted_at_transaction_time = $4,
                     deleted_at_decision_time = $5
                 WHERE (web_id, entity_uuid) IN (
                     SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                 )
                 AND deleted_at_transaction_time IS NULL",
                &[
                    &target.web_ids,
                    &target.entity_uuids,
                    &actor_id,
                    &transaction_time,
                    &decision_time,
                ],
            )
            .instrument(tracing::info_span!(
                "UPDATE entity_ids tombstone",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)
    }

    /// Acquires `FOR UPDATE` locks on `entity_ids` rows to serialize with concurrent link creation
    /// (erase scope only).
    ///
    /// Concurrent `INSERT INTO entity_edge` performs an FK check that acquires a `KEY SHARE` lock
    /// on the referenced `entity_ids` row. Our `FOR UPDATE` lock conflicts with `KEY SHARE`,
    /// blocking the concurrent insert until we commit — at which point the row is gone and their
    /// insert fails with an FK violation.
    ///
    /// This closes the TOCTOU gap between
    /// [`count_incoming_link_edges`](Self::count_incoming_link_edges) (which reads `entity_edge`)
    /// and [`delete_entity_ids`](Self::delete_entity_ids) (which removes the row). Without this
    /// lock, a concurrent transaction can insert an edge targeting our entity between the check and
    /// the delete, causing a raw FK violation instead of a clean
    /// [`DeletionError::IncomingLinksExist`].
    ///
    /// Not needed for purge scope: the tombstoned `entity_ids` row satisfies FK checks from
    /// concurrent link creation, so no lock conflict is required.
    async fn lock_entity_ids_for_erase(
        &mut self,
        target: &FullEntityDeletionTarget,
    ) -> Result<(), Report<DeletionError>> {
        self.as_mut_client()
            .query(
                "SELECT 1 FROM entity_ids
                 WHERE (web_id, entity_uuid) IN (
                     SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                 )
                 FOR UPDATE",
                &[&target.web_ids, &target.entity_uuids],
            )
            .instrument(tracing::info_span!(
                "LOCK entity_ids FOR UPDATE",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)?;
        Ok(())
    }

    /// Removes `entity_ids` rows entirely (erase scope, no tombstone).
    async fn delete_entity_ids(
        &mut self,
        target: &FullEntityDeletionTarget,
    ) -> Result<u64, Report<DeletionError>> {
        self.as_mut_client()
            .execute(
                "DELETE FROM entity_ids
                 WHERE (web_id, entity_uuid) IN (
                     SELECT * FROM UNNEST($1::UUID[], $2::UUID[])
                 )",
                &[&target.web_ids, &target.entity_uuids],
            )
            .instrument(tracing::info_span!(
                "DELETE entity_ids",
                otel.kind = "client",
                db.system = "postgresql",
                peer.service = "Postgres",
            ))
            .await
            .change_context(DeletionError::Store)
    }

    /// Deletes per-table data in FK-safe order for a single [`DeletionTarget`].
    ///
    /// Returns the per-table row counts and the ids of the deleted drafts.
    async fn delete_target_data(
        &mut self,
        target: DeletionTarget<'_>,
    ) -> Result<(SatelliteDeletionCounts, Vec<EntityId>), Report<DeletionError>> {
        let edition_ids = self.collect_entity_edition_ids(target).await?;
        let is_of_type = self.delete_entity_is_of_type(&edition_ids).await?;
        let embeddings = self.delete_entity_embeddings(target).await?;
        let temporal_metadata = self.delete_entity_temporal_metadata(target).await?;
        let editions = self.delete_entity_editions(&edition_ids).await?;
        let drafts = self.delete_entity_drafts(target).await?;

        Ok((
            SatelliteDeletionCounts {
                is_of_type,
                embeddings,
                temporal_metadata,
                editions,
                drafts: drafts.len() as u64,
            },
            drafts,
        ))
    }

    /// Records a deletion in the outbox: `archived` for each archived link id, and `purged` or
    /// `erased` for each deleted entity and draft.
    async fn record_entity_deletion(
        &self,
        actor_id: ActorId,
        scope: DeletionScope,
        archived_links: Vec<EntityId>,
        deleted: Vec<EntityId>,
        transaction_time: Timestamp<TransactionTime>,
        decision_time: Timestamp<DecisionTime>,
    ) -> Result<(), Report<DeletionError>> {
        let deletion_kind = match scope {
            DeletionScope::Purge { .. } => EntityChangeKind::Purged,
            DeletionScope::Erase => {
                // Runs before the insert: the delete matches on the entity id alone and would
                // remove the `erased` events as well.
                self.delete_entity_outbox_events(&deleted)
                    .await
                    .change_context(DeletionError::Store)?;
                EntityChangeKind::Erased
            }
        };
        let changes = archived_links
            .into_iter()
            .map(|entity_id| (EntityChangeKind::Archived, entity_id))
            .chain(
                deleted
                    .into_iter()
                    .map(|entity_id| (deletion_kind, entity_id)),
            )
            .map(|(kind, entity_id)| EntityChange {
                kind,
                entity_id,
                decision_time,
            })
            .collect::<Vec<_>>();
        self.insert_entity_outbox_events(actor_id, transaction_time, &changes)
            .await
            .change_context(DeletionError::Store)
    }

    /// Selects matching entities, validates link constraints, deletes all associated data,
    /// and either tombstones (purge) or fully removes (erase) `entity_ids`.
    ///
    /// The `temporal_axes` in [`DeleteEntitiesParams`] control which entities are found — e.g.
    /// pinning both axes at "now" finds only live entities, while using a variable decision-time
    /// axis from unbounded to "now" also finds archived entities. Once found, an entity is always
    /// deleted completely (all temporal versions).
    ///
    /// The deletion is recorded in the outbox. An erase also deletes the outbox events recorded
    /// earlier for the entities and drafts it erases, so its `erased` events are the only ones
    /// left about them.
    ///
    /// # Errors
    ///
    /// - [`IncomingLinksExist`] if incoming links exist and [`LinkDeletionBehavior::Error`] or
    ///   [`DeletionScope::Erase`] is requested
    /// - [`Store`] if a database operation fails
    ///
    /// [`IncomingLinksExist`]: DeletionError::IncomingLinksExist
    /// [`Store`]: DeletionError::Store
    #[expect(clippy::too_many_lines)]
    pub(super) async fn execute_entity_deletion(
        &mut self,
        actor_id: ActorId,
        params: DeleteEntitiesParams<'_>,
    ) -> Result<DeletionSummary, Report<DeletionError>> {
        let transaction_time = Timestamp::<TransactionTime>::now().remove_nanosecond();
        let decision_time = params
            .decision_time
            .map_or_else(|| transaction_time.cast(), Timestamp::remove_nanosecond);

        if decision_time > transaction_time.cast() {
            return Err(Report::new(DeletionError::InvalidDecisionTime));
        }

        let temporal_axes = params.temporal_axes.resolve_with(transaction_time.cast());

        let (full_target, draft_target) = self
            .select_entities_for_deletion(&params.filter, params.include_drafts, &temporal_axes)
            .await?;

        let full_entities = full_target.web_ids.len();
        let draft_deletions = draft_target.draft_ids.len();

        if full_entities == 0 && draft_deletions == 0 {
            return Ok(DeletionSummary {
                full_entities: 0,
                draft_deletions: 0,
                links_archived: 0,
            });
        }

        let archived_links = if full_entities > 0 {
            if matches!(params.scope, DeletionScope::Erase) {
                self.lock_entity_ids_for_erase(&full_target).await?;
            }

            self.handle_incoming_link_edges(
                actor_id,
                &params.scope,
                &full_target,
                transaction_time,
                decision_time,
            )
            .await?
        } else {
            Vec::new()
        };
        let links_archived = archived_links
            .iter()
            .map(|link| (link.web_id, link.entity_uuid))
            .collect::<HashSet<_>>()
            .len() as u64;
        if links_archived > 0 {
            tracing::info!(archived = links_archived, "archived incoming link entities");
        }

        let mut satellite_counts = SatelliteDeletionCounts::default();
        let mut deleted = iter::zip(&full_target.web_ids, &full_target.entity_uuids)
            .map(|(&web_id, &entity_uuid)| EntityId {
                web_id,
                entity_uuid,
                draft_id: None,
            })
            .collect::<Vec<_>>();
        if full_entities > 0 {
            let (counts, drafts) = self
                .delete_target_data(DeletionTarget::Full(&full_target))
                .await?;
            satellite_counts += counts;
            deleted.extend(drafts);
        }
        if draft_deletions > 0 {
            let (counts, drafts) = self
                .delete_target_data(DeletionTarget::Drafts(&draft_target))
                .await?;
            if drafts.len() != draft_deletions {
                return Err(Report::new(DeletionError::InconsistentEntityDrafts {
                    expected: draft_deletions as u64,
                    actual: drafts.len() as u64,
                })
                .attach_opaque(StatusCode::Aborted));
            }
            satellite_counts += counts;
            deleted.extend(drafts);
        }

        let mut entity_edge = 0_u64;
        let mut entity_ids_affected = 0_u64;
        if full_entities > 0 {
            entity_edge = self.delete_entity_edge(&full_target).await?;

            let expected = full_target.web_ids.len() as u64;
            match params.scope {
                DeletionScope::Purge { .. } => {
                    entity_ids_affected = self
                        .update_entity_ids_provenance(
                            &full_target,
                            actor_id,
                            decision_time,
                            transaction_time,
                        )
                        .await?;
                }
                DeletionScope::Erase => {
                    entity_ids_affected = self.delete_entity_ids(&full_target).await?;
                }
            }

            if entity_ids_affected != expected {
                return Err(Report::new(DeletionError::InconsistentEntityIds {
                    expected,
                    actual: entity_ids_affected,
                })
                .attach_opaque(StatusCode::Aborted));
            }
        }

        self.record_entity_deletion(
            actor_id,
            params.scope,
            archived_links,
            deleted,
            transaction_time,
            decision_time,
        )
        .await?;

        tracing::trace!(
            full_entities = full_entities,
            draft_deletions = draft_deletions,
            is_of_type = satellite_counts.is_of_type,
            embeddings = satellite_counts.embeddings,
            temporal_metadata = satellite_counts.temporal_metadata,
            editions = satellite_counts.editions,
            drafts = satellite_counts.drafts,
            entity_edge,
            entity_ids_affected,
            links_archived,
            "entity deletion complete"
        );

        Ok(DeletionSummary {
            full_entities,
            draft_deletions,
            links_archived,
        })
    }
}
