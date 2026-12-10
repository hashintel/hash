//! Webhooks to deliver to subscribers.

use core::time::Duration;

use serde::{Deserialize, Serialize};

use crate::Queue;

/// A placeholder webhook delivery.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebhookDelivery {
    pub entity_id: String,
}

impl Queue for WebhookDelivery {
    fn name() -> &'static str {
        "webhook.delivery"
    }

    fn retry_delays() -> Vec<Duration> {
        vec![
            Duration::from_secs(1),
            Duration::from_secs(5),
            Duration::from_secs(15),
        ]
    }
}
