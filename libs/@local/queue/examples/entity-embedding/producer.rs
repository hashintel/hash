//! Publishes entity embedding jobs for random entities, all for one actor. The first argument is
//! the number of jobs, 1,100 if none is given.
//!
//! Each publish waits until the broker has stored the job. The producer logs the total, average
//! and slowest time those publishes took.

use core::{num::NonZeroU32, time::Duration};
use std::{env, time::Instant};

use error_stack::Report;
use hash_queue::{Broker, QueueError, queues::entity_embedding::EntityEmbedding};
use type_system::{
    knowledge::entity::{EntityId, id::EntityUuid},
    principal::{actor::ActorEntityUuid, actor_group::WebId},
};
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<(), Report<QueueError>> {
    tracing_subscriber::fmt()
        .with_max_level(tracing::Level::INFO)
        .init();

    let count = env::args().nth(1).map_or(
        NonZeroU32::new(1_100).expect("the default job count should not be zero"),
        |count| {
            count
                .parse()
                .expect("the job count should be a positive number")
        },
    );

    let broker = Broker::connect("amqp://localhost:5672").await?;
    let actor_id = ActorEntityUuid::new(Uuid::now_v7());
    let mut publishing = Duration::ZERO;
    let mut slowest = Duration::ZERO;
    for _ in 0..count.get() {
        let job = EntityEmbedding {
            entity_id: EntityId {
                web_id: WebId::new(Uuid::now_v7()),
                entity_uuid: EntityUuid::new(Uuid::now_v7()),
                draft_id: None,
            },
            actor_id,
        };
        let started = Instant::now();
        broker.publish(Uuid::now_v7(), &job).await?;
        let elapsed = started.elapsed();
        publishing += elapsed;
        slowest = slowest.max(elapsed);
    }
    tracing::info!(
        count,
        total = ?publishing,
        average = ?publishing / count.get(),
        ?slowest,
        "published entity embedding jobs"
    );
    Ok(())
}
