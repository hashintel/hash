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
        module::std_lib::graph::types::{knowledge::entity, unit_variant},
        symbol::sym,
        r#type::{TypeBuilder, TypeId},
    };

    // newtype ActorEntityUuid = EntityUuid;
    pub struct ActorEntityUuidDependencies {
        pub entity_uuid: TypeId,
    }

    #[must_use]
    pub fn actor_entity_uuid(
        ty: &TypeBuilder<'_, '_>,
        deps: Option<ActorEntityUuidDependencies>,
    ) -> TypeId {
        let ActorEntityUuidDependencies { entity_uuid } =
            deps.unwrap_or_else(|| ActorEntityUuidDependencies {
                entity_uuid: entity::types::entity_uuid(ty, None),
            });

        ty.opaque(
            sym::path::graph::types::principal::actor::ActorEntityUuid,
            entity_uuid,
        )
    }

    // newtype UserActorType = (user: Null)
    #[must_use]
    pub fn user_actor_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(
            ty,
            sym::path::graph::types::principal::actor::UserActorType,
            sym::user,
        )
    }

    // newtype MachineActorType = (machine: Null)
    #[must_use]
    pub fn machine_actor_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(
            ty,
            sym::path::graph::types::principal::actor::MachineActorType,
            sym::machine,
        )
    }

    // newtype AiActorType = (ai: Null)
    #[must_use]
    pub fn ai_actor_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        unit_variant(
            ty,
            sym::path::graph::types::principal::actor::AiActorType,
            sym::ai,
        )
    }

    // type ActorType = UserActorType | MachineActorType | AiActorType
    #[must_use]
    pub fn actor_type(ty: &TypeBuilder<'_, '_>) -> TypeId {
        ty.union([
            self::user_actor_type(ty),
            self::machine_actor_type(ty),
            self::ai_actor_type(ty),
        ])
    }
}

pub(in crate::module::std_lib) struct Actor {
    _dependencies: (std_lib::core::uuid::Uuid,),
}

impl<'heap> StandardLibraryModule<'heap> for Actor {
    type Children = ();

    const CACHE_ID: CacheId = CacheId::GraphTypesPrincipalActor;

    fn name() -> Symbol<'heap> {
        sym::actor
    }

    fn define<S: Allocator + Clone>(
        context: &mut StandardLibraryContext<'_, 'heap, S>,
        cache: &mut ModuleCache<'heap, S>,
    ) -> ModuleDef<'heap, S> {
        let mut def = ModuleDef::new_in(context.alloc.clone());

        // HashQL modules will not feature cycle resolution. Because of the current types we're
        // cheating a bit here, and just define the type twice. Interning will only create a single
        // one.
        let uuid_ty = cache
            .request::<std_lib::core::uuid::Uuid>(context)
            .expect_newtype(sym::Uuid)
            .id;
        let entity_uuid_ty = entity::types::entity_uuid(
            &context.ty,
            Some(entity::types::EntityUuidDependencies { uuid: uuid_ty }),
        );
        let actor_entity_uuid_ty = types::actor_entity_uuid(
            &context.ty,
            Some(types::ActorEntityUuidDependencies {
                entity_uuid: entity_uuid_ty,
            }),
        );
        def.push(
            sym::ActorEntityUuid,
            ItemDef::newtype(context.ty.env, actor_entity_uuid_ty, &[]),
        );

        for (name, variant_ty) in [
            (sym::UserActorType, types::user_actor_type(&context.ty)),
            (
                sym::MachineActorType,
                types::machine_actor_type(&context.ty),
            ),
            (sym::AiActorType, types::ai_actor_type(&context.ty)),
        ] {
            def.push(name, ItemDef::newtype(context.ty.env, variant_ty, &[]));
        }
        def.push(
            sym::ActorType,
            ItemDef::r#type(context.ty.env, types::actor_type(&context.ty), &[]),
        );

        def
    }
}
