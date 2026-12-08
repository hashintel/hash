# hash-queue

RabbitMQ queues for HASH background jobs. Each queue is a module in [`src/queues`](src/queues) that defines the queue's job type. A `Broker` publishes jobs and runs handlers on them. Failed jobs are retried after a delay, then parked.

Any system that publishes or consumes jobs imports the queue's module from this crate.

## Queues

Every job is published to one topic exchange, `hash`, with its queue's name as the routing key. Each work queue comes with a parking queue:

| Queue                     | Holds                                                                |
| ------------------------- | -------------------------------------------------------------------- |
| `webhook.delivery`        | Jobs waiting for a consumer, and failed jobs waiting for their retry |
| `webhook.delivery.failed` | Jobs that failed every attempt                                       |

All queues are durable quorum queues, so jobs survive a broker restart. Retries need RabbitMQ 4.4 or later, which holds a job in its queue until the time in its `x-opt-delivery-time` header. An older broker ignores the header and hands a retried job out at once.

## How a job moves

```mermaid
flowchart LR
    publisher([publish]) -->|webhook.delivery| hash{{hash exchange}}
    hash -->|webhook.delivery| work[webhook.delivery]
    work --> consumer([consumer])
    consumer -->|handler fails| work
    consumer -->|no retries left| failed{{"hash exchange<br/>failed.webhook.delivery"}}
    failed --> parking[webhook.delivery.failed]
```

1. The handler succeeds: the job is acknowledged and removed.
2. The handler fails and a retry is left: the consumer publishes the job back to its work queue, with the time its delay ends in `x-opt-delivery-time`. The broker keeps it from consumers until then.
3. The handler fails on the last attempt, or asks for no retry: the consumer publishes the job to `hash` as `failed.<queue>`, with the error in its `x-error` header. The parking queue receives it. Other queues can bind `failed.<queue>` as well, for example to send an email.

With `retry_delays` returning 1s, 5s and 15s, a job that always fails runs like this:

```text
attempt 0 ─ fail ─ wait 1s ─ attempt 1 ─ fail ─ wait 5s ─ attempt 2 ─ fail ─ wait 15s ─ attempt 3 ─ fail ─ parked
```

A message that cannot be parsed as a job is parked at once, because trying it again cannot help. A job that crashes the consumer process 20 times in a row is parked by the broker.

A publish only succeeds once a queue has stored the job. If no queue is bound to receive it, for example a parking queue whose binding was deleted, the publish fails, and `consume` returns that error without acknowledging the job. The broker keeps the job and delivers it again once a consumer reconnects, which declares the binding again.

### Choosing the delay

A handler fails a batch with a `Report`. To choose when the batch's jobs are tried again, it attaches a `Retry` to the report:

| `Retry`                  | Next attempt                                                    |
| ------------------------ | --------------------------------------------------------------- |
| `Backoff`, or no `Retry` | After the queue's next delay in `retry_delays`                  |
| `After(delay)`           | After `delay`, at most a day, e.g. from a `429`'s `retry-after` |
| `Never`                  | None: the jobs are parked at once                               |

```rust
async fn deliver(jobs: Vec<Job<WebhookDelivery>>) -> Result<(), Report<DeliveryError>> {
    // ...
    match outcome {
        Outcome::Delivered { .. } => Ok(()),
        Outcome::Throttled { retry_after: Some(delay), .. } => {
            Err(Report::new(DeliveryError::Throttled).attach_opaque(Retry::After(delay)))
        }
        Outcome::Gone => Err(Report::new(DeliveryError::Gone).attach_opaque(Retry::Never)),
        _ => Err(Report::new(DeliveryError::Failed)),
    }
}
```

If a report holds several `Retry` attachments, the one attached last applies.

Every retry counts towards the queue's limit, which is the number of delays its `retry_delays` returns, whatever delay the handler chose. With 1s, 5s and 15s, a job whose endpoint answers `429` with `retry-after: 30` every time runs like this:

```text
attempt 0 ─ 429 ─ wait 30s ─ attempt 1 ─ 429 ─ wait 30s ─ attempt 2 ─ 429 ─ wait 30s ─ attempt 3 ─ 429 ─ parked
```

## Defining a queue

A queue is a module in [`src/queues`](src/queues). The module defines the queue's job type, and the type's `Queue` implementation names the queue and sets its retry delays. One job type is one queue. From [`webhook_delivery.rs`](src/queues/webhook_delivery.rs):

```rust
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
```

To add a queue:

1. Add a module to `src/queues` with the job type and its `Queue` implementation.
2. In [`src/queues/mod.rs`](src/queues/mod.rs), add the `pub mod` line and a `topology::declare::<YourJob>` line to `declare`.

`Broker::connect` declares every queue. Declaring is idempotent, so the first service that connects after a deploy creates the new queues, and the broker keeps running.

- RabbitMQ rejects a queue declared again with different arguments.
- A queue removed from the crate stays on the broker until it is deleted by hand. This includes the `<queue>.retry.<delay>s` queues of earlier versions of this crate.
- Changing `retry_delays` changes no queue. Jobs already waiting keep the delay they were published with.

## Publishing and consuming

```rust
use hash_queue::{Broker, Job, queues::webhook_delivery::WebhookDelivery};

let broker = Broker::connect("amqp://localhost:5672").await?;

broker.publish(job_id, &WebhookDelivery { entity_id }).await?;

broker
    .consume(|jobs: Vec<Job<WebhookDelivery>>| deliver(jobs))
    .await?;
```

The job type selects the queue: `publish` sends a `WebhookDelivery` to `webhook.delivery`, and a handler that takes `Vec<Job<WebhookDelivery>>` consumes from it.

- `publish` returns after a queue has stored the job.
- `consume` hands its handler one batch at a time, as the queue's `batch` describes. A queue that does not implement `batch` hands over one job at a time. Run more consumers to process more jobs in parallel.
- `consume_single` hands its handler one `Job` at a time. It returns an error for a queue that implements `batch`.
- Delivery is at least once. `job.id` is the ID the job was published with and stays the same across retries, so a handler can use it to skip work it has already done. A producer that may publish the same job twice derives the ID from what makes the job unique, so both copies share it.
- `consume` returns an error when the connection drops. The process should exit and be restarted by its supervisor. The broker delivers unacknowledged jobs again.

## Batches

A queue implements `batch` in its `Queue` implementation to have its jobs handled in batches. `consume` then hands its handler a batch once it holds `max_size` jobs, or once `max_wait` has passed since its first job arrived. The consumer's prefetch is `max_size`, so the broker never holds back jobs a batch could take.

```rust
impl Queue for EntityEmbedding {
    fn name() -> &'static str {
        "embedding.entity"
    }

    fn retry_delays() -> Vec<Duration> {
        vec![Duration::from_secs(5)]
    }

    fn batch() -> BatchPolicy {
        BatchPolicy {
            max_size: NonZeroU16::new(500).expect("batch size should not be zero"),
            max_wait: Duration::from_secs(5),
        }
    }
}
```

- A batch has one outcome. When the handler fails, every job in the batch is retried after the same delay, or parked once its retries are used. Each job keeps its own attempt count, so a retried job joins a later batch.
- A message that cannot be parsed as a job is left out of the batch and parked at once.
- Every job is acknowledged on its own once its batch is handled.
- Each worker builds its own batches from the jobs the broker gives it. With several workers and little traffic, batches are smaller and are handed over after `max_wait`.

## Consumer priority

`Broker::with_consumer_priority` sets the priority of the consumers a broker starts. The broker hands a queue's jobs to its highest-priority consumer until that consumer holds `max_size` unacknowledged jobs. Only then do lower-priority consumers receive jobs. Consumers with the same priority, which is 0 unless set, take turns.

Giving each worker a different priority fills one worker's batches before the next worker receives jobs. The priority is an argument of the consumer, not of the queue, so it can change on every deploy.

## Example

[`examples/entity-embedding`](examples/entity-embedding) has a producer and a consumer for `embedding.entity`, and a README on how to run them. It shows jobs handled in batches, by one worker or by several, with and without consumer priorities.

The management UI is at http://localhost:15672 (user `guest`, password `guest`).
