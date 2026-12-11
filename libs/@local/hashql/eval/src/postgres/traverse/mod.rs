//! Mapping from logical entity fields to physical PostgreSQL columns.
//!
//! [`eval_entity_path`] translates [`EntityPath`] values from MIR traversal analysis into SQL
//! expressions over `entity_temporal_metadata`, `entity_editions`, `entity_ids`,
//! `entity_edition_cache`, and edge tables.

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, Constant, Expression,
    table::{self, EntityEditions, EntityIds, EntityTemporalMetadata},
};
use hashql_core::symbol::{Symbol, sym};
use hashql_mir::pass::execution::traversal::EntityPath;

use self::{
    provenance::{
        eval_actor_type, eval_jsonb_timestamp_as_epoch_ms, eval_origin_field, eval_origin_type,
        eval_property_provenance, eval_sources,
    },
    type_ids::eval_entity_type_ids,
};
use super::{
    DatabaseContext,
    coerce::{Coerce as _, JsonbElement},
};

mod provenance;
mod type_ids;

/// Builds a `jsonb` object under HashQL field names.
///
/// ```sql
/// jsonb_build_object($k1, <v1>, ...)
/// ```
///
/// A SQL `NULL` value becomes JSON `null`, which an optional field decodes as `None`.
pub(super) fn object<A: Allocator, const N: usize>(
    db: &mut DatabaseContext<'_, A>,
    fields: [(Symbol<'static>, Expression); N],
) -> Expression {
    Expression::json_build_object(
        fields
            .into_iter()
            .map(|(name, value)| (db.parameters.symbol(name).to_expr(), value)),
    )
}

/// Guards `value` with `NULL` when `stored` is `NULL`.
///
/// ```sql
/// CASE WHEN <stored> IS NULL THEN NULL ELSE <value> END
/// ```
pub(super) fn optional(stored: Expression, value: Expression) -> Expression {
    Expression::case_when(
        [(stored.is_null(), Expression::from(Constant::Null))],
        Some(value),
    )
}

enum EditionProvenancePath {
    Edition,
    CreatedById,
    ArchivedById,
    CreatedFromDraftId,
    Provided,
    ProvidedSources,
    ProvidedActorType,
    ProvidedOrigin,
    OriginType,
    OriginField(&'static str),
}

enum LinkEntityPath {
    LeftWebId,
    LeftUuid,
    RightWebId,
    RightUuid,
    LeftConfidence,
    RightConfidence,
    LeftProvenance,
    RightProvenance,
}

struct EntityTraversal<'db, 'heap, A: Allocator> {
    db: &'db mut DatabaseContext<'heap, A>,
}

impl<A: Allocator> EntityTraversal<'_, '_, A> {
    fn object<const N: usize>(&mut self, fields: [(Symbol<'static>, Expression); N]) -> Expression {
        object(self.db, fields)
    }

    fn temporal_metadata_column(&self, column: table::EntityTemporalMetadata) -> Expression {
        self.db.projections.temporal_metadata().column(&column)
    }

    fn edition_column(&mut self, column: table::EntityEditions) -> Expression {
        self.db.projections.entity_edition_column(column)
    }

    fn entity_ids_column(&mut self, column: table::EntityIds) -> Expression {
        self.db.projections.entity_ids().column(&column)
    }

    fn left_entity_column(&mut self, column: table::EntityHasLeftEntity) -> Expression {
        self.db.projections.left_entity().column(&column)
    }

    fn right_entity_column(&mut self, column: table::EntityHasRightEntity) -> Expression {
        self.db.projections.right_entity().column(&column)
    }

    fn edition_provenance(&mut self) -> Expression {
        self.edition_column(table::EntityEditions::Provenance)
    }

    /// Decomposes a temporal `tstzrange` column into a `LeftClosedTemporalInterval` `jsonb` object.
    ///
    /// ```sql
    /// jsonb_build_object(
    ///     'start', (extract(epoch from lower(range)) * 1000)::int8,
    ///     'end',   CASE WHEN upper_inf(range) THEN NULL
    ///                   ELSE (extract(epoch from upper(range)) * 1000)::int8
    ///              END
    /// )
    /// ```
    ///
    /// Epoch values are milliseconds since the Unix epoch, matching the HashQL `Timestamp`
    /// representation. The start bound is always inclusive, and `upper_inf` distinguishes an
    /// exclusive finite end bound from an unbounded `null` end bound.
    fn eval_temporal_range(&mut self, column: table::EntityTemporalMetadata) -> Expression {
        let range = self.temporal_metadata_column(column);
        let lower = Expression::from(query::Function::Lower(Box::new(range.clone())));
        let upper = Expression::from(query::Function::Upper(Box::new(range.clone())));
        let upper_inf = Expression::from(query::Function::UpperInf(Box::new(range)));

        let end = Expression::case_when(
            [(upper_inf, Expression::from(Constant::Null))],
            Some(upper.extract_epoch_ms()),
        );

        self.object([(sym::start, lower.extract_epoch_ms()), (sym::end, end)])
    }

    fn eval_entity_ids_timestamp(&mut self, key: &'static str) -> Expression {
        eval_jsonb_timestamp_as_epoch_ms(self.entity_ids_column(table::EntityIds::Provenance), key)
    }

    fn eval_provenance_deletion(&mut self) -> Expression {
        let entity_ids = self.db.projections.entity_ids();

        // `entity_ids_deletion_tombstone_total` keeps all three columns either set or `NULL`.
        let deletion = self.object([
            (
                sym::deleted_by_id,
                entity_ids.column(&table::EntityIds::DeletedById),
            ),
            (
                sym::deleted_at_transaction_time,
                entity_ids
                    .column(&table::EntityIds::DeletedAtTransactionTime)
                    .extract_epoch_ms(),
            ),
            (
                sym::deleted_at_decision_time,
                entity_ids
                    .column(&table::EntityIds::DeletedAtDecisionTime)
                    .extract_epoch_ms(),
            ),
        ]);

        optional(entity_ids.column(&table::EntityIds::DeletedById), deletion)
    }

    fn eval_link_entity(&mut self, path: &LinkEntityPath) -> Expression {
        use LinkEntityPath as Path;

        match *path {
            Path::LeftWebId => self.left_entity_column(table::EntityHasLeftEntity::LeftEntityWebId),
            Path::LeftUuid => self.left_entity_column(table::EntityHasLeftEntity::LeftEntityUuid),
            Path::RightWebId => {
                self.right_entity_column(table::EntityHasRightEntity::RightEntityWebId)
            }
            Path::RightUuid => {
                self.right_entity_column(table::EntityHasRightEntity::RightEntityUuid)
            }
            Path::LeftConfidence => self.left_entity_column(table::EntityHasLeftEntity::Confidence),
            Path::RightConfidence => {
                self.right_entity_column(table::EntityHasRightEntity::Confidence)
            }
            Path::LeftProvenance => {
                let edge = self.eval_link_entity(&Path::LeftUuid);
                let provenance = self.left_entity_column(table::EntityHasLeftEntity::Provenance);
                eval_property_provenance(self.db, edge, provenance)
            }
            Path::RightProvenance => {
                let edge = self.eval_link_entity(&Path::RightUuid);
                let provenance = self.right_entity_column(table::EntityHasRightEntity::Provenance);
                eval_property_provenance(self.db, edge, provenance)
            }
        }
    }

    fn eval_composite<const N: usize>(
        &mut self,
        fields: [(Symbol<'static>, EntityPath); N],
    ) -> Expression {
        let entries = fields.map(|(name, path)| {
            (
                name,
                JsonbElement::coerce(self.eval(path)).into_expression(),
            )
        });

        self.object(entries)
    }

    fn eval_edition_provenance(&mut self, path: &EditionProvenancePath) -> Expression {
        use EditionProvenancePath as Path;

        match *path {
            Path::Edition => self.eval_composite([
                (sym::created_by_id, EntityPath::EditionCreatedById),
                (sym::archived_by_id, EntityPath::EditionArchivedById),
                (
                    sym::created_from_draft_id,
                    EntityPath::EditionCreatedFromDraftId,
                ),
                (sym::provided, EntityPath::EditionProvided),
            ]),
            Path::CreatedById => self.edition_column(table::EntityEditions::CreatedById),
            Path::ArchivedById => self.edition_provenance().json_extract("archivedById"),
            Path::CreatedFromDraftId => {
                self.edition_provenance().json_extract("createdFromDraftId")
            }
            Path::Provided => self.eval_composite([
                (sym::sources, EntityPath::ProvidedSources),
                (sym::actor_type, EntityPath::ProvidedActorType),
                (sym::origin, EntityPath::ProvidedOrigin),
            ]),
            Path::ProvidedSources => {
                let provenance = self.edition_provenance();
                eval_sources(self.db, provenance)
            }
            Path::ProvidedActorType => {
                let provenance = self.edition_provenance();
                eval_actor_type(self.db, provenance)
            }
            Path::ProvidedOrigin => self.eval_composite([
                (sym::r#type, EntityPath::OriginType),
                (sym::id, EntityPath::OriginId),
                (sym::version, EntityPath::OriginVersion),
                (sym::semantic_version, EntityPath::OriginSemanticVersion),
                (sym::environment, EntityPath::OriginEnvironment),
                (sym::device_id, EntityPath::OriginDeviceId),
                (sym::session_id, EntityPath::OriginSessionId),
                (sym::api_key_public_id, EntityPath::OriginApiKeyPublicId),
                (sym::user_agent, EntityPath::OriginUserAgent),
            ]),
            Path::OriginType => {
                let provenance = self.edition_provenance();
                eval_origin_type(self.db, provenance)
            }
            Path::OriginField(key) => eval_origin_field(self.edition_provenance(), key),
        }
    }

    fn eval(&mut self, path: EntityPath) -> Expression {
        use EditionProvenancePath as Edition;
        use LinkEntityPath as Link;

        match path {
            EntityPath::Properties => self.edition_column(EntityEditions::Properties),
            EntityPath::Vectors => unreachable!(
                "entity vectors should never reach postgres compilation; the placement pass \
                 should have rejected this"
            ),
            EntityPath::RecordId => self.eval_composite([
                (sym::entity_id, EntityPath::EntityId),
                (sym::edition_id, EntityPath::EditionId),
            ]),
            EntityPath::EntityId => self.eval_composite([
                (sym::web_id, EntityPath::WebId),
                (sym::entity_uuid, EntityPath::EntityUuid),
                (sym::draft_id, EntityPath::DraftId),
            ]),
            EntityPath::WebId => self.temporal_metadata_column(EntityTemporalMetadata::WebId),
            EntityPath::EntityUuid => {
                self.temporal_metadata_column(EntityTemporalMetadata::EntityUuid)
            }
            EntityPath::DraftId => self.temporal_metadata_column(EntityTemporalMetadata::DraftId),
            EntityPath::EditionId => {
                self.temporal_metadata_column(EntityTemporalMetadata::EditionId)
            }
            EntityPath::TemporalVersioning => self.eval_composite([
                (sym::decision_time, EntityPath::DecisionTime),
                (sym::transaction_time, EntityPath::TransactionTime),
            ]),
            EntityPath::DecisionTime => {
                self.eval_temporal_range(EntityTemporalMetadata::DecisionTime)
            }
            EntityPath::TransactionTime => {
                self.eval_temporal_range(EntityTemporalMetadata::TransactionTime)
            }
            EntityPath::EntityTypeIds => eval_entity_type_ids(self.db),
            EntityPath::Archived => self.edition_column(EntityEditions::Archived),
            EntityPath::Confidence => self.edition_column(EntityEditions::Confidence),
            EntityPath::ReadOnly => self.entity_ids_column(EntityIds::ReadOnly),
            EntityPath::HackIsDraft => self.eval(EntityPath::DraftId).is_not_null(),
            EntityPath::CreatedById => self.entity_ids_column(EntityIds::CreatedById),
            EntityPath::CreatedAtTransactionTime => self
                .entity_ids_column(EntityIds::CreatedAtTransactionTime)
                .extract_epoch_ms(),
            EntityPath::CreatedAtDecisionTime => self
                .entity_ids_column(EntityIds::CreatedAtDecisionTime)
                .extract_epoch_ms(),
            EntityPath::FirstNonDraftCreatedAtTransactionTime => {
                self.eval_entity_ids_timestamp("firstNonDraftCreatedAtTransactionTime")
            }
            EntityPath::FirstNonDraftCreatedAtDecisionTime => {
                self.eval_entity_ids_timestamp("firstNonDraftCreatedAtDecisionTime")
            }
            EntityPath::ProvenanceDeletion => self.eval_provenance_deletion(),
            EntityPath::PropertyMetadata => self.edition_column(EntityEditions::PropertyMetadata),
            EntityPath::ProvenanceEdition => self.eval_edition_provenance(&Edition::Edition),
            EntityPath::EditionCreatedById => self.eval_edition_provenance(&Edition::CreatedById),
            EntityPath::EditionArchivedById => self.eval_edition_provenance(&Edition::ArchivedById),
            EntityPath::EditionCreatedFromDraftId => {
                self.eval_edition_provenance(&Edition::CreatedFromDraftId)
            }
            EntityPath::EditionProvided => self.eval_edition_provenance(&Edition::Provided),
            EntityPath::ProvidedSources => self.eval_edition_provenance(&Edition::ProvidedSources),
            EntityPath::ProvidedActorType => {
                self.eval_edition_provenance(&Edition::ProvidedActorType)
            }
            EntityPath::ProvidedOrigin => self.eval_edition_provenance(&Edition::ProvidedOrigin),
            EntityPath::OriginType => self.eval_edition_provenance(&Edition::OriginType),
            EntityPath::OriginId => self.eval_edition_provenance(&Edition::OriginField("id")),
            EntityPath::OriginVersion => {
                self.eval_edition_provenance(&Edition::OriginField("version"))
            }
            EntityPath::OriginSemanticVersion => {
                self.eval_edition_provenance(&Edition::OriginField("semanticVersion"))
            }
            EntityPath::OriginEnvironment => {
                self.eval_edition_provenance(&Edition::OriginField("environment"))
            }
            EntityPath::OriginDeviceId => {
                self.eval_edition_provenance(&Edition::OriginField("deviceId"))
            }
            EntityPath::OriginSessionId => {
                self.eval_edition_provenance(&Edition::OriginField("sessionId"))
            }
            EntityPath::OriginApiKeyPublicId => {
                self.eval_edition_provenance(&Edition::OriginField("apiKeyPublicId"))
            }
            EntityPath::OriginUserAgent => {
                self.eval_edition_provenance(&Edition::OriginField("userAgent"))
            }
            EntityPath::LeftEntityWebId => self.eval_link_entity(&Link::LeftWebId),
            EntityPath::LeftEntityUuid => self.eval_link_entity(&Link::LeftUuid),
            EntityPath::RightEntityWebId => self.eval_link_entity(&Link::RightWebId),
            EntityPath::RightEntityUuid => self.eval_link_entity(&Link::RightUuid),
            EntityPath::LeftEntityConfidence => self.eval_link_entity(&Link::LeftConfidence),
            EntityPath::RightEntityConfidence => self.eval_link_entity(&Link::RightConfidence),
            EntityPath::LeftEntityProvenance => self.eval_link_entity(&Link::LeftProvenance),
            EntityPath::RightEntityProvenance => self.eval_link_entity(&Link::RightProvenance),
        }
    }
}

/// Lowers an [`EntityPath`] to a SQL [`Expression`].
///
/// Requests table joins and allocates parameters on demand. Composite paths such as
/// [`EntityPath::RecordId`] assemble recursively from their constituent columns.
pub(crate) fn eval_entity_path<A: Allocator>(
    db: &mut DatabaseContext<'_, A>,
    path: EntityPath,
) -> Expression {
    EntityTraversal { db }.eval(path)
}
