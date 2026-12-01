use error_stack::{Report, ResultExt as _};
use futures_util::StreamExt as _;
use lapin::{
    BasicProperties, Channel, Connection, ConnectionProperties,
    message::Delivery,
    options::{
        BasicAckOptions, BasicConsumeOptions, BasicPublishOptions, BasicQosOptions,
        ConfirmSelectOptions,
    },
    types::{AMQPValue, FieldTable},
};
use uuid::Uuid;

use crate::{
    Queue, QueueError, queues,
    topology::{EXCHANGE, failed_key, retry_queue},
};

const ATTEMPT_HEADER: &str = "x-attempt";
const ERROR_HEADER: &str = "x-error";
const PREFETCH: u16 = 8;

/// A job taken from queue `Q`, as a handler receives it.
#[derive(Debug)]
pub struct Job<Q> {
    /// The ID the job was published under. Retries keep it, so handlers can use it to
    /// deduplicate.
    pub id: Uuid,
    pub payload: Q,
}

impl<Q: Queue> Job<Q> {
    fn parse(delivery: &Delivery) -> Result<Self, Report<QueueError>> {
        let id = delivery
            .properties
            .message_id()
            .as_ref()
            .ok_or(QueueError::InvalidJob)?;

        Ok(Self {
            id: Uuid::parse_str(id.as_str()).change_context(QueueError::InvalidJob)?,
            payload: serde_json::from_slice(&delivery.data)
                .change_context(QueueError::InvalidJob)?,
        })
    }
}

/// A connection to `RabbitMQ` that publishes and consumes jobs.
///
/// Connecting declares every queue in [`queues`], so any service that connects creates the queues
/// that are missing. Every error is final: a caller that loses the connection exits, and the
/// broker delivers its unacknowledged jobs again.
#[derive(Debug)]
pub struct Broker {
    connection: Connection,
    publisher: Channel,
}

impl Broker {
    /// Connects to the broker at `url` and declares every queue.
    ///
    /// # Errors
    ///
    /// - [`QueueError::Connect`] if the connection or its publish channel cannot be opened
    /// - [`QueueError::Declare`] if the queues cannot be declared
    pub async fn connect(url: &str) -> Result<Self, Report<QueueError>> {
        let (connection, publisher) = async {
            let connection = Connection::connect(url, ConnectionProperties::default()).await?;
            let publisher = connection.create_channel().await?;
            publisher
                .confirm_select(ConfirmSelectOptions::default())
                .await?;
            Ok::<_, lapin::Error>((connection, publisher))
        }
        .await
        .change_context(QueueError::Connect)?;

        queues::declare(&publisher)
            .await
            .change_context(QueueError::Declare)?;

        Ok(Self {
            connection,
            publisher,
        })
    }

    /// Publishes `payload` as a job on its queue and waits until the broker has stored it.
    /// Returns the ID the job is published under.
    ///
    /// # Errors
    ///
    /// - [`QueueError::Publish`] if the payload cannot be serialized or the broker does not store
    ///   it
    pub async fn publish<Q: Queue>(&self, payload: &Q) -> Result<Uuid, Report<QueueError>> {
        let id = Uuid::now_v7();
        let body = serde_json::to_vec(payload).change_context(QueueError::Publish)?;
        let properties = BasicProperties::default()
            .with_message_id(id.to_string().into())
            .with_content_type("application/json".into())
            .with_delivery_mode(2);

        self.send(EXCHANGE, Q::NAME, &body, properties).await?;
        Ok(id)
    }

    /// Runs `handler` on the jobs in queue `Q`, one at a time.
    ///
    /// A job whose handler fails, or that cannot be parsed, moves to the queue's next retry
    /// queue. Once every retry is used, it is published as `failed.<queue>` with the error in
    /// its `x-error` header.
    ///
    /// # Errors
    ///
    /// - [`QueueError::Consume`] if the queue cannot be consumed
    /// - [`QueueError::Publish`] if a failed job cannot be moved on
    pub async fn consume<Q: Queue, F, E>(
        &self,
        handler: impl Fn(Job<Q>) -> F + Sync,
    ) -> Result<(), Report<QueueError>>
    where
        F: Future<Output = Result<(), Report<E>>> + Send,
    {
        let mut deliveries = async {
            let channel = self.connection.create_channel().await?;
            channel
                .basic_qos(PREFETCH, BasicQosOptions::default())
                .await?;
            channel
                .basic_consume(
                    Q::NAME.into(),
                    "".into(),
                    BasicConsumeOptions::default(),
                    FieldTable::default(),
                )
                .await
        }
        .await
        .change_context(QueueError::Consume)?;

        while let Some(delivery) = deliveries.next().await {
            let delivery = delivery.change_context(QueueError::Consume)?;
            let error = match Job::parse(&delivery) {
                Ok(job) => handler(job).await.err().map(|report| report.to_string()),
                Err(report) => Some(report.to_string()),
            };
            if let Some(error) = error {
                self.retry_or_park::<Q>(&delivery, error).await?;
            }
            delivery
                .ack(BasicAckOptions::default())
                .await
                .change_context(QueueError::Consume)?;
        }
        Ok(())
    }

    /// Publishes a failed job to its next retry queue, or as `failed.<queue>` once every retry is
    /// used.
    async fn retry_or_park<Q: Queue>(
        &self,
        delivery: &Delivery,
        error: String,
    ) -> Result<(), Report<QueueError>> {
        let mut headers = delivery.properties.headers().clone().unwrap_or_default();
        let attempt = match headers.inner().get(ATTEMPT_HEADER) {
            Some(AMQPValue::LongLongInt(attempt)) => *attempt,
            _ => 0,
        };

        let delay = usize::try_from(attempt)
            .ok()
            .and_then(|index| Q::RETRY_DELAYS.get(index));
        let (exchange, routing_key) = if let Some(&delay) = delay {
            tracing::warn!(queue = Q::NAME, attempt, error, "retrying job");
            headers.insert(ATTEMPT_HEADER.into(), AMQPValue::LongLongInt(attempt + 1));
            ("", retry_queue::<Q>(delay))
        } else {
            tracing::error!(queue = Q::NAME, attempt, error, "job failed");
            headers.insert(ERROR_HEADER.into(), AMQPValue::LongString(error.into()));
            (EXCHANGE, failed_key::<Q>())
        };

        let properties = delivery.properties.clone().with_headers(headers);
        self.send(exchange, &routing_key, &delivery.data, properties)
            .await
    }

    async fn send(
        &self,
        exchange: &str,
        routing_key: &str,
        body: &[u8],
        properties: BasicProperties,
    ) -> Result<(), Report<QueueError>> {
        let confirmation = async {
            self.publisher
                .basic_publish(
                    exchange.into(),
                    routing_key.into(),
                    BasicPublishOptions::default(),
                    body,
                    properties,
                )
                .await?
                .await
        }
        .await
        .change_context(QueueError::Publish)?;

        if confirmation.is_ack() {
            Ok(())
        } else {
            Err(Report::new(QueueError::Publish))
        }
    }
}
