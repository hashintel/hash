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
    fn name() -> &'static str {
        "temporal.trigger"
    }

    fn retry_delays() -> Vec<Duration> {
        vec![Duration::from_secs(1), Duration::from_secs(5)]
    }
}
