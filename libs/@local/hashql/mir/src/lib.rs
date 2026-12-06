//! # HashQL MIR
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![feature(
    // Language Features
    associated_type_defaults,
    coverage_attribute,
    exhaustive_patterns,
    impl_trait_in_assoc_type,
    macro_metavar_expr_concat,
    const_trait_impl,
    stmt_expr_attributes,

    // Library Features
    allocator_ext,
    binary_heap_drain_sorted,
    clone_from_ref,
    const_cmp,
    const_convert,
    derive_const,
    const_index,
    const_type_name,
    get_mut_unchecked,
    iter_array_chunks,
    iter_collect_into,
    iterator_try_reduce,
    maybe_uninit_fill,
    maybe_uninit_uninit_array_transpose,
    option_into_flat_iter,
    step_trait,
    temporary_niche_types,
    try_trait_v2,
    variant_count,
    vec_repeat
)]
#![cfg_attr(test, feature(
    // Library Features
    maybe_uninit_array_assume_init,
))]
#![expect(clippy::indexing_slicing)]
extern crate alloc;

pub mod body;
pub mod builder;
pub mod context;
pub mod def;
pub mod error;
pub mod intern;
pub mod interpret;
pub mod intrinsic;
mod macros;
pub mod pass;
pub mod pretty;
pub mod reify;
#[cfg(test)]
pub(crate) mod tests;
pub mod visit;
