//! # HASH Graph Type Fetcher
//!
//! ## Workspace dependencies
#![cfg_attr(doc, doc = include_str!("../docs/dependency-diagram.html"))]

extern crate alloc;

pub mod fetcher;
pub mod fetcher_server;

pub use self::store::{FetchingPool, FetchingStore, FetchingStoreError, TypeFetcher};

mod store;
