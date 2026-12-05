use core::{future, num::NonZero, time::Duration};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_graph_postgres_store::store::{
    AsClient as _, DatabaseConnectionInfo, DatabasePoolConfig, EntityChangeKind, EntityOutboxEvent,
    EntityOutboxMatch, MatchedSubscription, PostgresStorePool, PostgresStoreSettings,
};
use hash_graph_relay::{PublishError, Publisher, RelayConfig};
use hash_graph_store::pool::StorePool as _;
use hash_queue::{
    Broker,
    queues::{
        entity_embedding::EntityEmbedding,
        webhook_delivery::{
            EntityEventType, WebhookDelivery, WebhookEvent, WebhookSignatureScheme,
        },
    },
};
use serde::Deserialize;
use tokio::signal;
use type_system::knowledge::entity::EntityId;
use url::Url;

use crate::error::GraphError;

/// CLI arguments for the `relay` subcommand.
#[derive(Debug, Parser)]
pub struct RelayArgs {
    #[clap(flatten)]
    pub db_info: DatabaseConnectionInfo,

    #[clap(flatten)]
    pub pool_config: DatabasePoolConfig,

    /// The name the relay takes its lock and stores its cursor under.
    ///
    /// Relays of the same name share one cursor, and only one of them publishes at a time.
    #[clap(long, default_value = "log", env = "HASH_GRAPH_RELAY_NAME")]
    pub name: String,

    /// The most events the relay reads from the outbox at once.
    #[clap(long, default_value = "1000", env = "HASH_GRAPH_RELAY_PAGE_SIZE")]
    pub page_size: NonZero<u32>,

    /// How many milliseconds the relay waits before it reads again after it found no event.
    #[clap(
        long,
        default_value_t = 1000,
        env = "HASH_GRAPH_RELAY_POLL_INTERVAL_MS"
    )]
    pub poll_interval_ms: u64,

    /// The URL of the `RabbitMQ` broker the relay publishes jobs to.
    ///
    /// Without it the relay logs every event and publishes nothing.
    #[clap(long, env = "HASH_RABBITMQ_URL", hide_env_values = true)]
    pub rabbitmq_url: Option<String>,
}

/// Logs every event instead of publishing it.
struct LogPublisher;

impl Publisher for LogPublisher {
    fn publish(
        &self,
        matched: &EntityOutboxMatch,
    ) -> impl Future<Output = Result<(), Report<PublishError>>> + Send {
        tracing::info!(event = ?matched.event, "read an entity change from the outbox");
        future::ready(Ok(()))
    }
}

/// The embedding job that `event` asks for.
///
/// Embeddings are created for live entities only, so a change to a draft asks for none.
const fn entity_embedding_job(event: &EntityOutboxEvent) -> Option<EntityEmbedding> {
    match event.change_kind {
        EntityChangeKind::Created | EntityChangeKind::Updated => {}
        EntityChangeKind::Archived
        | EntityChangeKind::Unarchived
        | EntityChangeKind::Purged
        | EntityChangeKind::Erased => return None,
    }
    if event.entity_id.draft_id.is_some() {
        return None;
    }

    Some(EntityEmbedding {
        entity_id: event.entity_id,
        actor_id: event.actor_id,
    })
}

const WEBHOOK_SUBSCRIPTION_ENTITY_TYPE: &str =
    "https://hash.ai/@h/types/entity-type/webhook-subscription/";

/// The properties of a webhook subscription that a delivery is built from.
#[derive(Deserialize)]
struct WebhookSubscriptionProperties {
    #[serde(rename = "https://hash.ai/@h/types/property-type/webhook-url/")]
    url: String,
    #[serde(rename = "https://hash.ai/@h/types/property-type/webhook-signature-scheme/")]
    signature_scheme: SignatureSchemeProperty,
}

/// A `Webhook Signature Scheme`, which is an object whose one key names the scheme.
#[derive(Deserialize)]
#[expect(
    clippy::empty_enum_variants_with_brackets,
    reason = "the value of the `v2a` key is an empty object, which a unit variant does not accept"
)]
enum SignatureSchemeProperty {
    #[serde(rename = "https://hash.ai/@h/types/property-type/webhook-signature-scheme-v1/")]
    V1 {
        /// The path of the current secret, followed by the paths of the secrets it replaced.
        #[serde(rename = "https://hash.ai/@h/types/property-type/vault-path/")]
        vault_paths: Vec<String>,
    },
    #[serde(rename = "https://hash.ai/@h/types/property-type/webhook-signature-scheme-v2a/")]
    V2a {},
}

const fn entity_event_type(change_kind: EntityChangeKind) -> EntityEventType {
    match change_kind {
        EntityChangeKind::Created => EntityEventType::Created,
        EntityChangeKind::Updated => EntityEventType::Updated,
        EntityChangeKind::Archived => EntityEventType::Archived,
        EntityChangeKind::Unarchived => EntityEventType::Unarchived,
        EntityChangeKind::Purged => EntityEventType::Purged,
        EntityChangeKind::Erased => EntityEventType::Erased,
    }
}

/// The webhook delivery that tells `subscription` about `event`.
///
/// Returns `None` if `subscription` is not a webhook subscription, and for a change to a draft,
/// because webhooks report changes to live entities only.
///
/// # Errors
///
/// - if the subscription has no URL or signature scheme that a delivery can be built from. The
///   error does not contain the URL, which can hold a token of the subscriber.
fn webhook_delivery(
    event: &EntityOutboxEvent,
    subscription: &MatchedSubscription,
) -> Result<Option<WebhookDelivery>, serde_json::Error> {
    use serde::de::Error as _;

    if event.entity_id.draft_id.is_some()
        || !subscription
            .entity_type_base_urls
            .iter()
            .any(|base_url| base_url.as_str() == WEBHOOK_SUBSCRIPTION_ENTITY_TYPE)
    {
        return Ok(None);
    }

    let WebhookSubscriptionProperties {
        url,
        signature_scheme,
    } = serde_json::from_value(serde_json::to_value(&subscription.properties)?)?;
    let signature_scheme = match signature_scheme {
        SignatureSchemeProperty::V1 { vault_paths } => {
            let mut vault_paths = vault_paths.into_iter();
            WebhookSignatureScheme::V1 {
                secret_path: vault_paths.next().ok_or_else(|| {
                    serde_json::Error::custom("the `v1` signature scheme lists no Vault path")
                })?,
                previous_secret_paths: vault_paths.collect(),
            }
        }
        SignatureSchemeProperty::V2a {} => WebhookSignatureScheme::V2a,
    };

    Ok(Some(WebhookDelivery {
        subscription_id: EntityId {
            web_id: event.entity_id.web_id,
            entity_uuid: subscription.entity_uuid,
            draft_id: None,
        },
        url: Url::parse(&url).map_err(serde_json::Error::custom)?,
        signature_scheme,
        event: WebhookEvent {
            event_type: entity_event_type(event.change_kind),
            entity_id: event.entity_id,
            decision_time: event.decision_time,
        },
    }))
}

/// The webhook deliveries that `matched` asks for.
///
/// A subscription that no delivery can be built for is logged and left out, so that it does not
/// hold back the changes of every web.
fn webhook_deliveries(matched: &EntityOutboxMatch) -> Vec<WebhookDelivery> {
    matched
        .subscriptions
        .iter()
        .filter_map(|subscription| {
            webhook_delivery(&matched.event, subscription).unwrap_or_else(|error| {
                tracing::error!(
                    %error,
                    web_id = %matched.event.entity_id.web_id,
                    subscription = %subscription.entity_uuid,
                    "skipped a webhook subscription that no delivery can be built for"
                );
                None
            })
        })
        .collect()
}

/// Publishes the jobs that an event asks for to their queues.
struct QueuePublisher {
    broker: Broker,
}

impl Publisher for QueuePublisher {
    async fn publish(&self, matched: &EntityOutboxMatch) -> Result<(), Report<PublishError>> {
        let event = &matched.event;
        if let Some(job) = entity_embedding_job(event) {
            self.broker
                .publish(&job)
                .await
                .change_context(PublishError)?;
        }
        for job in webhook_deliveries(matched) {
            self.broker
                .publish(&job)
                .await
                .change_context(PublishError)?;
        }
        Ok(())
    }
}

/// Completes once the process is interrupted.
async fn interrupted() {
    if let Err(error) = signal::ctrl_c().await {
        tracing::error!(%error, "could not listen for the interrupt signal");
    }
}

/// Publishes the entity outbox until the process is interrupted.
///
/// # Errors
///
/// Returns an error if the database or the broker cannot be reached or the relay fails.
pub async fn relay(args: RelayArgs) -> Result<(), Report<GraphError>> {
    let pool = PostgresStorePool::new(
        &args.db_info,
        &args.pool_config,
        PostgresStoreSettings::default(),
    )
    .change_context(GraphError)?;
    let store = pool.acquire(None).await.change_context(GraphError)?;

    // The relay's lock lives as long as its connection. Without keepalives the database holds
    // the connection of a host that vanished, and with it the lock, for hours.
    store
        .as_client()
        .batch_execute(
            "SET tcp_keepalives_idle = 10;
             SET tcp_keepalives_interval = 5;
             SET tcp_keepalives_count = 3;",
        )
        .await
        .change_context(GraphError)?;

    let config = RelayConfig {
        name: args.name,
        page_size: args.page_size,
        poll_interval: Duration::from_millis(args.poll_interval_ms),
    };
    match args.rabbitmq_url {
        Some(url) => {
            let broker = Broker::connect(&url).await.change_context(GraphError)?;
            hash_graph_relay::run(&store, &QueuePublisher { broker }, &config, interrupted()).await
        }
        None => hash_graph_relay::run(&store, &LogPublisher, &config, interrupted()).await,
    }
    .change_context(GraphError)
}

#[cfg(test)]
mod tests {
    use hash_graph_postgres_store::store::{
        EntityChangeKind, EntityOutboxCursor, EntityOutboxEvent, EntityOutboxMatch,
        MatchedSubscription, TransactionId,
    };
    use hash_graph_temporal_versioning::Timestamp;
    use hash_queue::queues::{
        entity_embedding::EntityEmbedding,
        webhook_delivery::{
            EntityEventType, WebhookDelivery, WebhookEvent, WebhookSignatureScheme,
        },
    };
    use rstest::rstest;
    use serde_json::{Value as JsonValue, json};
    use type_system::{
        knowledge::entity::{
            EntityId,
            id::{DraftId, EntityUuid},
        },
        ontology::BaseUrl,
        principal::{actor::ActorEntityUuid, actor_group::WebId},
    };
    use url::Url;
    use uuid::Uuid;

    use super::{entity_embedding_job, webhook_deliveries, webhook_delivery};

    const WEBHOOK_SUBSCRIPTION: &str = "https://hash.ai/@h/types/entity-type/webhook-subscription/";
    const FLOW_SUBSCRIPTION: &str = "https://hash.ai/@h/types/entity-type/flow-subscription/";
    const GRAPH_SUBSCRIPTION: &str = "https://hash.ai/@h/types/entity-type/graph-subscription/";
    const URL: &str = "https://hash.ai/@h/types/property-type/webhook-url/";
    const SCHEME: &str = "https://hash.ai/@h/types/property-type/webhook-signature-scheme/";
    const SCHEME_V1: &str = "https://hash.ai/@h/types/property-type/webhook-signature-scheme-v1/";
    const SCHEME_V2A: &str = "https://hash.ai/@h/types/property-type/webhook-signature-scheme-v2a/";
    const VAULT_PATH: &str = "https://hash.ai/@h/types/property-type/vault-path/";

    fn event(change_kind: EntityChangeKind, draft: bool) -> EntityOutboxEvent {
        EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                transaction_id: TransactionId::new(1),
                ordinal: 0,
            },
            change_kind,
            actor_id: ActorEntityUuid::new(Uuid::from_u128(1)),
            entity_id: EntityId {
                web_id: WebId::new(Uuid::from_u128(2)),
                entity_uuid: EntityUuid::new(Uuid::from_u128(3)),
                draft_id: draft.then(|| DraftId::new(Uuid::from_u128(4))),
            },
            transaction_time: Timestamp::UNIX_EPOCH,
            decision_time: Timestamp::UNIX_EPOCH,
        }
    }

    fn subscription(entity_type: &str, properties: JsonValue) -> MatchedSubscription {
        MatchedSubscription {
            entity_uuid: EntityUuid::new(Uuid::from_u128(5)),
            created_by_id: ActorEntityUuid::new(Uuid::from_u128(6)),
            entity_type_base_urls: [entity_type, GRAPH_SUBSCRIPTION]
                .map(|base_url| {
                    BaseUrl::new(base_url.to_owned()).expect("the base URL should be valid")
                })
                .to_vec(),
            properties: serde_json::from_value(properties)
                .expect("the properties should be a property object"),
        }
    }

    #[rstest]
    #[case::created(EntityChangeKind::Created, false, true)]
    #[case::updated(EntityChangeKind::Updated, false, true)]
    #[case::created_draft(EntityChangeKind::Created, true, false)]
    #[case::updated_draft(EntityChangeKind::Updated, true, false)]
    #[case::archived(EntityChangeKind::Archived, false, false)]
    #[case::unarchived(EntityChangeKind::Unarchived, false, false)]
    #[case::purged(EntityChangeKind::Purged, false, false)]
    #[case::erased(EntityChangeKind::Erased, false, false)]
    fn embedding_job(
        #[case] change_kind: EntityChangeKind,
        #[case] draft: bool,
        #[case] expects_job: bool,
    ) {
        let event = event(change_kind, draft);

        assert_eq!(
            entity_embedding_job(&event),
            expects_job.then_some(EntityEmbedding {
                entity_id: event.entity_id,
                actor_id: event.actor_id,
            })
        );
    }

    #[rstest]
    #[case::v2a(json!({ SCHEME_V2A: {} }), WebhookSignatureScheme::V2a)]
    #[case::v1(
        json!({ SCHEME_V1: { VAULT_PATH: ["current", "previous", "older"] } }),
        WebhookSignatureScheme::V1 {
            secret_path: "current".to_owned(),
            previous_secret_paths: vec!["previous".to_owned(), "older".to_owned()],
        }
    )]
    fn webhook_delivery_for_a_webhook_subscription(
        #[case] scheme: JsonValue,
        #[case] signature_scheme: WebhookSignatureScheme,
    ) {
        let event = event(EntityChangeKind::Archived, false);
        let subscription = subscription(
            WEBHOOK_SUBSCRIPTION,
            json!({ URL: "https://example.com/hook?token=secret", SCHEME: scheme }),
        );

        assert_eq!(
            webhook_delivery(&event, &subscription).expect("the subscription should be valid"),
            Some(WebhookDelivery {
                subscription_id: EntityId {
                    web_id: event.entity_id.web_id,
                    entity_uuid: subscription.entity_uuid,
                    draft_id: None,
                },
                url: Url::parse("https://example.com/hook?token=secret")
                    .expect("the URL should be valid"),
                signature_scheme,
                event: WebhookEvent {
                    event_type: EntityEventType::Archived,
                    entity_id: event.entity_id,
                    decision_time: event.decision_time,
                },
            })
        );
    }

    #[test]
    fn no_webhook_delivery_for_another_subscription() {
        let subscription = subscription(FLOW_SUBSCRIPTION, json!({}));

        assert_eq!(
            webhook_delivery(&event(EntityChangeKind::Updated, false), &subscription)
                .expect("the subscription should not be read"),
            None
        );
    }

    #[test]
    fn no_webhook_delivery_for_a_draft() {
        let subscription = subscription(
            WEBHOOK_SUBSCRIPTION,
            json!({ URL: "https://example.com/hook", SCHEME: { SCHEME_V2A: {} } }),
        );

        assert_eq!(
            webhook_delivery(&event(EntityChangeKind::Updated, true), &subscription)
                .expect("the subscription should be valid"),
            None
        );
    }

    #[rstest]
    #[case::no_url(json!({ SCHEME: { SCHEME_V2A: {} } }))]
    #[case::no_scheme(json!({ URL: "https://example.com/hook" }))]
    #[case::unknown_scheme(json!({ URL: "https://example.com/hook", SCHEME: { VAULT_PATH: {} } }))]
    #[case::v1_without_path(
        json!({ URL: "https://example.com/hook", SCHEME: { SCHEME_V1: { VAULT_PATH: [] } } })
    )]
    fn malformed_webhook_subscription_is_an_error(#[case] properties: JsonValue) {
        let subscription = subscription(WEBHOOK_SUBSCRIPTION, properties);

        webhook_delivery(&event(EntityChangeKind::Updated, false), &subscription)
            .expect_err("the subscription should be malformed");
    }

    #[test]
    fn error_of_an_invalid_url_does_not_contain_it() {
        let subscription = subscription(
            WEBHOOK_SUBSCRIPTION,
            json!({ URL: "example.com/hook?token=secret", SCHEME: { SCHEME_V2A: {} } }),
        );

        let error = webhook_delivery(&event(EntityChangeKind::Updated, false), &subscription)
            .expect_err("the URL should be invalid");
        assert!(!error.to_string().contains("secret"), "{error}");
    }

    #[test]
    fn malformed_webhook_subscription_is_left_out() {
        let valid = |url: &str| {
            subscription(
                WEBHOOK_SUBSCRIPTION,
                json!({ URL: url, SCHEME: { SCHEME_V2A: {} } }),
            )
        };
        let matched = EntityOutboxMatch {
            event: event(EntityChangeKind::Updated, false),
            subscriptions: vec![
                valid("https://example.com/first"),
                subscription(WEBHOOK_SUBSCRIPTION, json!({})),
                valid("https://example.com/second"),
            ],
        };

        let urls: Vec<_> = webhook_deliveries(&matched)
            .into_iter()
            .map(|delivery| delivery.url.to_string())
            .collect();
        assert_eq!(
            urls,
            ["https://example.com/first", "https://example.com/second"]
        );
    }
}
