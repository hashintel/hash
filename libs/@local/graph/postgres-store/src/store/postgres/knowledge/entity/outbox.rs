//! The entity outbox, recording which entities a transaction changed.

use error_stack::{Report, ResultExt as _};
use hash_graph_temporal_versioning::{DecisionTime, Timestamp, TransactionTime};
use postgres_types::ToSql;
use tokio_postgres::GenericClient as _;
use tracing::Instrument as _;
use type_system::{knowledge::entity::EntityId, principal::actor::ActorId};

use crate::store::{
    error::StoreError,
    postgres::{AsClient, InTransaction, PostgresStore},
};

/// What a transaction did to an entity.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash, ToSql)]
#[postgres(name = "entity_change_kind", rename_all = "snake_case")]
pub enum EntityChangeKind {
    Created,
    Updated,
    Archived,
    Unarchived,
    Purged,
    Erased,
}

impl<C> PostgresStore<C, InTransaction>
where
    C: AsClient,
{
    /// Records one outbox event per entity `actor_id` changed, ordered as `entities` is.
    ///
    /// # Errors
    ///
    /// - if the transaction has fewer outbox ordinals left than `entities` has elements
    /// - if the events could not be inserted
    #[tracing::instrument(level = "debug", skip(self, entities))]
    pub(crate) async fn insert_entity_outbox_events(
        &self,
        actor_id: ActorId,
        change: EntityChangeKind,
        transaction_time: Timestamp<TransactionTime>,
        entities: &[(EntityId, Timestamp<DecisionTime>)],
    ) -> Result<(), Report<StoreError>> {
        if entities.is_empty() {
            return Ok(());
        }

        let first_ordinal = self
            .transaction_state
            .reserve_outbox_ordinals(entities.len())
            .ok_or_else(|| {
                Report::new(StoreError).attach(format!(
                    "the transaction has fewer than {} outbox ordinals left",
                    entities.len()
                ))
            })?;

        let mut web_ids = Vec::with_capacity(entities.len());
        let mut entity_uuids = Vec::with_capacity(entities.len());
        let mut draft_ids = Vec::with_capacity(entities.len());
        let mut decision_times = Vec::with_capacity(entities.len());
        for &(entity_id, decision_time) in entities {
            web_ids.push(entity_id.web_id);
            entity_uuids.push(entity_id.entity_uuid);
            draft_ids.push(entity_id.draft_id);
            decision_times.push(decision_time);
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
                    $2,
                    $3,
                    input.web_id,
                    input.entity_uuid,
                    input.draft_id,
                    $4,
                    input.decision_time
                FROM unnest($5::uuid[], $6::uuid[], $7::uuid[], $8::timestamptz[])
                    WITH ORDINALITY
                    AS input (web_id, entity_uuid, draft_id, decision_time, ordinality);",
                &[
                    &first_ordinal,
                    &change,
                    &actor_id,
                    &transaction_time,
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
        if inserted_rows != entities.len() as u64 {
            return Err(Report::new(StoreError).attach(format!(
                "insert into `entity_outbox` affected {inserted_rows} rows but {} were provided",
                entities.len(),
            )));
        }

        Ok(())
    }
}
