//! # HASH Graph Types
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

pub mod knowledge;
pub mod ontology;

pub use self::embedding::Embedding;

mod embedding;
