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
///
/// An enum is a union of one newtype per variant. JSON keeps no newtype name, and a value read back
/// from it becomes the first variant of the union whose representation fits. Variants over `Null`
/// alone would all be read back as the first of them. The field gives each variant a key set of its
/// own, and a JSON object fits a closed struct only when their key sets are equal.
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
