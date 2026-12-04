//! Entities whose embeddings should be created again.

use core::{num::NonZeroU16, time::Duration};

use serde::{Deserialize, Serialize};
use type_system::{knowledge::entity::EntityId, principal::actor::ActorEntityUuid};

use crate::{BatchPolicy, Queue};

/// An entity whose embeddings should be created again from its current edition.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityEmbedding {
    pub entity_id: EntityId,
    /// The actor the entity is read as when its embeddings are created.
    // TODO: Decide with the team which actor embeddings run as. This is the writer for now.
    //   Batches that mix webs need one actor that may view every entity, and the `h` system
    //   machine may view only a few entity types (see `seed_policies.rs` in `postgres-store`).
    pub actor_id: ActorEntityUuid,
}

impl Queue for EntityEmbedding {
    fn batch() -> BatchPolicy {
        BatchPolicy {
            max_size: NonZeroU16::new(500).expect("batch size should not be zero"),
            max_wait: Duration::from_secs(5),
        }
    }

    fn name() -> &'static str {
        "embedding.entity"
    }

    fn retry_delays() -> Vec<Duration> {
        vec![
            Duration::from_secs(5),
            Duration::from_secs(30),
            Duration::from_secs(300),
        ]
    }
}
