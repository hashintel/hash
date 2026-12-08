//! # HASH Graph Type Fetcher
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

pub mod fetcher;
pub mod fetcher_server;

pub use self::store::{FetchingPool, FetchingStore, FetchingStoreError, TypeFetcher};

mod store;
