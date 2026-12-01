//! The queues, one module each.
//!
//! To add a queue, add a module with its job type and [`Queue`](crate::Queue) implementation,
//! and declare it in [`declare`].

pub mod temporal_trigger;
pub mod webhook_delivery;

use lapin::Channel;

use self::{temporal_trigger::TemporalTrigger, webhook_delivery::WebhookDelivery};
use crate::topology;

/// Declares the `hash` exchange and every queue.
pub(crate) async fn declare(channel: &Channel) -> Result<(), lapin::Error> {
    topology::declare_exchange(channel).await?;
    topology::declare::<WebhookDelivery>(channel).await?;
    topology::declare::<TemporalTrigger>(channel).await
}
