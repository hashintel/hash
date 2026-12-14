use core::alloc::Allocator;

use crate::{
    module::std_lib::{
        self, CacheId, ItemDef, ModuleCache, ModuleDef, StandardLibraryContext,
        StandardLibraryModule,
    },
    symbol::{Symbol, sym},
};

pub mod types {
    use crate::{
        module::std_lib::{self, core::option::types::option},
        symbol::sym,
        r#type::{TypeBuilder, TypeId},
    };

    // newtype EntityUuid = Uuid;
    pub struct EntityUuidDependencies {
        pub uuid: TypeId,
    }

    #[must_use]
    pub fn entity_uuid(ty: &TypeBuilder<'_, '_>, deps: Option<EntityUuidDependencies>) -> TypeId {
        let EntityUuidDependencies { uuid } = deps.unwrap_or_else(|| EntityUuidDependencies {
            uuid: std_lib::core::uuid::types::uuid(ty),
        });

        ty.opaque(sym::path::graph::types::knowledge::entity::EntityUuid, uuid)
    }

    // newtype DraftId = Uuid;
    pub struct DraftIdDependencies {
        pub uuid: TypeId,
    }

    #[must_use]
    pub fn draft_id(ty: &TypeBuilder<'_, '_>, deps: Option<DraftIdDependencies>) -> TypeId {
        let DraftIdDependencies { uuid } = deps.unwrap_or_else(|| DraftIdDependencies {
            uuid: std_lib::core::uuid::types::uuid(ty),
        });

        ty.opaque(sym::path::graph::types::knowledge::entity::DraftId, uuid)
    }

    // newtype EntityEditionId = Uuid;
    pub struct EntityEditionIdDependencies {
        pub uuid: TypeId,
    }

    #[must_use]
    pub fn entity_edition_id(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<EntityEditionIdDependencies>,
    ) -> TypeId {
        let EntityEditionIdDependencies { uuid } =
            deps.unwrap_or_else(|| EntityEditionIdDependencies {
                uuid: std_lib::core::uuid::types::uuid(ty),
            });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityEditionId,
            uuid,
        )
    }

    // newtype EntityId = (web_id: WebId, entity_uuid: EntityUuid, draft_id: Option<DraftId>)
    pub struct EntityIdDependencies {
        pub web_id: TypeId,
        pub entity_uuid: TypeId,
        pub draft_id: TypeId,
    }

    #[must_use]
    pub fn entity_id(ty: &TypeBuilder<'_, '_>, deps: Option<EntityIdDependencies>) -> TypeId {
        let EntityIdDependencies {
            web_id,
            entity_uuid,
            draft_id,
        } = deps.unwrap_or_else(|| EntityIdDependencies {
            web_id: std_lib::graph::types::principal::actor_group::web::types::web_id(ty, None),
            entity_uuid: self::entity_uuid(ty, None),
            draft_id: self::draft_id(ty, None),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityId,
            ty.r#struct([
                (sym::web_id, web_id),
                (sym::entity_uuid, entity_uuid),
                (sym::draft_id, option(ty, draft_id)),
            ]),
        )
    }

    // newtype RecordId = (entity_id: EntityId, edition_id: EntityEditionId)
    pub struct RecordIdDependencies {
        pub entity_id: TypeId,
        pub edition_id: TypeId,
    }

    #[must_use]
    pub fn record_id(ty: &TypeBuilder<'_, '_>, deps: Option<RecordIdDependencies>) -> TypeId {
        let RecordIdDependencies {
            entity_id,
            edition_id,
        } = deps.unwrap_or_else(|| RecordIdDependencies {
            entity_id: self::entity_id(ty, None),
            edition_id: self::entity_edition_id(ty, None),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::RecordId,
            ty.r#struct([(sym::entity_id, entity_id), (sym::edition_id, edition_id)]),
        )
    }

    // newtype TemporalMetadata = (
    //     decision_time: DecisionTime<LeftClosedTemporalInterval>,
    //     transaction_time: TransactionTime<LeftClosedTemporalInterval>,
    // )
    pub struct TemporalMetadataDependencies {
        pub interval: TypeId,
    }

    #[must_use]
    pub fn temporal_metadata(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<TemporalMetadataDependencies>,
    ) -> TypeId {
        let TemporalMetadataDependencies { interval } =
            deps.unwrap_or_else(|| TemporalMetadataDependencies {
                interval: std_lib::graph::temporal::types::left_closed_temporal_interval(ty),
            });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::TemporalMetadata,
            ty.r#struct([
                (
                    sym::decision_time,
                    std_lib::graph::temporal::types::decision_time(ty, interval),
                ),
                (
                    sym::transaction_time,
                    std_lib::graph::temporal::types::transaction_time(ty, interval),
                ),
            ]),
        )
    }

    // newtype Confidence = Number
    #[must_use]
    pub fn confidence(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.opaque(
            sym::path::graph::types::knowledge::entity::Confidence,
            ty.number(),
        )
    }

    // newtype EntityDeletionProvenance = (
    //     deleted_by_id: ActorEntityUuid,
    //     deleted_at_transaction_time: TransactionTime<Timestamp>,
    //     deleted_at_decision_time: DecisionTime<Timestamp>,
    // )
    pub struct EntityDeletionProvenanceDependencies {
        pub actor_entity_uuid: TypeId,
        pub timestamp: TypeId,
    }

    #[must_use]
    pub fn entity_deletion_provenance(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<EntityDeletionProvenanceDependencies>,
    ) -> TypeId {
        let EntityDeletionProvenanceDependencies {
            actor_entity_uuid,
            timestamp,
        } = deps.unwrap_or_else(|| EntityDeletionProvenanceDependencies {
            actor_entity_uuid: std_lib::graph::types::principal::actor::types::actor_entity_uuid(
                ty, None,
            ),
            timestamp: std_lib::graph::temporal::types::timestamp(ty),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityDeletionProvenance,
            ty.r#struct([
                (sym::deleted_by_id, actor_entity_uuid),
                (
                    sym::deleted_at_transaction_time,
                    std_lib::graph::temporal::types::transaction_time(ty, timestamp),
                ),
                (
                    sym::deleted_at_decision_time,
                    std_lib::graph::temporal::types::decision_time(ty, timestamp),
                ),
            ]),
        )
    }

    // newtype ProvidedEntityEditionProvenance = (
    //     sources: List<SourceProvenance>,
    //     actor_type: ActorType,
    //     origin: OriginProvenance,
    // )
    pub struct ProvidedEntityEditionProvenanceDependencies {
        pub source: TypeId,
        pub actor_type: TypeId,
        pub origin: TypeId,
    }

    #[must_use]
    pub fn provided_entity_edition_provenance(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<ProvidedEntityEditionProvenanceDependencies>,
    ) -> TypeId {
        let ProvidedEntityEditionProvenanceDependencies {
            source,
            actor_type,
            origin,
        } = deps.unwrap_or_else(|| ProvidedEntityEditionProvenanceDependencies {
            source: std_lib::graph::types::provenance::types::source_provenance(ty, None),
            actor_type: std_lib::graph::types::principal::actor::types::actor_type(ty),
            origin: std_lib::graph::types::provenance::types::origin_provenance(ty, None),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::ProvidedEntityEditionProvenance,
            ty.r#struct([
                (sym::sources, ty.list(source)),
                (sym::actor_type, actor_type),
                (sym::origin, origin),
            ]),
        )
    }

    // newtype EntityEditionProvenance = (
    //     created_by_id: ActorEntityUuid,
    //     archived_by_id: Option<ActorEntityUuid>,
    //     created_from_draft_id: Option<DraftId>,
    //     provided: ProvidedEntityEditionProvenance,
    // )
    pub struct EntityEditionProvenanceDependencies {
        pub actor_entity_uuid: TypeId,
        pub draft_id: TypeId,
        pub provided: TypeId,
    }

    #[must_use]
    pub fn entity_edition_provenance(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<EntityEditionProvenanceDependencies>,
    ) -> TypeId {
        let EntityEditionProvenanceDependencies {
            actor_entity_uuid,
            draft_id,
            provided,
        } = deps.unwrap_or_else(|| EntityEditionProvenanceDependencies {
            actor_entity_uuid: std_lib::graph::types::principal::actor::types::actor_entity_uuid(
                ty, None,
            ),
            draft_id: self::draft_id(ty, None),
            provided: self::provided_entity_edition_provenance(ty, None),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityEditionProvenance,
            ty.r#struct([
                (sym::created_by_id, actor_entity_uuid),
                (sym::archived_by_id, option(ty, actor_entity_uuid)),
                (sym::created_from_draft_id, option(ty, draft_id)),
                (sym::provided, provided),
            ]),
        )
    }

    // newtype EntityProvenance = (
    //     created_by_id: ActorEntityUuid,
    //     created_at_transaction_time: TransactionTime<Timestamp>,
    //     created_at_decision_time: DecisionTime<Timestamp>,
    //     first_non_draft_created_at_transaction_time: Option<TransactionTime<Timestamp>>,
    //     first_non_draft_created_at_decision_time: Option<DecisionTime<Timestamp>>,
    //     deletion: Option<EntityDeletionProvenance>,
    //     edition: EntityEditionProvenance,
    // )
    pub struct EntityProvenanceDependencies {
        pub actor_entity_uuid: TypeId,
        pub timestamp: TypeId,
        pub deletion: TypeId,
        pub edition: TypeId,
    }

    #[must_use]
    pub fn entity_provenance(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<EntityProvenanceDependencies>,
    ) -> TypeId {
        let EntityProvenanceDependencies {
            actor_entity_uuid,
            timestamp,
            deletion,
            edition,
        } = deps.unwrap_or_else(|| EntityProvenanceDependencies {
            actor_entity_uuid: std_lib::graph::types::principal::actor::types::actor_entity_uuid(
                ty, None,
            ),
            timestamp: std_lib::graph::temporal::types::timestamp(ty),
            deletion: self::entity_deletion_provenance(ty, None),
            edition: self::entity_edition_provenance(ty, None),
        });

        let transaction_time = std_lib::graph::temporal::types::transaction_time(ty, timestamp);
        let decision_time = std_lib::graph::temporal::types::decision_time(ty, timestamp);

        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityProvenance,
            ty.r#struct([
                (sym::created_by_id, actor_entity_uuid),
                (sym::created_at_transaction_time, transaction_time),
                (sym::created_at_decision_time, decision_time),
                (
                    sym::first_non_draft_created_at_transaction_time,
                    option(ty, transaction_time),
                ),
                (
                    sym::first_non_draft_created_at_decision_time,
                    option(ty, decision_time),
                ),
                (sym::deletion, option(ty, deletion)),
                (sym::edition, edition),
            ]),
        )
    }

    // newtype PropertyProvenance = (sources: List<SourceProvenance>)
    pub struct PropertyProvenanceDependencies {
        pub source: TypeId,
    }

    #[must_use]
    pub fn property_provenance(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<PropertyProvenanceDependencies>,
    ) -> TypeId {
        let PropertyProvenanceDependencies { source } =
            deps.unwrap_or_else(|| PropertyProvenanceDependencies {
                source: std_lib::graph::types::provenance::types::source_provenance(ty, None),
            });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::PropertyProvenance,
            ty.r#struct([(sym::sources, ty.list(source))]),
        )
    }

    // newtype PropertyObjectMetadata = Unknown
    //
    // JSONB blob in `entity_editions.property_metadata`. Contains per-property-key
    // metadata (confidence, provenance) rather than property values.
    #[must_use]
    pub fn property_object_metadata(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.opaque(
            sym::path::graph::types::knowledge::entity::PropertyObjectMetadata,
            ty.unknown(),
        )
    }

    // newtype EntityMetadata = (
    //     record_id: EntityRecordId,
    //     temporal_versioning: EntityTemporalMetadata,
    //     entity_type_ids: List<VersionedUrl>,
    //     archived: Boolean,
    //     read_only: Boolean,
    //     __hack_is_draft: Boolean,
    //     provenance: EntityProvenance,
    //     confidence: Option<Confidence>,
    //     properties: PropertyObjectMetadata,
    // )
    pub struct EntityMetadataDependencies {
        pub record_id: TypeId,
        pub temporal_versioning: TypeId,
        pub entity_type_ids: TypeId,
        pub provenance: TypeId,
        pub confidence: TypeId,
        pub properties: TypeId,
    }

    #[must_use]
    pub fn entity_metadata(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<EntityMetadataDependencies>,
    ) -> TypeId {
        let EntityMetadataDependencies {
            record_id,
            temporal_versioning,
            entity_type_ids,
            provenance,
            confidence,
            properties,
        } = deps.unwrap_or_else(|| EntityMetadataDependencies {
            record_id: self::record_id(ty, None),
            temporal_versioning: self::temporal_metadata(ty, None),
            entity_type_ids: ty.list(std_lib::graph::types::ontology::types::versioned_url(
                ty, None,
            )),
            provenance: self::entity_provenance(ty, None),
            confidence: self::confidence(ty),
            properties: self::property_object_metadata(ty),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityMetadata,
            ty.r#struct([
                (sym::record_id, record_id),
                (sym::temporal_versioning, temporal_versioning),
                (sym::entity_type_ids, entity_type_ids),
                (sym::archived, ty.boolean()),
                (sym::read_only, ty.boolean()),
                // HACK(BE-551): reading this field needs no equality on `Option<DraftId>`, which
                // runs in Postgres only where placement proves it safe in `jsonb`.
                (sym::__hack_is_draft, ty.boolean()),
                (sym::provenance, provenance),
                (sym::confidence, option(ty, confidence)),
                (sym::properties, properties),
            ]),
        )
    }

    // newtype LinkData = (
    //     left_entity_id: EntityId,
    //     right_entity_id: EntityId,
    //     left_entity_confidence: Option<Confidence>,
    //     left_entity_provenance: PropertyProvenance,
    //     right_entity_confidence: Option<Confidence>,
    //     right_entity_provenance: PropertyProvenance,
    // )
    pub struct LinkDataDependencies {
        pub entity_id: TypeId,
        pub confidence: TypeId,
        pub property_provenance: TypeId,
    }

    #[must_use]
    pub fn link_data(ty: &TypeBuilder<'_, '_>, deps: Option<LinkDataDependencies>) -> TypeId {
        let LinkDataDependencies {
            entity_id,
            confidence,
            property_provenance,
        } = deps.unwrap_or_else(|| LinkDataDependencies {
            entity_id: self::entity_id(ty, None),
            confidence: self::confidence(ty),
            property_provenance: self::property_provenance(ty, None),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::LinkData,
            ty.r#struct([
                (sym::left_entity_id, entity_id),
                (sym::right_entity_id, entity_id),
                (sym::left_entity_confidence, option(ty, confidence)),
                (sym::left_entity_provenance, property_provenance),
                (sym::right_entity_confidence, option(ty, confidence)),
                (sym::right_entity_provenance, property_provenance),
            ]),
        )
    }

    // newtype EntityEncodings = (vectors: Unknown)
    //
    // The graph API doesn't expose encodings yet, but the storage layer already has
    // them. The `?` inner type is correct; the encoding format is opaque to the
    // type system.
    #[must_use]
    pub fn entity_encodings(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.opaque(
            sym::path::graph::types::knowledge::entity::EntityEncodings,
            ty.r#struct([(sym::vectors, ty.unknown())]),
        )
    }

    // newtype Entity<T> = (
    //     properties: T,
    //     link_data: Option<LinkData>,
    //     metadata: EntityMetadata,
    //     encodings: EntityEncodings,
    // )
    pub struct EntityDependencies {
        pub link_data: TypeId,
        pub metadata: TypeId,
        pub encodings: TypeId,
    }

    #[must_use]
    pub fn entity(
        ty: &TypeBuilder<'_, '_>,
        properties: TypeId,
        deps: Option<EntityDependencies>,
    ) -> TypeId {
        let EntityDependencies {
            link_data,
            metadata,
            encodings,
        } = deps.unwrap_or_else(|| EntityDependencies {
            link_data: self::link_data(ty, None),
            metadata: self::entity_metadata(ty, None),
            encodings: self::entity_encodings(ty),
        });

        ty.opaque(
            sym::path::graph::types::knowledge::entity::Entity,
            ty.r#struct([
                (sym::properties, properties),
                (sym::link_data, option(ty, link_data)),
                (sym::metadata, metadata),
                (sym::encodings, encodings),
            ]),
        )
    }
}

pub(in crate::module::std_lib) struct Entity {
    _dependencies: (
        std_lib::core::uuid::Uuid,
        std_lib::graph::types::principal::actor::Actor,
        std_lib::graph::types::principal::actor_group::web::Web,
        std_lib::graph::types::ontology::Ontology,
        std_lib::graph::types::provenance::Provenance,
        std_lib::graph::temporal::Temporal,
    ),
}

impl<'heap> StandardLibraryModule<'heap> for Entity {
    type Children = ();

    const CACHE_ID: CacheId = CacheId::GraphTypesKnowledgeEntity;

    fn name() -> Symbol<'heap> {
        sym::entity
    }

    #[expect(clippy::too_many_lines)]
    fn define<S: Allocator + Clone>(
        context: &mut StandardLibraryContext<'_, 'heap, S>,
        cache: &mut ModuleCache<'heap, S>,
    ) -> ModuleDef<'heap, S> {
        let mut def = ModuleDef::new_in(context.alloc.clone());

        let uuid_ty = cache
            .request::<std_lib::core::uuid::Uuid>(context)
            .expect_newtype(sym::Uuid)
            .id;
        let web_id_ty = cache
            .request::<std_lib::graph::types::principal::actor_group::web::Web>(context)
            .expect_newtype(sym::WebId)
            .id;
        let versioned_url_ty = cache
            .request::<std_lib::graph::types::ontology::Ontology>(context)
            .expect_newtype(sym::VersionedUrl)
            .id;
        let left_closed_interval_ty = cache
            .request::<std_lib::graph::temporal::Temporal>(context)
            .expect_type(sym::LeftClosedTemporalInterval)
            .id;
        let timestamp_ty = cache
            .request::<std_lib::graph::temporal::Temporal>(context)
            .expect_newtype(sym::Timestamp)
            .id;
        let actor_entity_uuid_ty = cache
            .request::<std_lib::graph::types::principal::actor::Actor>(context)
            .expect_newtype(sym::ActorEntityUuid)
            .id;
        let actor_type_ty = cache
            .request::<std_lib::graph::types::principal::actor::Actor>(context)
            .expect_type(sym::ActorType)
            .id;
        let origin_provenance_ty = cache
            .request::<std_lib::graph::types::provenance::Provenance>(context)
            .expect_newtype(sym::OriginProvenance)
            .id;
        let source_provenance_ty = cache
            .request::<std_lib::graph::types::provenance::Provenance>(context)
            .expect_newtype(sym::SourceProvenance)
            .id;

        let ty = &context.ty;

        let entity_uuid_ty =
            types::entity_uuid(ty, Some(types::EntityUuidDependencies { uuid: uuid_ty }));
        def.push(
            sym::EntityUuid,
            ItemDef::newtype(ty.env, entity_uuid_ty, &[]),
        );

        let draft_id_ty = types::draft_id(ty, Some(types::DraftIdDependencies { uuid: uuid_ty }));
        def.push(sym::DraftId, ItemDef::newtype(ty.env, draft_id_ty, &[]));

        let entity_edition_id_ty = types::entity_edition_id(
            ty,
            Some(types::EntityEditionIdDependencies { uuid: uuid_ty }),
        );
        def.push(
            sym::EntityEditionId,
            ItemDef::newtype(ty.env, entity_edition_id_ty, &[]),
        );

        let entity_id_ty = types::entity_id(
            ty,
            Some(types::EntityIdDependencies {
                web_id: web_id_ty,
                entity_uuid: entity_uuid_ty,
                draft_id: draft_id_ty,
            }),
        );
        def.push(sym::EntityId, ItemDef::newtype(ty.env, entity_id_ty, &[]));

        let record_id_ty = types::record_id(
            ty,
            Some(types::RecordIdDependencies {
                entity_id: entity_id_ty,
                edition_id: entity_edition_id_ty,
            }),
        );
        def.push(sym::RecordId, ItemDef::newtype(ty.env, record_id_ty, &[]));

        let temporal_metadata_ty = types::temporal_metadata(
            ty,
            Some(types::TemporalMetadataDependencies {
                interval: left_closed_interval_ty,
            }),
        );
        def.push(
            sym::TemporalMetadata,
            ItemDef::newtype(ty.env, temporal_metadata_ty, &[]),
        );

        let confidence_ty = types::confidence(ty);
        def.push(
            sym::Confidence,
            ItemDef::newtype(ty.env, confidence_ty, &[]),
        );

        let deletion_provenance_ty = types::entity_deletion_provenance(
            ty,
            Some(types::EntityDeletionProvenanceDependencies {
                actor_entity_uuid: actor_entity_uuid_ty,
                timestamp: timestamp_ty,
            }),
        );
        def.push(
            sym::EntityDeletionProvenance,
            ItemDef::newtype(ty.env, deletion_provenance_ty, &[]),
        );

        let provided_edition_provenance_ty = types::provided_entity_edition_provenance(
            ty,
            Some(types::ProvidedEntityEditionProvenanceDependencies {
                source: source_provenance_ty,
                actor_type: actor_type_ty,
                origin: origin_provenance_ty,
            }),
        );
        def.push(
            sym::ProvidedEntityEditionProvenance,
            ItemDef::newtype(ty.env, provided_edition_provenance_ty, &[]),
        );

        let edition_provenance_ty = types::entity_edition_provenance(
            ty,
            Some(types::EntityEditionProvenanceDependencies {
                actor_entity_uuid: actor_entity_uuid_ty,
                draft_id: draft_id_ty,
                provided: provided_edition_provenance_ty,
            }),
        );
        def.push(
            sym::EntityEditionProvenance,
            ItemDef::newtype(ty.env, edition_provenance_ty, &[]),
        );

        let entity_provenance_ty = types::entity_provenance(
            ty,
            Some(types::EntityProvenanceDependencies {
                actor_entity_uuid: actor_entity_uuid_ty,
                timestamp: timestamp_ty,
                deletion: deletion_provenance_ty,
                edition: edition_provenance_ty,
            }),
        );
        def.push(
            sym::EntityProvenance,
            ItemDef::newtype(ty.env, entity_provenance_ty, &[]),
        );

        let property_provenance_ty = types::property_provenance(
            ty,
            Some(types::PropertyProvenanceDependencies {
                source: source_provenance_ty,
            }),
        );
        def.push(
            sym::PropertyProvenance,
            ItemDef::newtype(ty.env, property_provenance_ty, &[]),
        );

        let property_object_metadata_ty = types::property_object_metadata(ty);
        def.push(
            sym::PropertyObjectMetadata,
            ItemDef::newtype(ty.env, property_object_metadata_ty, &[]),
        );

        let entity_metadata_ty = types::entity_metadata(
            ty,
            Some(types::EntityMetadataDependencies {
                record_id: record_id_ty,
                temporal_versioning: temporal_metadata_ty,
                entity_type_ids: ty.list(versioned_url_ty),
                provenance: entity_provenance_ty,
                confidence: confidence_ty,
                properties: property_object_metadata_ty,
            }),
        );
        def.push(
            sym::EntityMetadata,
            ItemDef::newtype(ty.env, entity_metadata_ty, &[]),
        );

        let link_data_ty = types::link_data(
            ty,
            Some(types::LinkDataDependencies {
                entity_id: entity_id_ty,
                confidence: confidence_ty,
                property_provenance: property_provenance_ty,
            }),
        );
        def.push(sym::LinkData, ItemDef::newtype(ty.env, link_data_ty, &[]));

        let encodings_ty = types::entity_encodings(ty);
        def.push(
            sym::EntityEncodings,
            ItemDef::newtype(ty.env, encodings_ty, &[]),
        );

        // Entity<T>
        let t_arg = context.ty.fresh_argument(sym::T);
        let t_ref = context.ty.hydrate_argument(t_arg);
        let t_param = context.ty.param(t_arg);
        let entity_ty = context.ty.generic(
            [t_arg],
            types::entity(
                &context.ty,
                t_param,
                Some(types::EntityDependencies {
                    link_data: link_data_ty,
                    metadata: entity_metadata_ty,
                    encodings: encodings_ty,
                }),
            ),
        );
        def.push(
            sym::Entity,
            ItemDef::newtype(context.ty.env, entity_ty, &[t_ref]),
        );

        def
    }
}
