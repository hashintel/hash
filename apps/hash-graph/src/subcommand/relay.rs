use core::{fmt, future, num::NonZero, time::Duration};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_graph_postgres_store::store::{
    AsClient as _, DatabaseConnectionInfo, DatabasePoolConfig, EntityChangeKind, EntityOutboxEvent,
    EntityOutboxMatch, MatchedSubscription, PostgresStorePool, PostgresStoreSettings,
};
use hash_graph_relay::{PublishError, Publisher, RelayConfig};
use hash_graph_store::pool::StorePool as _;
use hash_queue::{
    Broker, Queue,
    queues::{
        entity_embedding::EntityEmbedding,
        webhook_delivery::{
            EntityEventType, WebhookDelivery, WebhookEvent, WebhookSignatureScheme,
        },
    },
};
use serde::Deserialize;
use serde_json::Value as JsonValue;
use tokio::signal::unix::{SignalKind, signal};
use type_system::knowledge::entity::{EntityId, id::EntityUuid};
use url::Url;
use uuid::Uuid;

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
    /// Relays of the same name share one cursor, and only one of them publishes at a time. A
    /// relay that only logs keeps a cursor of its own under this name.
    #[clap(long, default_value = "log", env = "HASH_GRAPH_RELAY_NAME")]
    pub name: String,

    /// The most events the relay reads from the outbox at once.
    #[clap(long, default_value = "1000", env = "HASH_GRAPH_RELAY_PAGE_SIZE")]
    pub page_size: NonZero<u32>,

    /// How many milliseconds the relay waits before it reads again after it found no event.
    #[clap(
        long,
        default_value = "1000",
        env = "HASH_GRAPH_RELAY_POLL_INTERVAL_MS"
    )]
    pub poll_interval_ms: NonZero<u64>,

    /// The URL of the `RabbitMQ` broker the relay publishes jobs to. The relay does not start
    /// without it unless it only logs.
    #[clap(long, env = "HASH_RABBITMQ_URL", hide_env_values = true)]
    pub rabbitmq_url: Option<String>,

    /// Log every event instead of publishing it, also when a broker URL is set.
    #[clap(long, env = "HASH_GRAPH_RELAY_LOG_ONLY")]
    pub log_only: bool,
}

impl RelayArgs {
    /// The name the relay takes its lock and stores its cursor under.
    ///
    /// A relay that only logs moves its cursor past events that it publishes nowhere. Under the
    /// name of a publishing relay it would make that relay skip them, so it gets a name that no
    /// publishing relay has.
    fn relay_name(&self) -> String {
        if self.log_only {
            format!("log-only:{}", self.name)
        } else {
            self.name.clone()
        }
    }

    /// The URL of the broker the relay publishes to, or [`None`] if it only logs.
    ///
    /// # Errors
    ///
    /// - if the relay is to publish and has no broker URL. It must not fall back to logging: under
    ///   the name of a publishing relay it would move that relay's cursor past events that were
    ///   published nowhere.
    fn broker_url(&self) -> Result<Option<&str>, Report<GraphError>> {
        match (self.log_only, self.rabbitmq_url.as_deref()) {
            (true, _) => Ok(None),
            (false, Some(url)) => Ok(Some(url)),
            (false, None) => Err(Report::new(GraphError).attach(
                "the relay needs `--rabbitmq-url` (`HASH_RABBITMQ_URL`) unless it only logs \
                 (`--log-only`)",
            )),
        }
    }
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
        // The patch that unarchives an entity can change its properties as well.
        EntityChangeKind::Created | EntityChangeKind::Updated | EntityChangeKind::Unarchived => {}
        EntityChangeKind::Archived | EntityChangeKind::Purged | EntityChangeKind::Erased => {
            return None;
        }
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
const FLOW_SUBSCRIPTION_ENTITY_TYPE: &str =
    "https://hash.ai/@h/types/entity-type/flow-subscription/";
const WEBHOOK_URL_PROPERTY: &str = "https://hash.ai/@h/types/property-type/webhook-url/";
const WEBHOOK_SIGNATURE_SCHEME_PROPERTY: &str =
    "https://hash.ai/@h/types/property-type/webhook-signature-scheme/";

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

/// Why no delivery can be built for a webhook subscription.
///
/// A webhook URL can hold a token of the subscriber and a Vault path names a secret, so the
/// reasons name the property and never its value.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
enum MalformedWebhookSubscription {
    Properties,
    Url,
    SignatureScheme,
    VaultPath,
}

impl fmt::Display for MalformedWebhookSubscription {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str(match self {
            Self::Properties => "its properties cannot be read",
            Self::Url => "its webhook URL is missing or not a URL",
            Self::SignatureScheme => "its signature scheme is missing or not one the relay knows",
            Self::VaultPath => "its `v1` signature scheme lists no Vault path",
        })
    }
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

/// The webhook delivery that tells the webhook subscription `subscription` about `event`.
///
/// A change to a draft is delivered like any other, and the entity ID of the delivery names the
/// draft.
///
/// # Errors
///
/// - if the subscription has no URL or signature scheme that a delivery can be built from
fn webhook_delivery(
    event: &EntityOutboxEvent,
    subscription: &MatchedSubscription,
) -> Result<WebhookDelivery, MalformedWebhookSubscription> {
    let properties = serde_json::to_value(&subscription.properties)
        .map_err(|_error| MalformedWebhookSubscription::Properties)?;

    let url = properties
        .get(WEBHOOK_URL_PROPERTY)
        .and_then(JsonValue::as_str)
        .and_then(|url| Url::parse(url).ok())
        .ok_or(MalformedWebhookSubscription::Url)?;

    let signature_scheme = properties
        .get(WEBHOOK_SIGNATURE_SCHEME_PROPERTY)
        .and_then(|scheme| SignatureSchemeProperty::deserialize(scheme).ok())
        .ok_or(MalformedWebhookSubscription::SignatureScheme)?;
    let signature_scheme = match signature_scheme {
        SignatureSchemeProperty::V1 { vault_paths } => {
            let mut vault_paths = vault_paths.into_iter();
            WebhookSignatureScheme::V1 {
                secret_path: vault_paths
                    .next()
                    .ok_or(MalformedWebhookSubscription::VaultPath)?,
                previous_secret_paths: vault_paths.collect(),
            }
        }
        SignatureSchemeProperty::V2a {} => WebhookSignatureScheme::V2a,
    };

    Ok(WebhookDelivery {
        subscription_id: EntityId {
            web_id: event.entity_id.web_id,
            entity_uuid: subscription.entity_uuid,
            draft_id: None,
        },
        url,
        signature_scheme,
        event: WebhookEvent {
            event_type: entity_event_type(event.change_kind),
            entity_id: event.entity_id,
            decision_time: event.decision_time,
        },
    })
}

/// The webhook deliveries that `matched` asks for.
///
/// A webhook subscription that no delivery can be built for is logged and left out, so that it
/// does not hold back the changes of every web. A subscription that is neither a webhook nor a
/// flow subscription is logged as well, because the relay publishes nothing for it.
fn webhook_deliveries(matched: &EntityOutboxMatch) -> Vec<WebhookDelivery> {
    let event = &matched.event;
    matched
        .subscriptions
        .iter()
        .filter_map(|subscription| {
            let has_type = |entity_type: &str| {
                subscription
                    .entity_type_base_urls
                    .iter()
                    .any(|base_url| base_url.as_str() == entity_type)
            };

            if has_type(WEBHOOK_SUBSCRIPTION_ENTITY_TYPE) {
                webhook_delivery(event, subscription)
                    .inspect_err(|reason| {
                        tracing::error!(
                            %reason,
                            transaction_id = event.cursor.transaction_id.get(),
                            ordinal = event.cursor.ordinal,
                            web_id = %event.entity_id.web_id,
                            entity_uuid = %event.entity_id.entity_uuid,
                            subscription = %subscription.entity_uuid,
                            "skipped a webhook subscription that no delivery can be built for"
                        );
                    })
                    .ok()
            } else {
                if !has_type(FLOW_SUBSCRIPTION_ENTITY_TYPE) {
                    tracing::error!(
                        transaction_id = event.cursor.transaction_id.get(),
                        ordinal = event.cursor.ordinal,
                        web_id = %event.entity_id.web_id,
                        entity_uuid = %event.entity_id.entity_uuid,
                        subscription = %subscription.entity_uuid,
                        "skipped a subscription of a kind the relay publishes nothing for"
                    );
                }
                None
            }
        })
        .collect()
}

/// The namespace of the IDs that the relay publishes its jobs under.
const JOB_ID_NAMESPACE: Uuid = Uuid::from_u128(0xCF89_527C_2B02_41C2_BEB5_F2F1_FC60_8A08);

/// The ID that the job for `event` is published under on the queue of `Q`, for `subscription` if
/// the job is one of several that the event asks for on that queue.
///
/// It follows from the queue, from where the event sits in the outbox and from the subscription.
/// A job that the relay publishes a second time, because it could not store its cursor after the
/// first, therefore has the ID it had before, and its handler can tell that it is the same job.
fn job_id<Q: Queue>(event: &EntityOutboxEvent, subscription: Option<EntityUuid>) -> Uuid {
    let mut name = format!(
        "{}/{}/{}",
        Q::name(),
        event.cursor.transaction_id.get(),
        event.cursor.ordinal
    );
    if let Some(subscription) = subscription {
        name = format!("{name}/{subscription}");
    }
    Uuid::new_v5(&JOB_ID_NAMESPACE, name.as_bytes())
}

/// Publishes the jobs that an event asks for to their queues.
struct QueuePublisher {
    broker: Broker,
}

impl QueuePublisher {
    async fn publish_job<Q: Queue>(&self, id: Uuid, job: &Q) -> Result<(), Report<PublishError>> {
        self.broker
            .publish(id, job)
            .await
            .change_context(PublishError)
            .attach_with(|| format!("queue `{}`", Q::name()))
    }
}

impl Publisher for QueuePublisher {
    async fn publish(&self, matched: &EntityOutboxMatch) -> Result<(), Report<PublishError>> {
        let event = &matched.event;
        if let Some(job) = entity_embedding_job(event) {
            self.publish_job(job_id::<EntityEmbedding>(event, None), &job)
                .await?;
        }
        for job in webhook_deliveries(matched) {
            let subscription = job.subscription_id.entity_uuid;
            self.publish_job(job_id::<WebhookDelivery>(event, Some(subscription)), &job)
                .await?;
        }
        Ok(())
    }
}

/// Publishes the entity outbox until the process is interrupted or asked to terminate.
///
/// # Errors
///
/// Returns an error if the process cannot listen for its signals, the database or the broker
/// cannot be reached or the relay fails.
pub async fn relay(args: RelayArgs) -> Result<(), Report<GraphError>> {
    // Container runtimes stop a process with `SIGTERM`. Without a handler the relay would be
    // killed in the middle of a page and publish its start again.
    let mut interrupt = signal(SignalKind::interrupt()).change_context(GraphError)?;
    let mut terminate = signal(SignalKind::terminate()).change_context(GraphError)?;
    let broker_url = args.broker_url()?.map(str::to_owned);

    let pool = PostgresStorePool::new(
        &args.db_info,
        &args.pool_config,
        PostgresStoreSettings::default(),
    )
    .change_context(GraphError)?;
    let mut store = pool.acquire(None).await.change_context(GraphError)?;

    // The relay's lock lives as long as its connection. Without these settings the database
    // holds the connection of a host that vanished, and with it the lock, for a long time: the
    // keepalives end an idle connection after about 25 seconds, and the user timeout ends one on
    // which the host no longer acknowledges what the database sent.
    store
        .as_client()
        .batch_execute(
            "SET tcp_keepalives_idle = 10;
             SET tcp_keepalives_interval = 5;
             SET tcp_keepalives_count = 3;
             SET tcp_user_timeout = 25000;",
        )
        .await
        .change_context(GraphError)?;

    let config = RelayConfig {
        name: args.relay_name(),
        page_size: args.page_size,
        poll_interval: Duration::from_millis(args.poll_interval_ms.get()),
    };
    let shutdown = async {
        tokio::select! {
            _ = interrupt.recv() => {}
            _ = terminate.recv() => {}
        }
    };
    let outcome = if let Some(url) = broker_url {
        let broker = Broker::connect(&url).await.change_context(GraphError)?;
        hash_graph_relay::run(&mut store, &QueuePublisher { broker }, &config, shutdown).await
    } else {
        tracing::warn!(
            relay = %config.name,
            "the relay only logs the entity changes and publishes none of them"
        );
        hash_graph_relay::run(&mut store, &LogPublisher, &config, shutdown).await
    };
    outcome.change_context(GraphError)
}

#[cfg(test)]
mod tests {
    use clap::Parser as _;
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

    use super::{
        MalformedWebhookSubscription, RelayArgs, entity_embedding_job, job_id, webhook_deliveries,
        webhook_delivery,
    };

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
    #[case::unarchived(EntityChangeKind::Unarchived, false, true)]
    #[case::unarchived_draft(EntityChangeKind::Unarchived, true, false)]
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

    /// The arguments of a relay named `relay`. The other arguments are parsed, and a value that
    /// the environment of the test sets for one of these does not reach the test.
    fn args(log_only: bool, rabbitmq_url: Option<&str>) -> RelayArgs {
        RelayArgs {
            name: "relay".to_owned(),
            log_only,
            rabbitmq_url: rabbitmq_url.map(str::to_owned),
            ..RelayArgs::try_parse_from(["relay"])
                .expect("the relay should parse without arguments")
        }
    }

    #[rstest]
    #[case::publishing(false, Some("amqp://localhost:5672"), "relay", true)]
    #[case::log_only(true, None, "log-only:relay", false)]
    #[case::log_only_with_a_broker(true, Some("amqp://localhost:5672"), "log-only:relay", false)]
    fn relay_that_only_logs_keeps_a_cursor_of_its_own(
        #[case] log_only: bool,
        #[case] rabbitmq_url: Option<&str>,
        #[case] relay_name: &str,
        #[case] publishes: bool,
    ) {
        let args = args(log_only, rabbitmq_url);

        assert_eq!(args.relay_name(), relay_name);
        assert_eq!(
            args.broker_url().expect("the relay should start").is_some(),
            publishes
        );
    }

    #[test]
    fn job_id_follows_from_the_queue_the_place_in_the_outbox_and_the_subscription() {
        let event = event(EntityChangeKind::Updated, false);
        let next = EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                ordinal: event.cursor.ordinal + 1,
                ..event.cursor
            },
            ..event
        };
        let later = EntityOutboxEvent {
            cursor: EntityOutboxCursor {
                transaction_id: TransactionId::new(event.cursor.transaction_id.get() + 1),
                ..event.cursor
            },
            ..event
        };
        let [subscription, other_subscription] =
            [5, 6].map(|uuid| Some(EntityUuid::new(Uuid::from_u128(uuid))));

        let id = job_id::<WebhookDelivery>(&event, subscription);
        assert_eq!(job_id::<WebhookDelivery>(&event, subscription), id);
        assert_ne!(job_id::<WebhookDelivery>(&next, subscription), id);
        assert_ne!(job_id::<WebhookDelivery>(&later, subscription), id);
        assert_ne!(job_id::<WebhookDelivery>(&event, other_subscription), id);
        assert_ne!(job_id::<WebhookDelivery>(&event, None), id);
        assert_ne!(job_id::<EntityEmbedding>(&event, subscription), id);
    }

    #[test]
    fn relay_without_a_broker_does_not_fall_back_to_logging() {
        let _report = args(false, None)
            .broker_url()
            .expect_err("a relay that is to publish should not start without a broker URL");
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
            webhook_delivery(&event, &subscription),
            Ok(WebhookDelivery {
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
    fn webhook_delivery_for_a_change_to_a_draft_names_the_draft() {
        let event = event(EntityChangeKind::Updated, true);
        let subscription = subscription(
            WEBHOOK_SUBSCRIPTION,
            json!({ URL: "https://example.com/hook", SCHEME: { SCHEME_V2A: {} } }),
        );

        let delivery =
            webhook_delivery(&event, &subscription).expect("the subscription should be valid");
        assert_eq!(delivery.event.entity_id, event.entity_id);
        assert_eq!(delivery.subscription_id.draft_id, None);
    }

    #[rstest]
    #[case::no_url(json!({ SCHEME: { SCHEME_V2A: {} } }), MalformedWebhookSubscription::Url)]
    #[case::url_of_another_type(
        json!({ URL: 5, SCHEME: { SCHEME_V2A: {} } }),
        MalformedWebhookSubscription::Url
    )]
    #[case::invalid_url(
        json!({ URL: "example.com/hook?token=secret", SCHEME: { SCHEME_V2A: {} } }),
        MalformedWebhookSubscription::Url
    )]
    #[case::no_scheme(
        json!({ URL: "https://example.com/hook" }),
        MalformedWebhookSubscription::SignatureScheme
    )]
    #[case::unknown_scheme(
        json!({ URL: "https://example.com/hook", SCHEME: { VAULT_PATH: {} } }),
        MalformedWebhookSubscription::SignatureScheme
    )]
    #[case::v1_with_one_path_instead_of_a_list(
        json!({ URL: "https://example.com/hook", SCHEME: { SCHEME_V1: { VAULT_PATH: "secret" } } }),
        MalformedWebhookSubscription::SignatureScheme
    )]
    #[case::v1_without_path(
        json!({ URL: "https://example.com/hook", SCHEME: { SCHEME_V1: { VAULT_PATH: [] } } }),
        MalformedWebhookSubscription::VaultPath
    )]
    fn malformed_webhook_subscription_is_an_error(
        #[case] properties: JsonValue,
        #[case] reason: MalformedWebhookSubscription,
    ) {
        let subscription = subscription(WEBHOOK_SUBSCRIPTION, properties);

        assert_eq!(
            webhook_delivery(&event(EntityChangeKind::Updated, false), &subscription),
            Err(reason)
        );
    }

    #[rstest]
    #[case::flow(FLOW_SUBSCRIPTION)]
    #[case::neither_webhook_nor_flow(GRAPH_SUBSCRIPTION)]
    fn no_webhook_delivery_for_another_subscription(#[case] entity_type: &str) {
        let matched = EntityOutboxMatch {
            event: event(EntityChangeKind::Updated, false),
            subscriptions: vec![subscription(
                entity_type,
                json!({ URL: "https://example.com/hook", SCHEME: { SCHEME_V2A: {} } }),
            )],
        };

        assert_eq!(webhook_deliveries(&matched), []);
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
