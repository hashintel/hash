//! Mapping from logical entity fields to physical PostgreSQL columns.
//!
//! This module contains [`eval_entity_path`], the single translation table between
//! [`EntityPath`] values (used by MIR traversal analysis) and the physical Postgres schema
//! (spanning `entity_temporal_metadata`, `entity_editions`, `entity_ids`, and edge tables).

use alloc::borrow::Cow;
use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, Column, ColumnReference, Constant, Expression, table,
};
use hash_graph_store::filter::PathToken;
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
    let lower = Expression::Function(query::Function::Lower(Box::new(range.clone())));
    let upper = Expression::Function(query::Function::Upper(Box::new(range.clone())));
    let upper_inf = Expression::Function(query::Function::UpperInf(Box::new(range)));

    let start_ms = Expression::Function(query::Function::ExtractEpochMs(Box::new(lower)));

    // end: NULL for unbounded, epoch-ms for exclusive
    let upper_ms = Expression::Function(query::Function::ExtractEpochMs(Box::new(upper)));
    let end_bound = Expression::CaseWhen {
        conditions: vec![(upper_inf, Expression::Constant(Constant::Null))],
        else_result: Some(Box::new(upper_ms)),
    };

    let start_key = db.parameters.symbol(sym::start).to_expr();
    let end_key = db.parameters.symbol(sym::end).to_expr();

    Expression::Function(query::Function::JsonBuildObject(vec![
        (start_key, start_ms),
        (end_key, end_bound),
    ]))
}

/// Assembles a composite path as a `jsonb` object of its direct children, under their HashQL
/// field names.
fn eval_composite<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    fields: [(Symbol<'static>, EntityPath); N],
) -> Expression {
    Expression::Function(query::Function::JsonBuildObject(
        fields
            .into_iter()
            .map(|(name, path)| {
                (
                    db.parameters.symbol(name).to_expr(),
                    eval_entity_path(db, path),
                )
            })
            .collect(),
    ))
}

/// The `entity_editions.provenance` JSONB, which holds the edition's own keys beside the
/// provided ones.
fn edition_provenance<A: Allocator>(db: &mut DatabaseContext<'_, A>) -> Expression {
    Expression::ColumnReference(ColumnReference {
        correlation: Some(db.projections.entity_editions()),
        name: Column::EntityEditions(table::EntityEditions::Provenance).into(),
    })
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
        EntityPath::Properties => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_editions()),
            name: Column::EntityEditions(table::EntityEditions::Properties).into(),
        }),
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
        EntityPath::WebId => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.temporal_metadata()),
            name: Column::EntityTemporalMetadata(table::EntityTemporalMetadata::WebId).into(),
        }),
        EntityPath::EntityUuid => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.temporal_metadata()),
            name: Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EntityUuid).into(),
        }),
        EntityPath::DraftId => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.temporal_metadata()),
            name: Column::EntityTemporalMetadata(table::EntityTemporalMetadata::DraftId).into(),
        }),
        EntityPath::EditionId => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.temporal_metadata()),
            name: Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EditionId).into(),
        }),
        EntityPath::TemporalVersioning => eval_composite(
            db,
            [
                (sym::decision_time, EntityPath::DecisionTime),
                (sym::transaction_time, EntityPath::TransactionTime),
            ],
        ),
        EntityPath::DecisionTime => {
            let range = Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.temporal_metadata()),
                name: Column::EntityTemporalMetadata(table::EntityTemporalMetadata::DecisionTime)
                    .into(),
            });

            eval_tstzrange_as_left_closed_interval(db, range)
        }
        EntityPath::TransactionTime => {
            let range = Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.temporal_metadata()),
                name: Column::EntityTemporalMetadata(
                    table::EntityTemporalMetadata::TransactionTime,
                )
                .into(),
            });

            eval_tstzrange_as_left_closed_interval(db, range)
        }
        EntityPath::EntityTypeIds => db.projections.entity_type_ids(),
        EntityPath::Archived => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_editions()),
            name: Column::EntityEditions(table::EntityEditions::Archived).into(),
        }),
        EntityPath::Confidence => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_editions()),
            name: Column::EntityEditions(table::EntityEditions::Confidence).into(),
        }),
        EntityPath::ReadOnly => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_ids()),
            name: Column::EntityIds(table::EntityIds::ReadOnly).into(),
        }),
        EntityPath::CreatedById => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_ids()),
            name: Column::EntityIds(table::EntityIds::CreatedById).into(),
        }),
        EntityPath::CreatedAtTransactionTime => {
            Expression::Function(query::Function::ExtractEpochMs(Box::new(
                Expression::ColumnReference(ColumnReference {
                    correlation: Some(db.projections.entity_ids()),
                    name: Column::EntityIds(table::EntityIds::CreatedAtTransactionTime).into(),
                }),
            )))
        }
        EntityPath::CreatedAtDecisionTime => Expression::Function(query::Function::ExtractEpochMs(
            Box::new(Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.entity_ids()),
                name: Column::EntityIds(table::EntityIds::CreatedAtDecisionTime).into(),
            })),
        )),
        EntityPath::FirstNonDraftCreatedAtTransactionTime => eval_jsonb_timestamp_as_epoch_ms(
            &Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.entity_ids()),
                name: Column::EntityIds(table::EntityIds::Provenance).into(),
            }),
            "firstNonDraftCreatedAtTransactionTime",
        ),
        EntityPath::FirstNonDraftCreatedAtDecisionTime => eval_jsonb_timestamp_as_epoch_ms(
            &Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.entity_ids()),
                name: Column::EntityIds(table::EntityIds::Provenance).into(),
            }),
            "firstNonDraftCreatedAtDecisionTime",
        ),
        EntityPath::ProvenanceDeletion => {
            let entity_ids = db.projections.entity_ids();
            let column = |column| {
                Expression::ColumnReference(ColumnReference {
                    correlation: Some(entity_ids.clone()),
                    name: Column::EntityIds(column).into(),
                })
            };

            // `entity_ids_deletion_tombstone_total` keeps the three columns all set or all `NULL`.
            // `deleted_by_id` alone decides between `None` and the assembled value.
            let object = Expression::Function(query::Function::JsonBuildObject(vec![
                (
                    db.parameters.symbol(sym::deleted_by_id).to_expr(),
                    column(table::EntityIds::DeletedById),
                ),
                (
                    db.parameters
                        .symbol(sym::deleted_at_transaction_time)
                        .to_expr(),
                    Expression::Function(query::Function::ExtractEpochMs(Box::new(column(
                        table::EntityIds::DeletedAtTransactionTime,
                    )))),
                ),
                (
                    db.parameters
                        .symbol(sym::deleted_at_decision_time)
                        .to_expr(),
                    Expression::Function(query::Function::ExtractEpochMs(Box::new(column(
                        table::EntityIds::DeletedAtDecisionTime,
                    )))),
                ),
            ]));

            Expression::CaseWhen {
                conditions: vec![(
                    column(table::EntityIds::DeletedById).is_null(),
                    Expression::Constant(Constant::Null),
                )],
                else_result: Some(Box::new(object)),
            }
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
        EntityPath::EditionCreatedById => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_editions()),
            name: Column::EntityEditions(table::EntityEditions::CreatedById).into(),
        }),
        EntityPath::EditionArchivedById => Expression::Function(query::Function::JsonExtract(
            Box::new(edition_provenance(db)),
            PathToken::Field(Cow::Borrowed("archivedById")),
        )),
        EntityPath::EditionCreatedFromDraftId => {
            Expression::Function(query::Function::JsonExtract(
                Box::new(edition_provenance(db)),
                PathToken::Field(Cow::Borrowed("createdFromDraftId")),
            ))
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
        EntityPath::PropertyMetadata => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.entity_editions()),
            name: Column::EntityEditions(table::EntityEditions::PropertyMetadata).into(),
        }),
        EntityPath::LeftEntityWebId => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.left_entity()),
            name: Column::EntityHasLeftEntity(table::EntityHasLeftEntity::LeftEntityWebId).into(),
        }),
        EntityPath::LeftEntityUuid => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.left_entity()),
            name: Column::EntityHasLeftEntity(table::EntityHasLeftEntity::LeftEntityUuid).into(),
        }),
        EntityPath::RightEntityWebId => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.right_entity()),
            name: Column::EntityHasRightEntity(table::EntityHasRightEntity::RightEntityWebId)
                .into(),
        }),
        EntityPath::RightEntityUuid => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.right_entity()),
            name: Column::EntityHasRightEntity(table::EntityHasRightEntity::RightEntityUuid).into(),
        }),
        EntityPath::LeftEntityConfidence => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.left_entity()),
            name: Column::EntityHasLeftEntity(table::EntityHasLeftEntity::Confidence).into(),
        }),
        EntityPath::RightEntityConfidence => Expression::ColumnReference(ColumnReference {
            correlation: Some(db.projections.right_entity()),
            name: Column::EntityHasRightEntity(table::EntityHasRightEntity::Confidence).into(),
        }),
        EntityPath::LeftEntityProvenance => {
            let edge = eval_entity_path(db, EntityPath::LeftEntityUuid);
            let provenance = Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.left_entity()),
                name: Column::EntityHasLeftEntity(table::EntityHasLeftEntity::Provenance).into(),
            });
            eval_property_provenance(db, edge, &provenance)
        }
        EntityPath::RightEntityProvenance => {
            let edge = eval_entity_path(db, EntityPath::RightEntityUuid);
            let provenance = Expression::ColumnReference(ColumnReference {
                correlation: Some(db.projections.right_entity()),
                name: Column::EntityHasRightEntity(table::EntityHasRightEntity::Provenance).into(),
            });
            eval_property_provenance(db, edge, &provenance)
        }
    }
}
