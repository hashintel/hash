use core::alloc::Allocator;

// This is in a separate module, to facilitate: https://linear.app/hash/issue/H-4735/hashql-convert-rust-types-into-hashql-types
use crate::{
    module::std_lib::{
        CacheId, ModuleCache, ModuleDef, StandardLibraryContext, StandardLibraryModule,
    },
    symbol::{Symbol, sym},
    r#type::{TypeBuilder, TypeId},
};

pub mod knowledge;
pub mod ontology;
pub mod principal;
pub mod provenance;

/// Builds `newtype <name> = (<key>: Null)`, the type of an enum variant without fields.
// HACK(BE-551, BE-645): the key is what tells the variants of an enum apart once a value is decoded
// from JSON. It is needed until the semantic collapse (BE-551) is addressed and the new polymorphic
// type core exists (BE-645).
fn unit_variant(ty: &TypeBuilder<'_, '_>, name: Symbol<'static>, key: Symbol<'static>) -> TypeId {
    ty.opaque(name, ty.r#struct([(key, ty.null())]))
}

pub(in crate::module::std_lib) struct Types {
    _dependencies: (),
}

impl<'heap> StandardLibraryModule<'heap> for Types {
    type Children = (
        self::knowledge::Knowledge,
        self::ontology::Ontology,
        self::principal::Principal,
        self::provenance::Provenance,
    );

    const CACHE_ID: CacheId = CacheId::GraphTypes;

    fn name() -> Symbol<'heap> {
        sym::types
    }

    fn define<S: Allocator + Clone>(
        context: &mut StandardLibraryContext<'_, 'heap, S>,
        _: &mut ModuleCache<'heap, S>,
    ) -> ModuleDef<'heap, S> {
        ModuleDef::new_in(context.alloc.clone())
    }
}
