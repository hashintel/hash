//! Webhooks to deliver to subscribers.

use core::time::Duration;

use hash_graph_temporal_versioning::{DecisionTime, Timestamp};
use serde::{Deserialize, Serialize};
use type_system::knowledge::entity::EntityId;
use url::Url;

use crate::Queue;

/// A change to deliver to one webhook subscription.
///
/// `Debug` shows the origin of the URL only, because its path or query can hold a token of the
/// subscriber.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, derive_more::Debug)]
#[serde(rename_all = "camelCase")]
pub struct WebhookDelivery {
    /// The webhook subscription the change is delivered to. Its web ID and entity UUID make the
    /// endpoint ID; a draft ID is not part of it.
    pub subscription_id: EntityId,
    #[debug("{:?}", url.origin().ascii_serialization())]
    pub url: Url,
    pub signature_scheme: WebhookSignatureScheme,
    pub event: WebhookEvent,
}

/// How a delivery is signed, as the subscription's `Webhook Signature Scheme` says.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "scheme", rename_all = "camelCase")]
pub enum WebhookSignatureScheme {
    /// HMAC-SHA256 with secrets that the receiver also has, read from Vault.
    #[serde(rename_all = "camelCase")]
    V1 {
        /// The path of the current secret in the key-value engine, under its mount. It is under
        /// `webhooks/<webId>/<entityUuid>/` of the subscription, or the worker parks the job.
        secret_path: String,
        /// The paths of the secrets that the current one replaced, while a rotation lasts, under
        /// the same prefix.
        previous_secret_paths: Vec<String>,
    },
    /// Ed25519 with the key pair that every subscription of the environment shares.
    V2a,
}

/// The change to an entity that a delivery reports.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookEvent {
    pub event_type: EntityEventType,
    pub entity_id: EntityId,
    /// When the change happened.
    pub decision_time: Timestamp<DecisionTime>,
}

/// What a change did to an entity, named as the `type` of a webhook payload.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum EntityEventType {
    #[serde(rename = "entity.created")]
    Created,
    #[serde(rename = "entity.updated")]
    Updated,
    #[serde(rename = "entity.archived")]
    Archived,
    #[serde(rename = "entity.unarchived")]
    Unarchived,
    #[serde(rename = "entity.purged")]
    Purged,
    #[serde(rename = "entity.erased")]
    Erased,
}

impl Queue for WebhookDelivery {
    fn name() -> &'static str {
        "webhook.delivery"
    }

    /// The example schedule of Standard Webhooks, which spans about three days.
    fn retry_delays() -> Vec<Duration> {
        vec![
            Duration::from_secs(5),
            Duration::from_mins(5),
            Duration::from_mins(30),
            Duration::from_hours(2),
            Duration::from_hours(5),
            Duration::from_hours(10),
            Duration::from_hours(14),
            Duration::from_hours(20),
            Duration::from_hours(24),
        ]
    }
}
