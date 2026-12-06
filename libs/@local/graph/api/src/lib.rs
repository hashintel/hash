#![cfg_attr(doc, doc = include_str!("../README.md"))]
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![feature(
    // Language Features
    impl_trait_in_assoc_type,
    return_type_notation,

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
