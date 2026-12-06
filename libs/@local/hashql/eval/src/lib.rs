//! # HashQL Eval
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![expect(clippy::indexing_slicing, unsafe_code)]
#![feature(
    // Language Features
    coverage_attribute,
    exhaustive_patterns,

    // Library Features
    allocator_ext,
    const_cmp,
    const_convert,
    derive_const,
    const_trait_impl,
    get_mut_unchecked,
    impl_trait_in_assoc_type,
    iter_array_chunks,
    maybe_uninit_fill,
    try_blocks,
    array_try_map,
)]
#![cfg_attr(test, feature(
    // Library Features
    iter_intersperse
))]

extern crate alloc;
pub mod context;
pub mod error;
pub mod intern;
pub mod orchestrator;
pub mod postgres;

#[cfg(test)]
mod tests {

    #[test]
    fn it_works() {
        assert_eq!(2, 2); // if this isn't true, then something went *horribly* wrong in the universe.
    }
}
