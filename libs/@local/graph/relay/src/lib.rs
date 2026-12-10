//! # HASH Graph Relay
//!
//! Reads entity changes from the Graph's transactional outbox and publishes them to the message
//! queue.
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]

#[cfg(test)]
mod tests {
    /// The unit test run fails for a crate that runs no test.
    #[test]
    fn placeholder() {}
}
