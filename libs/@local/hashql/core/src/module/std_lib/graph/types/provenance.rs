use core::alloc::Allocator;

use crate::{
    module::std_lib::{
        self, CacheId, ItemDef, ModuleCache, ModuleDef, StandardLibraryContext,
        StandardLibraryModule, graph::types::knowledge::entity,
    },
    symbol::{Symbol, sym},
};

pub mod types {
    use crate::{
        module::std_lib::{
            self,
            core::option::types::option,
            graph::types::{knowledge::entity, unit_variant},
        },
        symbol::sym,
        r#type::{TypeBuilder, TypeId},
    };

    // newtype WebAppOriginType = (web_app: Null)
    #[must_use]
    pub fn web_app_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::WebAppOriginType, sym::web_app)
    }

    // newtype MobileAppOriginType = (mobile_app: Null)
    #[must_use]
    pub fn mobile_app_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::MobileAppOriginType, sym::mobile_app)
    }

    // newtype BrowserExtensionOriginType = (browser_extension: Null)
    #[must_use]
    pub fn browser_extension_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(
            ty,
            sym::path::BrowserExtensionOriginType,
            sym::browser_extension,
        )
    }

    // newtype ApiOriginType = (api: Null)
    #[must_use]
    pub fn api_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::ApiOriginType, sym::api)
    }

    // newtype FlowOriginType = (step_ids: List<String>)
    #[must_use]
    pub fn flow_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.opaque(
            sym::path::FlowOriginType,
            ty.r#struct([(sym::step_ids, ty.list(ty.string()))]),
        )
    }

    // newtype MigrationOriginType = (migration: Null)
    #[must_use]
    pub fn migration_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::MigrationOriginType, sym::migration)
    }

    // newtype ExternalOriginType = (external: Null)
    #[must_use]
    pub fn external_origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::ExternalOriginType, sym::external)
    }

    // type OriginType = WebAppOriginType | MobileAppOriginType | BrowserExtensionOriginType
    //                 | ApiOriginType | FlowOriginType | MigrationOriginType
    //                 | ExternalOriginType
    #[must_use]
    pub fn origin_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.union([
            self::web_app_origin_type(ty),
            self::mobile_app_origin_type(ty),
            self::browser_extension_origin_type(ty),
            self::api_origin_type(ty),
            self::flow_origin_type(ty),
            self::migration_origin_type(ty),
            self::external_origin_type(ty),
        ])
    }

    // newtype SemanticVersion = String
    #[must_use]
    pub fn semantic_version(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.opaque(sym::path::SemanticVersion, ty.string())
    }

    // newtype UserAgent = String
    #[must_use]
    pub fn user_agent(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.opaque(sym::path::UserAgent, ty.string())
    }

    // newtype OriginProvenance = (
    //     type: OriginType,
    //     id: Option<String>,
    //     version: Option<String>,
    //     semantic_version: Option<SemanticVersion>,
    //     environment: Option<String>,
    //     device_id: Option<String>,
    //     session_id: Option<String>,
    //     api_key_public_id: Option<String>,
    //     user_agent: Option<UserAgent>,
    // )
    #[must_use]
    pub fn origin_provenance(ty: &TypeBuilder<'_, '_>) -> TypeId {
        let string = option(ty, ty.string());

        ty.opaque(
            sym::path::OriginProvenance,
            ty.r#struct([
                (sym::r#type, self::origin_type(ty)),
                (sym::id, string),
                (sym::version, string),
                (
                    sym::semantic_version,
                    option(ty, self::semantic_version(ty)),
                ),
                (sym::environment, string),
                (sym::device_id, string),
                (sym::session_id, string),
                (sym::api_key_public_id, string),
                (sym::user_agent, option(ty, self::user_agent(ty))),
            ]),
        )
    }

    // newtype WebpageSourceType = (webpage: Null)
    #[must_use]
    pub fn webpage_source_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::WebpageSourceType, sym::webpage)
    }

    // newtype DocumentSourceType = (document: Null)
    #[must_use]
    pub fn document_source_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::DocumentSourceType, sym::document)
    }

    // newtype IntegrationSourceType = (integration: Null)
    #[must_use]
    pub fn integration_source_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(ty, sym::path::IntegrationSourceType, sym::integration)
    }

    // type SourceType = WebpageSourceType | DocumentSourceType | IntegrationSourceType
    #[must_use]
    pub fn source_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.union([
            self::webpage_source_type(ty),
            self::document_source_type(ty),
            self::integration_source_type(ty),
        ])
    }

    // newtype Location = (name: Option<String>, uri: Option<Url>, description: Option<String>)
    pub struct LocationDependencies {
        pub url: TypeId,
    }

    #[must_use]
    pub fn location(ty: &TypeBuilder<'_, '_>, deps: Option<LocationDependencies>) -> TypeId {
        let LocationDependencies { url } = deps.unwrap_or_else(|| LocationDependencies {
            url: std_lib::core::url::types::url(ty),
        });

        let string = option(ty, ty.string());

        ty.opaque(
            sym::path::Location,
            ty.r#struct([
                (sym::name, string),
                (sym::uri, option(ty, url)),
                (sym::description, string),
            ]),
        )
    }

    // newtype SourceProvenance = (
    //     type: SourceType,
    //     entity_id: Option<EntityId>,
    //     authors: List<String>,
    //     location: Option<Location>,
    //     first_published: Option<Timestamp>,
    //     last_updated: Option<Timestamp>,
    //     loaded_at: Option<Timestamp>,
    // )
    pub struct SourceProvenanceDependencies {
        pub entity_id: TypeId,
        pub location: TypeId,
        pub timestamp: TypeId,
    }

    #[must_use]
    pub fn source_provenance(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<SourceProvenanceDependencies>,
    ) -> TypeId {
        let SourceProvenanceDependencies {
            entity_id,
            location,
            timestamp,
        } = deps.unwrap_or_else(|| SourceProvenanceDependencies {
            entity_id: entity::types::entity_id(ty, None),
            location: self::location(ty, None),
            timestamp: std_lib::graph::temporal::types::timestamp(ty),
        });

        let timestamp = option(ty, timestamp);

        ty.opaque(
            sym::path::SourceProvenance,
            ty.r#struct([
                (sym::r#type, self::source_type(ty)),
                (sym::entity_id, option(ty, entity_id)),
                (sym::authors, ty.list(ty.string())),
                (sym::location, option(ty, location)),
                (sym::first_published, timestamp),
                (sym::last_updated, timestamp),
                (sym::loaded_at, timestamp),
            ]),
        )
    }
}

pub(in crate::module::std_lib) struct Provenance {
    _dependencies: (
        std_lib::core::url::Url,
        std_lib::core::uuid::Uuid,
        std_lib::graph::temporal::Temporal,
        std_lib::graph::types::principal::actor_group::web::Web,
    ),
}

impl<'heap> StandardLibraryModule<'heap> for Provenance {
    type Children = ();

    const CACHE_ID: CacheId = CacheId::GraphTypesProvenance;

    fn name() -> Symbol<'heap> {
        sym::provenance
    }

    fn define<S: Allocator + Clone>(
        context: &mut StandardLibraryContext<'_, 'heap, S>,
        cache: &mut ModuleCache<'heap, S>,
    ) -> ModuleDef<'heap, S> {
        let mut def = ModuleDef::new_in(context.alloc.clone());

        let url_ty = cache
            .request::<std_lib::core::url::Url>(context)
            .expect_newtype(sym::Url)
            .id;
        let uuid_ty = cache
            .request::<std_lib::core::uuid::Uuid>(context)
            .expect_newtype(sym::Uuid)
            .id;
        let timestamp_ty = cache
            .request::<std_lib::graph::temporal::Temporal>(context)
            .expect_newtype(sym::Timestamp)
            .id;
        let web_id_ty = cache
            .request::<std_lib::graph::types::principal::actor_group::web::Web>(context)
            .expect_newtype(sym::WebId)
            .id;

        let ty = &context.ty;

        for (name, variant_ty) in [
            (sym::WebAppOriginType, types::web_app_origin_type(ty)),
            (sym::MobileAppOriginType, types::mobile_app_origin_type(ty)),
            (
                sym::BrowserExtensionOriginType,
                types::browser_extension_origin_type(ty),
            ),
            (sym::ApiOriginType, types::api_origin_type(ty)),
            (sym::FlowOriginType, types::flow_origin_type(ty)),
            (sym::MigrationOriginType, types::migration_origin_type(ty)),
            (sym::ExternalOriginType, types::external_origin_type(ty)),
        ] {
            def.push(name, ItemDef::newtype(ty.env, variant_ty, &[]));
        }
        def.push(
            sym::OriginType,
            ItemDef::r#type(ty.env, types::origin_type(ty), &[]),
        );

        def.push(
            sym::SemanticVersion,
            ItemDef::newtype(ty.env, types::semantic_version(ty), &[]),
        );
        def.push(
            sym::UserAgent,
            ItemDef::newtype(ty.env, types::user_agent(ty), &[]),
        );
        def.push(
            sym::OriginProvenance,
            ItemDef::newtype(ty.env, types::origin_provenance(ty), &[]),
        );

        for (name, variant_ty) in [
            (sym::WebpageSourceType, types::webpage_source_type(ty)),
            (sym::DocumentSourceType, types::document_source_type(ty)),
            (
                sym::IntegrationSourceType,
                types::integration_source_type(ty),
            ),
        ] {
            def.push(name, ItemDef::newtype(ty.env, variant_ty, &[]));
        }
        def.push(
            sym::SourceType,
            ItemDef::r#type(ty.env, types::source_type(ty), &[]),
        );

        let location_ty = types::location(ty, Some(types::LocationDependencies { url: url_ty }));
        def.push(sym::Location, ItemDef::newtype(ty.env, location_ty, &[]));

        // The entity module requests this one, and requesting it back would be a cycle. The type
        // builder interns `EntityId` to the type the entity module registers.
        let entity_id_ty = entity::types::entity_id(
            ty,
            Some(entity::types::EntityIdDependencies {
                web_id: web_id_ty,
                entity_uuid: entity::types::entity_uuid(
                    ty,
                    Some(entity::types::EntityUuidDependencies { uuid: uuid_ty }),
                ),
                draft_id: entity::types::draft_id(
                    ty,
                    Some(entity::types::DraftIdDependencies { uuid: uuid_ty }),
                ),
            }),
        );
        let source_provenance_ty = types::source_provenance(
            ty,
            Some(types::SourceProvenanceDependencies {
                entity_id: entity_id_ty,
                location: location_ty,
                timestamp: timestamp_ty,
            }),
        );
        def.push(
            sym::SourceProvenance,
            ItemDef::newtype(ty.env, source_provenance_ty, &[]),
        );

        def
    }
}
