//! Mapping from logical entity fields to physical PostgreSQL columns.
//!
//! This module contains [`eval_entity_path`], the single translation table between
//! [`EntityPath`] values (used by MIR traversal analysis) and the physical Postgres schema
//! (spanning `entity_temporal_metadata`, `entity_editions`, `entity_ids`, and edge tables).

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, Column, Constant, Expression, table,
};
use hashql_core::symbol::{Symbol, sym};
use hashql_mir::pass::execution::traversal::EntityPath;

use self::provenance::{
    eval_actor_type, eval_jsonb_timestamp_as_epoch_ms, eval_origin_field, eval_origin_type,
    eval_property_provenance, eval_sources,
};
use super::DatabaseContext;

mod provenance;

/// Decomposes a `tstzrange` into a `LeftClosedTemporalInterval` JSONB representation.
///
/// A `LeftClosedTemporalInterval` has:
/// - `start`: always `InclusiveTemporalBound` (just the epoch-ms integer)
/// - `end`: `ExclusiveTemporalBound` (epoch-ms integer) or `UnboundedTemporalBound` (`null`)
///
/// Produces:
/// ```sql
/// jsonb_build_object(
///     'start', (extract(epoch from lower(range)) * 1000)::int8,
///     'end',   CASE WHEN upper_inf(range) THEN NULL
///                   ELSE (extract(epoch from upper(range)) * 1000)::int8
///              END
/// )
/// ```
///
/// The epoch values are milliseconds since Unix epoch, matching the HashQL
/// `Timestamp` representation. The start bound needs no conditional because
/// `LeftClosedTemporalInterval` guarantees it is always inclusive. The end
/// bound uses `upper_inf` to distinguish `ExclusiveTemporalBound` (finite)
/// from `UnboundedTemporalBound` (infinite).
fn eval_tstzrange_as_left_closed_interval<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    range: Expression,
) -> Expression {
    let lower = Expression::from(query::Function::Lower(Box::new(range.clone())));
    let upper = Expression::from(query::Function::Upper(Box::new(range.clone())));
    let upper_inf = Expression::from(query::Function::UpperInf(Box::new(range)));

    // end: NULL for unbounded, epoch-ms for exclusive
    let end = Expression::case_when(
        [(upper_inf, Expression::from(Constant::Null))],
        Some(upper.extract_epoch_ms()),
    );

    object(
        db,
        [(sym::start, lower.extract_epoch_ms()), (sym::end, end)],
    )
}

/// Builds a `jsonb` object under HashQL field names.
///
/// An SQL `NULL` value becomes JSON `null`, which an optional field reads as `None`.
fn object<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    fields: [(Symbol<'static>, Expression); N],
) -> Expression {
    Expression::json_build_object(
        fields
            .into_iter()
            .map(|(name, value)| (db.parameters.symbol(name).to_expr(), value)),
    )
}

fn optional(stored: Expression, value: Expression) -> Expression {
    Expression::case_when(
        [(stored.is_null(), Expression::from(Constant::Null))],
        Some(value),
    )
}

fn eval_composite<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    fields: [(Symbol<'static>, EntityPath); N],
) -> Expression {
    Expression::json_build_object(fields.map(|(name, path)| {
        (
            db.parameters.symbol(name).to_expr(),
            eval_entity_path(db, path),
        )
    }))
}

/// Reads the `provenance` JSONB of an edition: the edition's keys and the provided ones.
fn edition_provenance<A: Allocator>(db: &mut DatabaseContext<'_, A>) -> Expression {
    Expression::untyped_column(
        db.projections.entity_editions(),
        Column::EntityEditions(table::EntityEditions::Provenance),
    )
}

/// Lowers an [`EntityPath`] to a SQL [`Expression`], requesting joins and allocating parameters
/// as needed.
///
/// Composite paths (e.g. [`EntityPath::RecordId`]) are assembled recursively from their
/// constituent columns.
#[expect(clippy::too_many_lines, reason = "match statement")]
pub(crate) fn eval_entity_path<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    path: EntityPath,
) -> Expression {
    match path {
        EntityPath::Properties => Expression::untyped_column(
            db.projections.entity_editions(),
            Column::EntityEditions(table::EntityEditions::Properties),
        ),
        EntityPath::Vectors => unreachable!(
            "entity vectors should never reach postgres compilation; the placement pass should \
             have rejected this"
        ),
        EntityPath::RecordId => eval_composite(
            db,
            [
                (sym::entity_id, EntityPath::EntityId),
                (sym::edition_id, EntityPath::EditionId),
            ],
        ),
        EntityPath::EntityId => eval_composite(
            db,
            [
                (sym::web_id, EntityPath::WebId),
                (sym::entity_uuid, EntityPath::EntityUuid),
                (sym::draft_id, EntityPath::DraftId),
            ],
        ),
        EntityPath::WebId => Expression::untyped_column(
            db.projections.temporal_metadata(),
            Column::EntityTemporalMetadata(table::EntityTemporalMetadata::WebId),
        ),
        EntityPath::EntityUuid => Expression::untyped_column(
            db.projections.temporal_metadata(),
            Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EntityUuid),
        ),
        EntityPath::DraftId => Expression::untyped_column(
            db.projections.temporal_metadata(),
            Column::EntityTemporalMetadata(table::EntityTemporalMetadata::DraftId),
        ),
        EntityPath::EditionId => Expression::untyped_column(
            db.projections.temporal_metadata(),
            Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EditionId),
        ),
        EntityPath::TemporalVersioning => eval_composite(
            db,
            [
                (sym::decision_time, EntityPath::DecisionTime),
                (sym::transaction_time, EntityPath::TransactionTime),
            ],
        ),
        EntityPath::DecisionTime => {
            let range = Expression::untyped_column(
                db.projections.temporal_metadata(),
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::DecisionTime),
            );

            eval_tstzrange_as_left_closed_interval(db, range)
        }
        EntityPath::TransactionTime => {
            let range = Expression::untyped_column(
                db.projections.temporal_metadata(),
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::TransactionTime),
            );

            eval_tstzrange_as_left_closed_interval(db, range)
        }
        EntityPath::EntityTypeIds => db.projections.entity_type_ids(),
        EntityPath::Archived => Expression::untyped_column(
            db.projections.entity_editions(),
            Column::EntityEditions(table::EntityEditions::Archived),
        ),
        EntityPath::Confidence => Expression::untyped_column(
            db.projections.entity_editions(),
            Column::EntityEditions(table::EntityEditions::Confidence),
        ),
        EntityPath::ReadOnly => Expression::untyped_column(
            db.projections.entity_ids(),
            Column::EntityIds(table::EntityIds::ReadOnly),
        ),
        EntityPath::CreatedById => Expression::untyped_column(
            db.projections.entity_ids(),
            Column::EntityIds(table::EntityIds::CreatedById),
        ),
        EntityPath::CreatedAtTransactionTime => Expression::untyped_column(
            db.projections.entity_ids(),
            Column::EntityIds(table::EntityIds::CreatedAtTransactionTime),
        )
        .extract_epoch_ms(),
        EntityPath::CreatedAtDecisionTime => Expression::untyped_column(
            db.projections.entity_ids(),
            Column::EntityIds(table::EntityIds::CreatedAtDecisionTime),
        )
        .extract_epoch_ms(),
        EntityPath::FirstNonDraftCreatedAtTransactionTime => eval_jsonb_timestamp_as_epoch_ms(
            &Expression::untyped_column(
                db.projections.entity_ids(),
                Column::EntityIds(table::EntityIds::Provenance),
            ),
            "firstNonDraftCreatedAtTransactionTime",
        ),
        EntityPath::FirstNonDraftCreatedAtDecisionTime => eval_jsonb_timestamp_as_epoch_ms(
            &Expression::untyped_column(
                db.projections.entity_ids(),
                Column::EntityIds(table::EntityIds::Provenance),
            ),
            "firstNonDraftCreatedAtDecisionTime",
        ),
        EntityPath::ProvenanceDeletion => {
            let entity_ids = db.projections.entity_ids();
            let column =
                |column| Expression::untyped_column(entity_ids.clone(), Column::EntityIds(column));

            // `entity_ids_deletion_tombstone_total` keeps the three columns all set or all `NULL`.
            // `deleted_by_id` alone decides between `None` and the assembled value.
            let deletion = object(
                db,
                [
                    (sym::deleted_by_id, column(table::EntityIds::DeletedById)),
                    (
                        sym::deleted_at_transaction_time,
                        column(table::EntityIds::DeletedAtTransactionTime).extract_epoch_ms(),
                    ),
                    (
                        sym::deleted_at_decision_time,
                        column(table::EntityIds::DeletedAtDecisionTime).extract_epoch_ms(),
                    ),
                ],
            );

            optional(column(table::EntityIds::DeletedById), deletion)
        }
        EntityPath::ProvenanceEdition => eval_composite(
            db,
            [
                (sym::created_by_id, EntityPath::EditionCreatedById),
                (sym::archived_by_id, EntityPath::EditionArchivedById),
                (
                    sym::created_from_draft_id,
                    EntityPath::EditionCreatedFromDraftId,
                ),
                (sym::provided, EntityPath::EditionProvided),
            ],
        ),
        EntityPath::EditionCreatedById => Expression::untyped_column(
            db.projections.entity_editions(),
            Column::EntityEditions(table::EntityEditions::CreatedById),
        ),
        EntityPath::EditionArchivedById => edition_provenance(db).json_extract("archivedById"),
        EntityPath::EditionCreatedFromDraftId => {
            edition_provenance(db).json_extract("createdFromDraftId")
        }
        EntityPath::EditionProvided => eval_composite(
            db,
            [
                (sym::sources, EntityPath::ProvidedSources),
                (sym::actor_type, EntityPath::ProvidedActorType),
                (sym::origin, EntityPath::ProvidedOrigin),
            ],
        ),
        EntityPath::ProvidedSources => {
            let provenance = edition_provenance(db);
            eval_sources(db, &provenance)
        }
        EntityPath::ProvidedActorType => {
            let provenance = edition_provenance(db);
            eval_actor_type(db, &provenance)
        }
        EntityPath::ProvidedOrigin => eval_composite(
            db,
            [
                (sym::r#type, EntityPath::OriginType),
                (sym::id, EntityPath::OriginId),
                (sym::version, EntityPath::OriginVersion),
                (sym::semantic_version, EntityPath::OriginSemanticVersion),
                (sym::environment, EntityPath::OriginEnvironment),
                (sym::device_id, EntityPath::OriginDeviceId),
                (sym::session_id, EntityPath::OriginSessionId),
                (sym::api_key_public_id, EntityPath::OriginApiKeyPublicId),
                (sym::user_agent, EntityPath::OriginUserAgent),
            ],
        ),
        EntityPath::OriginType => {
            let provenance = edition_provenance(db);
            eval_origin_type(db, &provenance)
        }
        EntityPath::OriginId => eval_origin_field(&edition_provenance(db), "id"),
        EntityPath::OriginVersion => eval_origin_field(&edition_provenance(db), "version"),
        EntityPath::OriginSemanticVersion => {
            eval_origin_field(&edition_provenance(db), "semanticVersion")
        }
        EntityPath::OriginEnvironment => eval_origin_field(&edition_provenance(db), "environment"),
        EntityPath::OriginDeviceId => eval_origin_field(&edition_provenance(db), "deviceId"),
        EntityPath::OriginSessionId => eval_origin_field(&edition_provenance(db), "sessionId"),
        EntityPath::OriginApiKeyPublicId => {
            eval_origin_field(&edition_provenance(db), "apiKeyPublicId")
        }
        EntityPath::OriginUserAgent => eval_origin_field(&edition_provenance(db), "userAgent"),
        EntityPath::PropertyMetadata => Expression::untyped_column(
            db.projections.entity_editions(),
            Column::EntityEditions(table::EntityEditions::PropertyMetadata),
        ),
        EntityPath::LeftEntityWebId => Expression::untyped_column(
            db.projections.left_entity(),
            Column::EntityHasLeftEntity(table::EntityHasLeftEntity::LeftEntityWebId),
        ),
        EntityPath::LeftEntityUuid => Expression::untyped_column(
            db.projections.left_entity(),
            Column::EntityHasLeftEntity(table::EntityHasLeftEntity::LeftEntityUuid),
        ),
        EntityPath::RightEntityWebId => Expression::untyped_column(
            db.projections.right_entity(),
            Column::EntityHasRightEntity(table::EntityHasRightEntity::RightEntityWebId),
        ),
        EntityPath::RightEntityUuid => Expression::untyped_column(
            db.projections.right_entity(),
            Column::EntityHasRightEntity(table::EntityHasRightEntity::RightEntityUuid),
        ),
        EntityPath::LeftEntityConfidence => Expression::untyped_column(
            db.projections.left_entity(),
            Column::EntityHasLeftEntity(table::EntityHasLeftEntity::Confidence),
        ),
        EntityPath::RightEntityConfidence => Expression::untyped_column(
            db.projections.right_entity(),
            Column::EntityHasRightEntity(table::EntityHasRightEntity::Confidence),
        ),
        EntityPath::LeftEntityProvenance => {
            let edge = eval_entity_path(db, EntityPath::LeftEntityUuid);
            let provenance = Expression::untyped_column(
                db.projections.left_entity(),
                Column::EntityHasLeftEntity(table::EntityHasLeftEntity::Provenance),
            );
            eval_property_provenance(db, edge, &provenance)
        }
        EntityPath::RightEntityProvenance => {
            let edge = eval_entity_path(db, EntityPath::RightEntityUuid);
            let provenance = Expression::untyped_column(
                db.projections.right_entity(),
                Column::EntityHasRightEntity(table::EntityHasRightEntity::Provenance),
            );
            eval_property_provenance(db, edge, &provenance)
        }
    }
}
