//! Temporal workflows to start.

use core::time::Duration;

use serde::{Deserialize, Serialize};

use crate::Queue;

/// A placeholder request to start a Temporal workflow.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TemporalTrigger {
    pub text: String,
}

impl Queue for TemporalTrigger {
    const NAME: &'static str = "temporal.trigger";
    const RETRY_DELAYS: &'static [Duration] = &[Duration::from_secs(1), Duration::from_secs(5)];
}
