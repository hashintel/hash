use core::time::Duration;
use std::time::{SystemTime, UNIX_EPOCH};

use error_stack::{Report, ResultExt as _};
use futures_util::StreamExt as _;
use lapin::{
    BasicProperties, Channel, Connection, ConnectionProperties, Consumer,
    message::Delivery,
    options::{
        BasicAckOptions, BasicConsumeOptions, BasicPublishOptions, BasicQosOptions,
        ConfirmSelectOptions,
    },
    types::{AMQPValue, FieldTable},
};
use tokio::time::{Instant, timeout_at};
use uuid::Uuid;

use crate::{
    BatchPolicy, Queue, QueueError, Retry, queues,
    retry::Next,
    topology::{EXCHANGE, failed_key},
};

const ATTEMPT_HEADER: &str = "x-attempt";
const ERROR_HEADER: &str = "x-error";
/// The Unix time in milliseconds before which a quorum queue keeps a job from consumers.
const DELIVERY_TIME_HEADER: &str = "x-opt-delivery-time";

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
    consumer_priority: i32,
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
            consumer_priority: 0,
        })
    }

    /// Sets the priority of the consumers this broker starts. It is 0 unless set.
    ///
    /// The broker hands a queue's jobs to its highest-priority consumer until that consumer is
    /// blocked by its prefetch, which happens once it holds as many unacknowledged jobs as its
    /// queue's `max_size`. Only then do lower-priority consumers receive jobs. Consumers with the
    /// same priority take turns.
    ///
    /// Giving each worker a different priority therefore fills one worker's batches before the
    /// next worker receives any jobs, and the other workers only take the overflow.
    #[must_use]
    pub const fn with_consumer_priority(mut self, priority: i32) -> Self {
        self.consumer_priority = priority;
        self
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

    /// Runs `handler` on batches of jobs from queue `Q`, as [`Queue::BATCH`] describes.
    ///
    /// A batch is handed to `handler` once it holds `max_size` jobs, or once `max_wait` has passed
    /// since its first job arrived. A queue that sets no `BATCH` hands over one job at a time.
    ///
    /// A batch has one outcome. When the handler fails, every job in the batch goes back to the
    /// queue after the delay the [`Retry`] attached to the report asks for, or the queue's next
    /// delay without one. Once it is not retried, it is published as `failed.<queue>` with the
    /// error in its `x-error` header. Each job keeps its own attempt
    /// count. A job that cannot be parsed goes through the retries on its own and is left out of
    /// the batch.
    ///
    /// # Errors
    ///
    /// - [`QueueError::Consume`] if the queue cannot be consumed
    /// - [`QueueError::Publish`] if a failed job cannot be moved on
    pub async fn consume<Q: Queue, F, E>(
        &self,
        handler: impl Fn(Vec<Job<Q>>) -> F + Sync,
    ) -> Result<(), Report<QueueError>>
    where
        F: Future<Output = Result<(), Report<E>>> + Send,
    {
        let BatchPolicy { max_size, max_wait } = Q::BATCH;
        let mut incoming = self.subscribe::<Q>(max_size.get()).await?;

        // A batch starts with the next job, however long that takes, and then takes jobs until
        // it holds `max_size` of them or `max_wait` has passed.
        while let Some(first) = incoming.next().await {
            let deadline = Instant::now() + max_wait;
            let mut batch = vec![first.change_context(QueueError::Consume)?];
            while batch.len() < usize::from(max_size.get()) {
                let Ok(Some(delivery)) = timeout_at(deadline, incoming.next()).await else {
                    break;
                };
                batch.push(delivery.change_context(QueueError::Consume)?);
            }

            let mut parsed = Vec::with_capacity(batch.len());
            for delivery in batch {
                match Job::parse(&delivery) {
                    Ok(job) => parsed.push((delivery, job)),
                    Err(report) => self.settle::<Q, _>(&delivery, Some(&report)).await?,
                }
            }
            if parsed.is_empty() {
                continue;
            }

            // The handler takes the jobs; their deliveries stay here to be settled afterwards.
            let (deliveries, jobs): (Vec<_>, Vec<_>) = parsed.into_iter().unzip();
            let report = handler(jobs).await.err();
            for delivery in &deliveries {
                self.settle::<Q, E>(delivery, report.as_ref()).await?;
            }
        }
        Ok(())
    }

    /// Starts consuming queue `Q` on a new channel, at this broker's consumer priority. The broker
    /// delivers at most `prefetch` jobs that are not yet acknowledged.
    async fn subscribe<Q: Queue>(&self, prefetch: u16) -> Result<Consumer, Report<QueueError>> {
        let channel = self
            .connection
            .create_channel()
            .await
            .change_context(QueueError::Consume)?;
        channel
            .basic_qos(prefetch, BasicQosOptions::default())
            .await
            .change_context(QueueError::Consume)?;
        let mut arguments = FieldTable::default();
        arguments.insert(
            "x-priority".into(),
            AMQPValue::LongInt(self.consumer_priority),
        );
        channel
            .basic_consume(
                Q::NAME.into(),
                "".into(),
                BasicConsumeOptions::default(),
                arguments,
            )
            .await
            .change_context(QueueError::Consume)
    }

    /// Acknowledges a delivery, after moving it on with [`Self::retry_or_park`] if it failed.
    async fn settle<Q: Queue, E>(
        &self,
        delivery: &Delivery,
        failure: Option<&Report<E>>,
    ) -> Result<(), Report<QueueError>> {
        if let Some(report) = failure {
            self.retry_or_park::<Q, E>(delivery, report).await?;
        }
        delivery
            .ack(BasicAckOptions::default())
            .await
            .change_context(QueueError::Consume)?;
        Ok(())
    }

    /// Publishes a failed job back to its queue, held until the delay of the [`Retry`] attached to
    /// `report` has passed, or as `failed.<queue>` once it is not retried.
    async fn retry_or_park<Q: Queue, E>(
        &self,
        delivery: &Delivery,
        report: &Report<E>,
    ) -> Result<(), Report<QueueError>> {
        let retry = report
            .downcast_ref::<Retry>()
            .copied()
            .unwrap_or(Retry::Backoff);
        let error = report.to_string();
        let mut headers = delivery.properties.headers().clone().unwrap_or_default();
        // A header that is not a valid attempt count parks the job.
        let attempt = match headers.inner().get(ATTEMPT_HEADER) {
            Some(AMQPValue::LongLongInt(attempt)) => u32::try_from(*attempt).unwrap_or(u32::MAX),
            _ => 0,
        };

        let (exchange, routing_key) = match retry.next::<Q>(attempt) {
            Next::Retry {
                attempt: next,
                delay,
            } => {
                tracing::warn!(queue = Q::NAME, attempt, ?delay, error, "retrying job");
                headers
                    .insert(ATTEMPT_HEADER.into(), AMQPValue::LongLongInt(next.into()))
                    .insert(
                        DELIVERY_TIME_HEADER.into(),
                        AMQPValue::LongLongInt(delivery_time(delay)),
                    );
                ("", Q::NAME.to_owned())
            }
            Next::Park => {
                tracing::error!(queue = Q::NAME, attempt, error, "job failed");
                headers.insert(ERROR_HEADER.into(), AMQPValue::LongString(error.into()));
                (EXCHANGE, failed_key::<Q>())
            }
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

/// The Unix time in milliseconds once `delay` has passed from now.
fn delivery_time(delay: Duration) -> i64 {
    let millis = (SystemTime::now() + delay)
        .duration_since(UNIX_EPOCH)
        .expect("the system clock should be after the Unix epoch")
        .as_millis();
    i64::try_from(millis).expect("the delivery time should fit into an i64 of milliseconds")
}
