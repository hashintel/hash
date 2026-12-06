//! # HASH Graph Store
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]
#![feature(
    // Language Features
    impl_trait_in_assoc_type
)]
extern crate alloc;

pub mod account;
pub mod api_token;
pub mod data_type;
pub mod email_subscription;
pub mod entity;
pub mod entity_type;
pub mod identity_provider;
pub mod oauth_provider;
pub mod property_type;
pub mod user_deletion;

pub mod error;
pub mod filter;
pub mod migration;
pub mod pool;
pub mod query;
pub mod subgraph;
