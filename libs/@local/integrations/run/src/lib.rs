#![cfg_attr(doc, doc = include_str!("../README.md"))]
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

extern crate alloc;

mod lake;
mod run;
mod runner;
mod stage;
mod storage;
#[cfg(test)]
mod testing;
#[cfg(test)]
mod tests;

pub use self::{
    lake::{Lake, LakeError, SourceFile, SourceFileError},
    run::{
        Failure, FinishedStage, Input, RunError, RunId, RunRecord, Stage, StartInput, complete,
        start,
    },
    runner::{RunRequest, Runner, Step, StepError},
    stage::{StageError, WorkError, capture, collect, run_stage},
    storage::{Integration, Storage, StorageError},
};
