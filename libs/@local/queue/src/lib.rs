//! # HASH Queue
//!
//! RabbitMQ queues for HASH jobs, one module each in [`queues`], and a [`Broker`] that publishes
//! and consumes them.
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

pub use self::{
    broker::{Broker, Job},
    error::QueueError,
    retry::{MAX_RETRY_DELAY, Retry},
    topology::{BatchPolicy, Queue},
};

pub mod queues;

mod broker;
mod error;
mod retry;
mod topology;
