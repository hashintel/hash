//! # HashQL HIR
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![expect(clippy::indexing_slicing)]
#![feature(
    // Language Features
    associated_type_defaults,
    coverage_attribute,
    exhaustive_patterns,
    macro_metavar_expr_concat,

    // Library Features
    const_cmp,
    const_convert,
    derive_const,
    const_index,
    const_trait_impl,
    try_trait_v2,
    maybe_uninit_fill
)]

extern crate alloc;

pub mod context;
pub mod error;
pub mod fold;
pub mod intern;
pub mod lower;
pub mod map;
pub mod node;
pub mod path;
pub mod pretty;
pub mod reify;
pub mod visit;

#[cfg(test)]
mod tests {
    #[test]
    fn it_works() {}
}
