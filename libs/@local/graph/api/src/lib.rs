#![cfg_attr(doc, doc = include_str!("../README.md"))]
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
#![feature(
    // Language Features
    impl_trait_in_assoc_type,
    return_type_notation,
    mut_restriction,

    // Library Features
    error_generic_member_access,
    allocator_ext
)]

extern crate alloc;

pub(crate) mod email_subscription;
pub(crate) mod identity_provider;
pub(crate) mod oauth_provider;
pub mod rest;
pub mod rpc;

#[cfg(test)]
#[path = "../tests/openapi/mod.rs"]
mod openapi_tests;
