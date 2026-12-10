use core::{debug_assert_matches, num::NonZero, ops::Bound};

use hashql_core::{
    id::{
        Id,
        bit_vec::{BitRelations as _, FiniteBitSet},
    },
    symbol::{ConstantSymbol, Symbol, sym},
    r#type::{TypeBuilder, TypeId, environment::Environment},
};

use super::{
    TraversalLattice, VertexType,
    access::{Access, AccessMode},
};
use crate::{
    body::place::{Projection, ProjectionKind},
    pass::{
        analysis::{
            dataflow::lattice::{HasBottom, HasTop, JoinSemiLattice},
            size_estimation::{InformationRange, InformationUnit},
        },
        execution::target::{TargetArray, TargetBitSet, TargetId},
    },
};

/// Shorthand for accessing a compile-time [`ConstantSymbol`] from the [`sym`] module.
macro_rules! sym {
    ($($sym:tt)::*) => {
        sym::$($sym)::*::CONST
    };
}

/// Builds the field path of `metadata.provenance.edition.provided`, followed by the given fields.
macro_rules! provided {
    ($($field:ident),*) => {
        &[
            sym::metadata,
            sym::provenance,
            sym::edition,
            sym::provided
            $(, sym::$field)*
        ]
    };
}

/// Resolved entity field path.
///
/// Each variant identifies a specific storage location in the entity schema. Consumers can
/// exhaustively match on this to generate backend-specific access (SQL expressions, placement
/// decisions, etc.) without duplicating path resolution logic.
#[derive(Debug, Copy, Clone, Id)]
#[id(const)]
pub enum EntityPath {
    /// `properties.*`: JSONB column in `entity_editions`.
    Properties,
    /// `encodings.vectors`: embedding backend.
    Vectors,

    /// `metadata.record_id`: composite of [`EntityId`] + [`EditionId`].
    ///
    /// [`EntityId`]: Self::EntityId
    /// [`EditionId`]: Self::EditionId
    RecordId,
    /// `metadata.record_id.entity_id`: composite of `web_id` + `entity_uuid` + `draft_id`.
    EntityId,
    /// `metadata.record_id.entity_id.web_id`: `entity_temporal_metadata.web_id`.
    WebId,
    /// `metadata.record_id.entity_id.entity_uuid`: `entity_temporal_metadata.entity_uuid`.
    EntityUuid,
    /// `metadata.record_id.entity_id.draft_id`: `entity_temporal_metadata.draft_id`.
    DraftId,
    /// `metadata.record_id.edition_id`: `entity_temporal_metadata.entity_edition_id`.
    EditionId,

    /// `metadata.temporal_versioning`: composite of [`DecisionTime`] + [`TransactionTime`].
    ///
    /// [`DecisionTime`]: Self::DecisionTime
    /// [`TransactionTime`]: Self::TransactionTime
    TemporalVersioning,
    /// `metadata.temporal_versioning.decision_time`: `entity_temporal_metadata.decision_time`.
    DecisionTime,
    /// `metadata.temporal_versioning.transaction_time`:
    /// `entity_temporal_metadata.transaction_time`.
    TransactionTime,

    /// `metadata.entity_type_ids`: `entity_is_of_type` table (via JOIN).
    EntityTypeIds,
    /// `metadata.archived`: `entity_editions.archived`.
    Archived,
    /// `metadata.read_only`: `entity_ids.read_only`.
    ReadOnly,
    /// `metadata.confidence`: `entity_editions.confidence`.
    Confidence,
    /// `metadata.provenance.created_by_id`: `entity_ids.created_by_id`.
    CreatedById,
    /// `metadata.provenance.created_at_transaction_time`:
    /// `entity_ids.created_at_transaction_time`.
    CreatedAtTransactionTime,
    /// `metadata.provenance.created_at_decision_time`: `entity_ids.created_at_decision_time`.
    CreatedAtDecisionTime,
    /// `metadata.provenance.first_non_draft_created_at_transaction_time`:
    /// `firstNonDraftCreatedAtTransactionTime` in the `entity_ids.provenance` JSONB.
    FirstNonDraftCreatedAtTransactionTime,
    /// `metadata.provenance.first_non_draft_created_at_decision_time`:
    /// `firstNonDraftCreatedAtDecisionTime` in the `entity_ids.provenance` JSONB.
    FirstNonDraftCreatedAtDecisionTime,
    /// `metadata.provenance.deletion`: the `entity_ids.deleted_*` columns, `None` while they
    /// are `NULL`.
    ///
    /// The deletion tombstone is assembled from its three columns. No path addresses them on
    /// their own, because `deletion` is an `Option` and a projection cannot reach through it.
    ProvenanceDeletion,
    /// `metadata.provenance.edition`: composite of [`EditionCreatedById`] +
    /// [`EditionArchivedById`] + [`EditionCreatedFromDraftId`] + [`EditionProvided`].
    ///
    /// [`EditionCreatedById`]: Self::EditionCreatedById
    /// [`EditionArchivedById`]: Self::EditionArchivedById
    /// [`EditionCreatedFromDraftId`]: Self::EditionCreatedFromDraftId
    /// [`EditionProvided`]: Self::EditionProvided
    ProvenanceEdition,
    /// `metadata.provenance.edition.created_by_id`: `entity_editions.created_by_id`.
    EditionCreatedById,
    /// `metadata.provenance.edition.archived_by_id`: `archivedById` in the
    /// `entity_editions.provenance` JSONB.
    EditionArchivedById,
    /// `metadata.provenance.edition.created_from_draft_id`: `createdFromDraftId` in the
    /// `entity_editions.provenance` JSONB.
    EditionCreatedFromDraftId,
    /// `metadata.provenance.edition.provided`: composite of [`ProvidedSources`] +
    /// [`ProvidedActorType`] + [`ProvidedOrigin`].
    ///
    /// [`ProvidedSources`]: Self::ProvidedSources
    /// [`ProvidedActorType`]: Self::ProvidedActorType
    /// [`ProvidedOrigin`]: Self::ProvidedOrigin
    EditionProvided,
    /// `metadata.provenance.edition.provided.sources`: `sources` in the
    /// `entity_editions.provenance` JSONB, the empty list while the key is absent.
    ProvidedSources,
    /// `metadata.provenance.edition.provided.actor_type`: `actorType` in the
    /// `entity_editions.provenance` JSONB.
    ProvidedActorType,
    /// `metadata.provenance.edition.provided.origin`: composite of the `origin` object's fields
    /// in the `entity_editions.provenance` JSONB.
    ProvidedOrigin,
    /// `metadata.provenance.edition.provided.origin.type`: the `type` tag of `origin`, with
    /// `stepIds` for a flow.
    OriginType,
    /// `metadata.provenance.edition.provided.origin.id`: `id` in `origin`.
    OriginId,
    /// `metadata.provenance.edition.provided.origin.version`: `version` in `origin`.
    OriginVersion,
    /// `metadata.provenance.edition.provided.origin.semantic_version`: `semanticVersion` in
    /// `origin`.
    OriginSemanticVersion,
    /// `metadata.provenance.edition.provided.origin.environment`: `environment` in `origin`.
    OriginEnvironment,
    /// `metadata.provenance.edition.provided.origin.device_id`: `deviceId` in `origin`.
    OriginDeviceId,
    /// `metadata.provenance.edition.provided.origin.session_id`: `sessionId` in `origin`.
    OriginSessionId,
    /// `metadata.provenance.edition.provided.origin.api_key_public_id`: `apiKeyPublicId` in
    /// `origin`.
    OriginApiKeyPublicId,
    /// `metadata.provenance.edition.provided.origin.user_agent`: `userAgent` in `origin`.
    OriginUserAgent,
    /// `metadata.properties.*`: JSONB (`property_metadata`) in `entity_editions`.
    PropertyMetadata,

    /// `link_data.left_entity_id.web_id`: `entity_edge.target_web_id` (via
    /// `entity_has_left_entity`).
    LeftEntityWebId,
    /// `link_data.left_entity_id.entity_uuid`: `entity_edge.target_entity_uuid` (via
    /// `entity_has_left_entity`).
    LeftEntityUuid,
    /// `link_data.right_entity_id.web_id`: `entity_edge.target_web_id` (via
    /// `entity_has_right_entity`).
    RightEntityWebId,
    /// `link_data.right_entity_id.entity_uuid`: `entity_edge.target_entity_uuid` (via
    /// `entity_has_right_entity`).
    RightEntityUuid,
    /// `link_data.left_entity_confidence`: `entity_edge.confidence` (via
    /// `entity_has_left_entity`).
    LeftEntityConfidence,
    /// `link_data.right_entity_confidence`: `entity_edge.confidence` (via
    /// `entity_has_right_entity`).
    RightEntityConfidence,
    /// `link_data.left_entity_provenance`: JSONB in `entity_edge.provenance` (via
    /// `entity_has_left_entity`).
    LeftEntityProvenance,
    /// `link_data.right_entity_provenance`: JSONB in `entity_edge.provenance` (via
    /// `entity_has_right_entity`).
    RightEntityProvenance,
}

/// Configuration for entity field transfer cost estimation.
///
/// Separates the variable-size components (properties, embeddings, provenance) from the
/// fixed-size schema fields. The fixed costs (UUIDs, timestamps, scalars) are constants on
/// [`EntityPath::estimate_size`]; this config provides the values that vary per entity type
/// or deployment.
#[derive(Debug, Copy, Clone)]
pub(crate) struct TransferCostConfig {
    /// Size of the entity's properties (the `T` parameter in `Entity<T>`).
    pub properties_size: InformationRange,
    /// Size of a single embedding vector.
    pub embedding_size: InformationRange,
    /// Size of the `sources` list in the `entity_editions.provenance` JSONB, which backs
    /// [`EntityPath::ProvidedSources`].
    ///
    /// Typically 0-2 items, each with optional entity ID, authors, location, and timestamps.
    pub edition_sources_size: InformationRange,
    /// Size of the `sources` list of the `PropertyProvenance` JSONB on entity edges
    /// (`entity_edge.provenance`).
    ///
    /// Incoming edges are always empty; outgoing edges carry the caller-provided provenance,
    /// typically 0-1 sources.
    pub edge_provenance_size: InformationRange,
    /// Divisor for estimating property metadata size from properties size.
    ///
    /// Property metadata stores per-key metadata (confidence, provenance) rather than values,
    /// so it is lighter than properties. The estimate is `properties_size / divisor`.
    ///
    /// This is a placeholder until the confirmed entity type set is available, at which point
    /// the metadata size can be computed directly from the property key count.
    pub property_metadata_divisor: NonZero<u32>,
    /// Multiplier for the cost of transferring an entity to a target.
    ///
    /// For example, if the multiplier for Postgres is 2, then transferring an entity to Postgres
    /// costs twice as much as transferring it to the interpreter.
    pub target_multiplier: TargetArray<NonZero<u16>>,
}

impl TransferCostConfig {
    /// Creates a config with the current HASH schema defaults.
    ///
    /// Uses the known embedding dimension (`vector(3072)`) and a metadata-to-properties ratio
    /// of 1:4. Provenance sizes are derived from the actual JSONB structures stored by the
    /// graph service. Only `properties_size` varies per entity type.
    #[must_use]
    pub(crate) const fn new(properties_size: InformationRange) -> Self {
        Self {
            properties_size,
            embedding_size: InformationRange::value(InformationUnit::new(3072)),
            edition_sources_size: InformationRange::new(
                InformationUnit::new(0),
                Bound::Included(InformationUnit::new(10)),
            ),
            edge_provenance_size: InformationRange::new(
                InformationUnit::new(0),
                Bound::Included(InformationUnit::new(10)),
            ),
            property_metadata_divisor: NonZero::new(4).expect("infallible"),
            target_multiplier: TargetArray::from_raw([NonZero::new(1).expect("infallible"); _]),
        }
    }
}

/// Integer type backing the [`FiniteBitSet`] for [`EntityPath`].
///
/// Must have at least as many bits as there are [`EntityPath`] variants (asserted below).
type FiniteBitSetWidth = u64;
const _: () = {
    assert!(
        (FiniteBitSetWidth::BITS as usize) >= core::mem::variant_count::<EntityPath>(),
        "entity path count exceeds finite bitset width"
    );
};

impl EntityPath {
    /// Resolves a sequence of field projections to an [`EntityPath`].
    ///
    /// Returns the resolved path together with the number of projections consumed, or `None`
    /// if the projections do not map to any known storage location.
    #[must_use]
    pub fn resolve(projections: &[Projection<'_>]) -> Option<(Self, usize)> {
        resolve(projections)
    }

    /// Returns a unique symbol identifying this path variant.
    ///
    /// Used as column aliases in SQL generation so the interpreter can locate
    /// result columns by name.
    #[must_use]
    pub const fn as_symbol(self) -> Symbol<'static> {
        match self {
            Self::Properties => sym::properties,
            Self::Vectors => sym::vectors,
            Self::RecordId => sym::record_id,
            Self::EntityId => sym::entity_id,
            Self::WebId => sym::web_id,
            Self::EntityUuid => sym::entity_uuid,
            Self::DraftId => sym::draft_id,
            Self::EditionId => sym::edition_id,
            Self::TemporalVersioning => sym::temporal_versioning,
            Self::DecisionTime => sym::decision_time,
            Self::TransactionTime => sym::transaction_time,
            Self::EntityTypeIds => sym::entity_type_ids,
            Self::Archived => sym::archived,
            Self::ReadOnly => sym::read_only,
            Self::Confidence => sym::confidence,
            Self::CreatedById => sym::created_by_id,
            Self::CreatedAtTransactionTime => sym::created_at_transaction_time,
            Self::CreatedAtDecisionTime => sym::created_at_decision_time,
            Self::FirstNonDraftCreatedAtTransactionTime => {
                sym::first_non_draft_created_at_transaction_time
            }
            Self::FirstNonDraftCreatedAtDecisionTime => {
                sym::first_non_draft_created_at_decision_time
            }
            Self::ProvenanceDeletion => sym::provenance_deletion,
            Self::ProvenanceEdition => sym::provenance_edition,
            Self::EditionCreatedById => sym::edition_created_by_id,
            Self::EditionArchivedById => sym::edition_archived_by_id,
            Self::EditionCreatedFromDraftId => sym::edition_created_from_draft_id,
            Self::EditionProvided => sym::edition_provided,
            Self::ProvidedSources => sym::provided_sources,
            Self::ProvidedActorType => sym::provided_actor_type,
            Self::ProvidedOrigin => sym::provided_origin,
            Self::OriginType => sym::origin_type,
            Self::OriginId => sym::origin_id,
            Self::OriginVersion => sym::origin_version,
            Self::OriginSemanticVersion => sym::origin_semantic_version,
            Self::OriginEnvironment => sym::origin_environment,
            Self::OriginDeviceId => sym::origin_device_id,
            Self::OriginSessionId => sym::origin_session_id,
            Self::OriginApiKeyPublicId => sym::origin_api_key_public_id,
            Self::OriginUserAgent => sym::origin_user_agent,
            Self::PropertyMetadata => sym::property_metadata,
            Self::LeftEntityWebId => sym::left_entity_web_id,
            Self::LeftEntityUuid => sym::left_entity_uuid,
            Self::RightEntityWebId => sym::right_entity_web_id,
            Self::RightEntityUuid => sym::right_entity_uuid,
            Self::LeftEntityConfidence => sym::left_entity_confidence,
            Self::RightEntityConfidence => sym::right_entity_confidence,
            Self::LeftEntityProvenance => sym::left_entity_provenance,
            Self::RightEntityProvenance => sym::right_entity_provenance,
        }
    }

    /// The sequence of struct field names from the entity root to this path's position
    /// in the type hierarchy.
    ///
    /// Each element corresponds to a field name in a nested struct. For example,
    /// [`WebId`](Self::WebId) returns `[metadata, record_id, entity_id, web_id]`,
    /// meaning the resolution walks: `Entity` → `metadata` field → `EntityMetadata` →
    /// `record_id` field → `EntityRecordId` → `entity_id` field → `EntityId` → `web_id` field.
    #[must_use]
    pub const fn field_path(self) -> &'static [Symbol<'static>] {
        match self {
            Self::Properties => &[sym::properties],
            Self::Vectors => &[sym::encodings, sym::vectors],
            Self::RecordId => &[sym::metadata, sym::record_id],
            Self::EntityId => &[sym::metadata, sym::record_id, sym::entity_id],
            Self::WebId => &[sym::metadata, sym::record_id, sym::entity_id, sym::web_id],
            Self::EntityUuid => &[
                sym::metadata,
                sym::record_id,
                sym::entity_id,
                sym::entity_uuid,
            ],
            Self::DraftId => &[sym::metadata, sym::record_id, sym::entity_id, sym::draft_id],
            Self::EditionId => &[sym::metadata, sym::record_id, sym::edition_id],
            Self::TemporalVersioning => &[sym::metadata, sym::temporal_versioning],
            Self::DecisionTime => &[sym::metadata, sym::temporal_versioning, sym::decision_time],
            Self::TransactionTime => &[
                sym::metadata,
                sym::temporal_versioning,
                sym::transaction_time,
            ],
            Self::EntityTypeIds => &[sym::metadata, sym::entity_type_ids],
            Self::Archived => &[sym::metadata, sym::archived],
            Self::ReadOnly => &[sym::metadata, sym::read_only],
            Self::Confidence => &[sym::metadata, sym::confidence],
            Self::CreatedById => &[sym::metadata, sym::provenance, sym::created_by_id],
            Self::CreatedAtTransactionTime => &[
                sym::metadata,
                sym::provenance,
                sym::created_at_transaction_time,
            ],
            Self::CreatedAtDecisionTime => &[
                sym::metadata,
                sym::provenance,
                sym::created_at_decision_time,
            ],
            Self::FirstNonDraftCreatedAtTransactionTime => &[
                sym::metadata,
                sym::provenance,
                sym::first_non_draft_created_at_transaction_time,
            ],
            Self::FirstNonDraftCreatedAtDecisionTime => &[
                sym::metadata,
                sym::provenance,
                sym::first_non_draft_created_at_decision_time,
            ],
            Self::ProvenanceDeletion => &[sym::metadata, sym::provenance, sym::deletion],
            Self::ProvenanceEdition => &[sym::metadata, sym::provenance, sym::edition],
            Self::EditionCreatedById => &[
                sym::metadata,
                sym::provenance,
                sym::edition,
                sym::created_by_id,
            ],
            Self::EditionArchivedById => &[
                sym::metadata,
                sym::provenance,
                sym::edition,
                sym::archived_by_id,
            ],
            Self::EditionCreatedFromDraftId => &[
                sym::metadata,
                sym::provenance,
                sym::edition,
                sym::created_from_draft_id,
            ],
            Self::EditionProvided => provided![],
            Self::ProvidedSources => provided![sources],
            Self::ProvidedActorType => provided![actor_type],
            Self::ProvidedOrigin => provided![origin],
            Self::OriginType => provided![origin, r#type],
            Self::OriginId => provided![origin, id],
            Self::OriginVersion => provided![origin, version],
            Self::OriginSemanticVersion => provided![origin, semantic_version],
            Self::OriginEnvironment => provided![origin, environment],
            Self::OriginDeviceId => provided![origin, device_id],
            Self::OriginSessionId => provided![origin, session_id],
            Self::OriginApiKeyPublicId => provided![origin, api_key_public_id],
            Self::OriginUserAgent => provided![origin, user_agent],
            Self::PropertyMetadata => &[sym::metadata, sym::properties],
            Self::LeftEntityWebId => &[sym::link_data, sym::left_entity_id, sym::web_id],
            Self::LeftEntityUuid => &[sym::link_data, sym::left_entity_id, sym::entity_uuid],
            Self::RightEntityWebId => &[sym::link_data, sym::right_entity_id, sym::web_id],
            Self::RightEntityUuid => &[sym::link_data, sym::right_entity_id, sym::entity_uuid],
            Self::LeftEntityConfidence => &[sym::link_data, sym::left_entity_confidence],
            Self::RightEntityConfidence => &[sym::link_data, sym::right_entity_confidence],
            Self::LeftEntityProvenance => &[sym::link_data, sym::left_entity_provenance],
            Self::RightEntityProvenance => &[sym::link_data, sym::right_entity_provenance],
        }
    }

    /// Returns the type of this path.
    ///
    /// Every path except [`Properties`](Self::Properties) has a fixed type that does not
    /// depend on the entity being queried. This method is a convenience for callers that
    /// know the path is not `Properties`.
    ///
    /// # Panics
    ///
    /// Panics if called on [`Properties`](Self::Properties), which has no fixed type.
    pub fn expect_type(self, env: &Environment<'_>) -> TypeId {
        self.resolve_type(env)
            .expect("called `expect_type` on `Properties`, which has no fixed type")
    }

    /// Returns the type of this path, or `None` for [`Properties`](Self::Properties).
    ///
    /// Every path except `Properties` has a fixed type determined by the entity schema:
    /// it doesn't depend on which `Entity<T>` is being queried. `Properties` returns `None`
    /// because its type is the generic `T` parameter, which varies per entity type.
    ///
    /// Types are constructed from the canonical factory functions in the standard library,
    /// ensuring they match the definitions registered by the module system.
    ///
    /// The type is the one the standard library's `Entity` has at [`Self::field_path`], where an
    /// `Option` on the way stands for the value it holds. [`DraftId`](Self::DraftId) alone resolves
    /// to the type of a draft ID that is present, without the `Option` of its field.
    pub fn resolve_type(self, env: &Environment<'_>) -> Option<TypeId> {
        use hashql_core::module::std_lib::{
            core::option::types as option,
            graph::{
                temporal::types as temporal,
                types::{
                    knowledge::entity::types as entity,
                    ontology::types as ontology,
                    principal::{actor::types as actor, actor_group::web::types as web},
                    provenance::types as provenance,
                },
            },
        };

        let ty = TypeBuilder::synthetic(env);

        let r#type = match self {
            Self::Properties => return None,
            Self::Vectors => ty.unknown(),
            Self::RecordId => entity::record_id(&ty, None),
            Self::EntityId => entity::entity_id(&ty, None),
            Self::WebId | Self::LeftEntityWebId | Self::RightEntityWebId => web::web_id(&ty, None),
            Self::EntityUuid | Self::LeftEntityUuid | Self::RightEntityUuid => {
                entity::entity_uuid(&ty, None)
            }
            Self::DraftId => entity::draft_id(&ty, None),
            Self::EditionId => entity::entity_edition_id(&ty, None),
            Self::TemporalVersioning => entity::temporal_metadata(&ty, None),
            Self::DecisionTime => {
                let interval = temporal::left_closed_temporal_interval(&ty);
                temporal::decision_time(&ty, interval)
            }
            Self::TransactionTime => {
                let interval = temporal::left_closed_temporal_interval(&ty);
                temporal::transaction_time(&ty, interval)
            }
            Self::EntityTypeIds => ty.list(ontology::versioned_url(&ty, None)),
            Self::Archived | Self::ReadOnly => ty.boolean(),
            Self::Confidence | Self::LeftEntityConfidence | Self::RightEntityConfidence => {
                option::option(&ty, entity::confidence(&ty))
            }
            Self::CreatedById | Self::EditionCreatedById => actor::actor_entity_uuid(&ty, None),
            Self::CreatedAtTransactionTime => {
                temporal::transaction_time(&ty, temporal::timestamp(&ty))
            }
            Self::CreatedAtDecisionTime => temporal::decision_time(&ty, temporal::timestamp(&ty)),
            Self::FirstNonDraftCreatedAtTransactionTime => option::option(
                &ty,
                temporal::transaction_time(&ty, temporal::timestamp(&ty)),
            ),
            Self::FirstNonDraftCreatedAtDecisionTime => {
                option::option(&ty, temporal::decision_time(&ty, temporal::timestamp(&ty)))
            }
            Self::ProvenanceDeletion => {
                option::option(&ty, entity::entity_deletion_provenance(&ty, None))
            }
            Self::ProvenanceEdition => entity::entity_edition_provenance(&ty, None),
            Self::EditionArchivedById => option::option(&ty, actor::actor_entity_uuid(&ty, None)),
            Self::EditionCreatedFromDraftId => option::option(&ty, entity::draft_id(&ty, None)),
            Self::EditionProvided => entity::provided_entity_edition_provenance(&ty, None),
            Self::ProvidedSources => ty.list(provenance::source_provenance(&ty, None)),
            Self::ProvidedActorType => actor::actor_type(&ty),
            Self::ProvidedOrigin => provenance::origin_provenance(&ty),
            Self::OriginType => provenance::origin_type(&ty),
            Self::OriginId
            | Self::OriginVersion
            | Self::OriginEnvironment
            | Self::OriginDeviceId
            | Self::OriginSessionId
            | Self::OriginApiKeyPublicId => option::option(&ty, ty.string()),
            Self::OriginSemanticVersion => option::option(&ty, provenance::semantic_version(&ty)),
            Self::OriginUserAgent => option::option(&ty, provenance::user_agent(&ty)),
            Self::PropertyMetadata => entity::property_object_metadata(&ty),
            Self::LeftEntityProvenance | Self::RightEntityProvenance => {
                entity::property_provenance(&ty, None)
            }
        };

        Some(r#type)
    }

    /// Returns the set of execution targets that natively serve this path.
    pub(crate) const fn origin(self) -> TargetBitSet {
        let mut set = TargetBitSet::new_empty(TargetId::VARIANT_COUNT_U32);

        match self.access() {
            Access::Postgres(_) => set.insert(TargetId::Postgres),
            Access::Embedding(_) => set.insert(TargetId::Embedding),
        }

        set
    }

    /// Returns the backend access mode for this path.
    pub(crate) const fn access(self) -> Access {
        match self {
            Self::Vectors => Access::Embedding(AccessMode::Direct),

            Self::RecordId
            | Self::EntityId
            | Self::TemporalVersioning
            | Self::ProvenanceDeletion
            | Self::ProvenanceEdition
            | Self::EditionProvided
            | Self::ProvidedOrigin => Access::Postgres(AccessMode::Composite),

            Self::Properties
            | Self::WebId
            | Self::EntityUuid
            | Self::DraftId
            | Self::EditionId
            | Self::DecisionTime
            | Self::TransactionTime
            | Self::EntityTypeIds
            | Self::Archived
            | Self::ReadOnly
            | Self::Confidence
            | Self::CreatedById
            | Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime
            | Self::FirstNonDraftCreatedAtTransactionTime
            | Self::FirstNonDraftCreatedAtDecisionTime
            | Self::EditionCreatedById
            | Self::EditionArchivedById
            | Self::EditionCreatedFromDraftId
            | Self::ProvidedSources
            | Self::ProvidedActorType
            | Self::OriginType
            | Self::OriginId
            | Self::OriginVersion
            | Self::OriginSemanticVersion
            | Self::OriginEnvironment
            | Self::OriginDeviceId
            | Self::OriginSessionId
            | Self::OriginApiKeyPublicId
            | Self::OriginUserAgent
            | Self::PropertyMetadata
            | Self::LeftEntityWebId
            | Self::LeftEntityUuid
            | Self::RightEntityWebId
            | Self::RightEntityUuid
            | Self::LeftEntityConfidence
            | Self::RightEntityConfidence
            | Self::LeftEntityProvenance
            | Self::RightEntityProvenance => Access::Postgres(AccessMode::Direct),
        }
    }

    /// Returns the transitive children of this path in the composite hierarchy.
    ///
    /// Composites cover their children: [`RecordId`](Self::RecordId) covers
    /// [`EntityId`](Self::EntityId) and all of its children, plus [`EditionId`](Self::EditionId).
    /// Leaf paths return an empty slice.
    const fn children(self) -> &'static [Self] {
        match self {
            Self::RecordId => &[
                Self::EntityId,
                Self::WebId,
                Self::EntityUuid,
                Self::DraftId,
                Self::EditionId,
            ],
            Self::EntityId => &[Self::WebId, Self::EntityUuid, Self::DraftId],
            Self::TemporalVersioning => &[Self::DecisionTime, Self::TransactionTime],
            Self::ProvenanceEdition => &[
                Self::EditionCreatedById,
                Self::EditionArchivedById,
                Self::EditionCreatedFromDraftId,
                Self::EditionProvided,
                Self::ProvidedSources,
                Self::ProvidedActorType,
                Self::ProvidedOrigin,
                Self::OriginType,
                Self::OriginId,
                Self::OriginVersion,
                Self::OriginSemanticVersion,
                Self::OriginEnvironment,
                Self::OriginDeviceId,
                Self::OriginSessionId,
                Self::OriginApiKeyPublicId,
                Self::OriginUserAgent,
            ],
            Self::EditionProvided => &[
                Self::ProvidedSources,
                Self::ProvidedActorType,
                Self::ProvidedOrigin,
                Self::OriginType,
                Self::OriginId,
                Self::OriginVersion,
                Self::OriginSemanticVersion,
                Self::OriginEnvironment,
                Self::OriginDeviceId,
                Self::OriginSessionId,
                Self::OriginApiKeyPublicId,
                Self::OriginUserAgent,
            ],
            Self::ProvidedOrigin => &[
                Self::OriginType,
                Self::OriginId,
                Self::OriginVersion,
                Self::OriginSemanticVersion,
                Self::OriginEnvironment,
                Self::OriginDeviceId,
                Self::OriginSessionId,
                Self::OriginApiKeyPublicId,
                Self::OriginUserAgent,
            ],
            Self::Properties
            | Self::Vectors
            | Self::WebId
            | Self::EntityUuid
            | Self::DraftId
            | Self::EditionId
            | Self::DecisionTime
            | Self::TransactionTime
            | Self::EntityTypeIds
            | Self::Archived
            | Self::ReadOnly
            | Self::Confidence
            | Self::CreatedById
            | Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime
            | Self::FirstNonDraftCreatedAtTransactionTime
            | Self::FirstNonDraftCreatedAtDecisionTime
            | Self::ProvenanceDeletion
            | Self::EditionCreatedById
            | Self::EditionArchivedById
            | Self::EditionCreatedFromDraftId
            | Self::ProvidedSources
            | Self::ProvidedActorType
            | Self::OriginType
            | Self::OriginId
            | Self::OriginVersion
            | Self::OriginSemanticVersion
            | Self::OriginEnvironment
            | Self::OriginDeviceId
            | Self::OriginSessionId
            | Self::OriginApiKeyPublicId
            | Self::OriginUserAgent
            | Self::PropertyMetadata
            | Self::LeftEntityWebId
            | Self::LeftEntityUuid
            | Self::RightEntityWebId
            | Self::RightEntityUuid
            | Self::LeftEntityConfidence
            | Self::RightEntityConfidence
            | Self::LeftEntityProvenance
            | Self::RightEntityProvenance => &[],
        }
    }

    /// Returns the ancestor composites of this path, nearest first.
    ///
    /// For example, [`WebId`](Self::WebId) has ancestors
    /// [`EntityId`](Self::EntityId) and [`RecordId`](Self::RecordId).
    /// Top-level paths return an empty slice.
    pub(crate) const fn ancestors(self) -> &'static [Self] {
        match self {
            Self::WebId | Self::EntityUuid | Self::DraftId => &[Self::EntityId, Self::RecordId],
            Self::EntityId | Self::EditionId => &[Self::RecordId],
            Self::DecisionTime | Self::TransactionTime => &[Self::TemporalVersioning],
            Self::EditionCreatedById
            | Self::EditionArchivedById
            | Self::EditionCreatedFromDraftId
            | Self::EditionProvided => &[Self::ProvenanceEdition],
            Self::ProvidedSources | Self::ProvidedActorType | Self::ProvidedOrigin => {
                &[Self::EditionProvided, Self::ProvenanceEdition]
            }
            Self::OriginType
            | Self::OriginId
            | Self::OriginVersion
            | Self::OriginSemanticVersion
            | Self::OriginEnvironment
            | Self::OriginDeviceId
            | Self::OriginSessionId
            | Self::OriginApiKeyPublicId
            | Self::OriginUserAgent => &[
                Self::ProvidedOrigin,
                Self::EditionProvided,
                Self::ProvenanceEdition,
            ],
            Self::Properties
            | Self::Vectors
            | Self::RecordId
            | Self::TemporalVersioning
            | Self::EntityTypeIds
            | Self::Archived
            | Self::ReadOnly
            | Self::Confidence
            | Self::CreatedById
            | Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime
            | Self::FirstNonDraftCreatedAtTransactionTime
            | Self::FirstNonDraftCreatedAtDecisionTime
            | Self::ProvenanceDeletion
            | Self::ProvenanceEdition
            | Self::PropertyMetadata
            | Self::LeftEntityWebId
            | Self::LeftEntityUuid
            | Self::RightEntityWebId
            | Self::RightEntityUuid
            | Self::LeftEntityConfidence
            | Self::RightEntityConfidence
            | Self::LeftEntityProvenance
            | Self::RightEntityProvenance => &[],
        }
    }

    /// Returns the estimated transfer size for this path in information units.
    ///
    /// Fixed-size fields (UUIDs, timestamps, scalars) return known constants derived from the
    /// entity schema. [`Properties`](Self::Properties) depends on the entity's type parameter.
    /// [`PropertyMetadata`](Self::PropertyMetadata) is estimated at 1/4 of properties size,
    /// since it stores lightweight per-property-key metadata rather than values.
    pub(crate) fn estimate_size(self, config: &TransferCostConfig) -> InformationRange {
        #[expect(clippy::match_same_arms, reason = "readability")]
        #[expect(clippy::integer_division)]
        match self {
            Self::Properties => config.properties_size,
            Self::PropertyMetadata => {
                let divisor = config.property_metadata_divisor;
                let min = InformationUnit::new(config.properties_size.min().as_u32() / divisor);
                config.properties_size.inclusive_max().map_or_else(
                    || InformationRange::new(min, Bound::Unbounded),
                    |max| {
                        InformationRange::new(
                            min,
                            Bound::Included(InformationUnit::new(max.as_u32() / divisor)),
                        )
                    },
                )
            }

            Self::Vectors => config.embedding_size,

            // Composites: sum of leaf children
            Self::RecordId => InformationRange::value(InformationUnit::new(4)),
            Self::EntityId => InformationRange::value(InformationUnit::new(3)),
            Self::TemporalVersioning => InformationRange::value(InformationUnit::new(4)),
            Self::ProvenanceEdition => {
                let mut size = Self::EditionCreatedById.estimate_size(config);
                size += Self::EditionArchivedById.estimate_size(config);
                size += Self::EditionCreatedFromDraftId.estimate_size(config);
                size += Self::EditionProvided.estimate_size(config);
                size
            }
            Self::EditionProvided => {
                let mut size = Self::ProvidedSources.estimate_size(config);
                size += Self::ProvidedActorType.estimate_size(config);
                size += Self::ProvidedOrigin.estimate_size(config);
                size
            }
            Self::ProvidedOrigin => {
                let mut size = Self::OriginType.estimate_size(config);
                size += Self::OriginId.estimate_size(config);
                size += Self::OriginVersion.estimate_size(config);
                size += Self::OriginSemanticVersion.estimate_size(config);
                size += Self::OriginEnvironment.estimate_size(config);
                size += Self::OriginDeviceId.estimate_size(config);
                size += Self::OriginSessionId.estimate_size(config);
                size += Self::OriginApiKeyPublicId.estimate_size(config);
                size += Self::OriginUserAgent.estimate_size(config);
                size
            }

            // UUID fields
            Self::WebId
            | Self::EntityUuid
            | Self::DraftId
            | Self::EditionId
            | Self::LeftEntityWebId
            | Self::LeftEntityUuid
            | Self::RightEntityWebId
            | Self::RightEntityUuid
            | Self::CreatedById
            | Self::EditionCreatedById => InformationRange::one(),

            // Temporal intervals (start + end timestamps)
            Self::DecisionTime | Self::TransactionTime => {
                InformationRange::value(InformationUnit::new(2))
            }

            // Type ID list (variable length, at least one type)
            Self::EntityTypeIds => InformationRange::new(InformationUnit::new(1), Bound::Unbounded),

            // Scalar metadata
            Self::Archived
            | Self::ReadOnly
            | Self::Confidence
            | Self::LeftEntityConfidence
            | Self::RightEntityConfidence
            | Self::CreatedAtTransactionTime
            | Self::CreatedAtDecisionTime
            | Self::ProvidedActorType
            | Self::OriginType => InformationRange::one(),

            // Optional scalars, absent until set
            Self::FirstNonDraftCreatedAtTransactionTime
            | Self::FirstNonDraftCreatedAtDecisionTime
            | Self::EditionArchivedById
            | Self::EditionCreatedFromDraftId
            | Self::OriginId
            | Self::OriginVersion
            | Self::OriginSemanticVersion
            | Self::OriginEnvironment
            | Self::OriginDeviceId
            | Self::OriginSessionId
            | Self::OriginApiKeyPublicId
            | Self::OriginUserAgent => InformationRange::new(
                InformationUnit::new(0),
                Bound::Included(InformationUnit::new(1)),
            ),

            // Deletion tombstone: three scalars, all present or all absent
            Self::ProvenanceDeletion => InformationRange::new(
                InformationUnit::new(0),
                Bound::Included(InformationUnit::new(3)),
            ),

            // Provenance: edition and edge have Vec<SourceProvenance>, sized from config
            Self::ProvidedSources => config.edition_sources_size,
            Self::LeftEntityProvenance | Self::RightEntityProvenance => config.edge_provenance_size,
        }
    }

    /// Returns `true` if this path targets a JSONB column that allows arbitrary sub-paths.
    const fn is_jsonb(self) -> bool {
        matches!(
            self,
            Self::Properties
                | Self::ProvidedSources
                | Self::PropertyMetadata
                | Self::LeftEntityProvenance
                | Self::RightEntityProvenance
        )
    }
}

/// Paths that have at least one ancestor composite, collected at compile time.
///
/// Used to compute [`EntityPathBitSet::TOP`] by removing children that are subsumed by
/// their ancestor composites.
const HAS_ANCESTORS: [EntityPath; HAS_ANCESTOR_COUNT] = {
    let mut out = [EntityPath::Archived; HAS_ANCESTOR_COUNT];

    let mut index = 0;
    let mut ptr = 0;
    let paths = EntityPath::all();

    while ptr < paths.len() {
        if !paths[ptr].ancestors().is_empty() {
            out[index] = paths[ptr];
            index += 1;
        }

        ptr += 1;
    }

    out
};
/// Number of [`EntityPath`] variants that have at least one ancestor composite.
const HAS_ANCESTOR_COUNT: usize = {
    let mut count = 0;
    let mut index = 0;
    let paths = EntityPath::all();

    while index < paths.len() {
        if !paths[index].ancestors().is_empty() {
            count += 1;
        }

        index += 1;
    }

    count
};

/// Bitset of [`EntityPath`] values with composite swallowing.
///
/// Insertions respect the composite hierarchy: inserting a composite removes its children,
/// and inserting a child when its ancestor is already present is a no-op. The lattice top
/// contains exactly the root-level and childless paths.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct EntityPathBitSet(FiniteBitSet<EntityPath, FiniteBitSetWidth>);

impl EntityPathBitSet {
    const BOTTOM: Self = Self::new_empty();
    #[expect(clippy::cast_possible_truncation)]
    const TOP: Self = {
        let mut set = FiniteBitSet::new_empty(core::mem::variant_count::<EntityPath>() as u32);

        set.insert_range(.., core::mem::variant_count::<EntityPath>());

        let mut index = 0;
        while index < HAS_ANCESTOR_COUNT {
            set.remove(HAS_ANCESTORS[index]);
            index += 1;
        }

        Self(set)
    };

    /// Creates an empty bitset with no paths set.
    #[expect(clippy::cast_possible_truncation)]
    #[must_use]
    pub const fn new_empty() -> Self {
        Self(FiniteBitSet::new_empty(
            core::mem::variant_count::<EntityPath>() as u32,
        ))
    }

    /// Inserts this path into `bitset` with composite swallowing.
    ///
    /// If an ancestor composite is already present, the insertion is a no-op (the ancestor
    /// already implies this path). If this path is a composite, any children already in the
    /// set are removed (the composite subsumes them).
    pub(crate) fn insert(&mut self, path: EntityPath) {
        for &ancestor in path.ancestors() {
            if self.0.contains(ancestor) {
                return;
            }
        }

        self.0.insert(path);

        for &child in path.children() {
            self.0.remove(child);
        }
    }

    /// Returns `true` if `path` is present in the bitset.
    #[must_use]
    pub(crate) const fn contains(self, path: EntityPath) -> bool {
        self.0.contains(path)
    }

    /// Re-applies composite swallowing after a raw union.
    ///
    /// Removes any path whose ancestor composite is also present in the set.
    fn normalize(&mut self) {
        for path in &self.0 {
            for &ancestor in path.ancestors() {
                if self.0.contains(ancestor) {
                    self.0.remove(path);
                }
            }
        }
    }

    #[inline]
    pub(crate) const fn insert_all(&mut self) {
        *self = Self::TOP;
    }
}

impl HasTop<EntityPathBitSet> for TraversalLattice {
    fn top(&self) -> EntityPathBitSet {
        debug_assert_matches!(self.vertex(), VertexType::Entity);
        EntityPathBitSet::TOP
    }

    fn is_top(&self, value: &EntityPathBitSet) -> bool {
        debug_assert_matches!(self.vertex(), VertexType::Entity);
        *value == EntityPathBitSet::TOP
    }
}

impl HasBottom<EntityPathBitSet> for TraversalLattice {
    fn bottom(&self) -> EntityPathBitSet {
        debug_assert_matches!(self.vertex(), VertexType::Entity);
        EntityPathBitSet::BOTTOM
    }

    fn is_bottom(&self, value: &EntityPathBitSet) -> bool {
        debug_assert_matches!(self.vertex(), VertexType::Entity);
        *value == EntityPathBitSet::BOTTOM
    }
}

impl JoinSemiLattice<EntityPathBitSet> for TraversalLattice {
    fn join(&self, lhs: &mut EntityPathBitSet, rhs: &EntityPathBitSet) -> bool {
        debug_assert_matches!(self.vertex(), VertexType::Entity);

        let mut new = *lhs;

        new.0.union(&rhs.0);
        new.normalize();

        let has_changed = new != *lhs;
        *lhs = new;
        has_changed
    }

    fn join_owned(&self, mut lhs: EntityPathBitSet, rhs: &EntityPathBitSet) -> EntityPathBitSet
    where
        EntityPathBitSet: Sized,
    {
        debug_assert_matches!(self.vertex(), VertexType::Entity);

        lhs.0.union(&rhs.0);
        lhs.normalize();

        lhs
    }
}

const impl core::ops::Deref for EntityPathBitSet {
    type Target = FiniteBitSet<EntityPath, FiniteBitSetWidth>;

    #[inline]
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

/// Extracts the field name from the projection at `*index`, advancing the index on success.
///
/// Returns `None` if the projection is not a [`FieldByName`](ProjectionKind::FieldByName)
/// or if `*index` is out of bounds.
#[inline]
fn project(projections: &[Projection<'_>], index: &mut usize) -> Option<ConstantSymbol> {
    let projection = projections.get(*index).and_then(|projection| {
        if let ProjectionKind::FieldByName(name) = projection.kind {
            name.as_constant()
        } else {
            None
        }
    });

    if projection.is_some() {
        *index += 1;
    }

    projection
}

/// Resolves the projections below `metadata.provenance.edition.provided`, starting at `*index`.
fn resolve_provided(projections: &[Projection<'_>], index: &mut usize) -> Option<EntityPath> {
    if *index >= projections.len() {
        return Some(EntityPath::EditionProvided);
    }

    let path = match project(projections, index)? {
        sym!(sources) => EntityPath::ProvidedSources,
        sym!(actor_type) => EntityPath::ProvidedActorType,
        sym!(origin) => {
            if *index >= projections.len() {
                return Some(EntityPath::ProvidedOrigin);
            }

            match project(projections, index)? {
                sym!(r#type) => EntityPath::OriginType,
                sym!(id) => EntityPath::OriginId,
                sym!(version) => EntityPath::OriginVersion,
                sym!(semantic_version) => EntityPath::OriginSemanticVersion,
                sym!(environment) => EntityPath::OriginEnvironment,
                sym!(device_id) => EntityPath::OriginDeviceId,
                sym!(session_id) => EntityPath::OriginSessionId,
                sym!(api_key_public_id) => EntityPath::OriginApiKeyPublicId,
                sym!(user_agent) => EntityPath::OriginUserAgent,
                _ => return None,
            }
        }
        _ => return None,
    };

    Some(path)
}

/// Resolves an entity field path to an [`EntityPath`].
///
/// Walks a sequence of field name projections through the entity schema and returns the resolved
/// path, or `None` if the path doesn't map to any known storage location (including synthesized
/// fields like `link_data.*.draft_id`).
#[expect(clippy::match_same_arms, clippy::allow_attributes)]
fn resolve(projections: &[Projection<'_>]) -> Option<(EntityPath, usize)> {
    #[allow(clippy::enum_glob_use, reason = "clarity")]
    use EntityPath::*;

    let mut index = 0;

    macro_rules! next {
        () => {
            project(projections, &mut index)
        };

        (else $cond:expr) => {{
            if index >= projections.len() {
                return Some(($cond, index));
            }

            next!()?
        }};
    }

    let path = match next!()? {
        // entity_editions.properties (JSONB)
        sym!(properties) => Properties,
        sym!(encodings) => match next!()? {
            sym!(vectors) => Vectors,
            _ => return None,
        },
        sym!(metadata) => match next!()? {
            sym!(record_id) => match next!(else RecordId) {
                sym!(entity_id) => match next!(else EntityId) {
                    sym!(web_id) => WebId,
                    sym!(entity_uuid) => EntityUuid,
                    sym!(draft_id) => DraftId,
                    _ => return None,
                },
                sym!(edition_id) => EditionId,
                _ => return None,
            },
            sym!(temporal_versioning) => match next!(else TemporalVersioning) {
                sym!(decision_time) => DecisionTime,
                sym!(transaction_time) => TransactionTime,
                _ => return None,
            },
            sym!(entity_type_ids) => EntityTypeIds,
            sym!(archived) => Archived,
            sym!(read_only) => ReadOnly,
            sym!(confidence) => Confidence,
            sym!(provenance) => match next!()? {
                sym!(created_by_id) => CreatedById,
                sym!(created_at_transaction_time) => CreatedAtTransactionTime,
                sym!(created_at_decision_time) => CreatedAtDecisionTime,
                sym!(first_non_draft_created_at_transaction_time) => {
                    FirstNonDraftCreatedAtTransactionTime
                }
                sym!(first_non_draft_created_at_decision_time) => {
                    FirstNonDraftCreatedAtDecisionTime
                }
                sym!(deletion) => ProvenanceDeletion,
                sym!(edition) => match next!(else ProvenanceEdition) {
                    sym!(created_by_id) => EditionCreatedById,
                    sym!(archived_by_id) => EditionArchivedById,
                    sym!(created_from_draft_id) => EditionCreatedFromDraftId,
                    sym!(provided) => resolve_provided(projections, &mut index)?,
                    _ => return None,
                },
                _ => return None,
            },
            sym!(properties) => PropertyMetadata,
            _ => return None,
        },
        sym!(link_data) => match next!()? {
            sym!(left_entity_id) => match next!()? {
                sym!(web_id) => LeftEntityWebId,
                sym!(entity_uuid) => LeftEntityUuid,
                // draft_id is synthesized (always None), not stored
                sym!(draft_id) => return None,
                _ => return None,
            },
            sym!(right_entity_id) => match next!()? {
                sym!(web_id) => RightEntityWebId,
                sym!(entity_uuid) => RightEntityUuid,
                // draft_id is synthesized (always None), not stored
                sym!(draft_id) => return None,
                _ => return None,
            },
            sym!(left_entity_confidence) => LeftEntityConfidence,
            sym!(right_entity_confidence) => RightEntityConfidence,
            sym!(left_entity_provenance) => LeftEntityProvenance,
            sym!(right_entity_provenance) => RightEntityProvenance,
            _ => return None,
        },

        _ => return None,
    };

    // JSONB paths allow arbitrary sub-paths; all others must be fully resolved
    if !path.is_jsonb() && projections.get(index).is_some() {
        return None;
    }

    Some((path, index))
}
