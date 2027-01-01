#![cfg_attr(doc, doc = include_str!("../README.md"))]
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod run;
mod stage;
mod storage;
#[cfg(test)]
mod testing;
#[cfg(test)]
mod tests;

pub use self::{
    run::{Failure, Input, RunError, RunId, RunRecord, Stage, StartInput, complete, start},
    stage::{StageError, run_stage},
    storage::{Integration, Storage, StorageError},
};
