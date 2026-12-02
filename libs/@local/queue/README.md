# hash-queue

RabbitMQ queues for HASH background jobs. Each queue is a module in [`src/queues`](src/queues) that defines the queue's job type. A `Broker` publishes jobs and runs handlers on them. Failed jobs are retried with increasing delays, then parked.

Any system that publishes or consumes jobs imports the queue's module from this crate.

## Queues

Every job is published to one topic exchange, `hash`, with its queue's name as the routing key. Each work queue comes with two more kinds of queue:

| Queue                       | Holds                                                         |
| --------------------------- | ------------------------------------------------------------- |
| `webhook.delivery`          | Jobs waiting for a consumer                                   |
| `webhook.delivery.retry.5s` | Failed jobs, for 5 seconds each. There is one per retry delay. |
| `webhook.delivery.failed`   | Jobs that failed every attempt                                |

All queues are durable quorum queues, so jobs survive a broker restart.

## How a job moves

```mermaid
flowchart LR
    publisher([publish]) -->|webhook.delivery| hash{{hash exchange}}
    hash -->|webhook.delivery| work[webhook.delivery]
    work --> consumer([consumer])
    consumer -->|handler fails| retry[webhook.delivery.retry.5s]
    retry -->|after 5s| work
    consumer -->|no retries left| failed{{"hash exchange<br/>failed.webhook.delivery"}}
    failed --> parking[webhook.delivery.failed]
```

1. The handler succeeds: the job is acknowledged and removed.
2. The handler fails and a retry is left: the consumer moves the job to the retry queue for the next delay. When the delay expires, the broker moves it back to the work queue.
3. The handler fails on the last attempt: the consumer publishes the job to `hash` as `failed.<queue>`, with the error in its `x-error` header. The parking queue receives it. Other queues can bind `failed.<queue>` as well, for example to send an email.

With `RETRY_DELAYS` of 1s, 5s and 15s, a job that always fails runs like this:

```text
attempt 0 ─ fail ─ wait 1s ─ attempt 1 ─ fail ─ wait 5s ─ attempt 2 ─ fail ─ wait 15s ─ attempt 3 ─ fail ─ parked
```

A job that cannot be parsed goes through the same retries. A job that crashes the consumer process 20 times in a row is parked by the broker.

## Defining a queue

A queue is a module in [`src/queues`](src/queues). The module defines the queue's job type, and the type's `Queue` implementation names the queue and sets its retry delays. One job type is one queue. From [`webhook_delivery.rs`](src/queues/webhook_delivery.rs):

```rust
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WebhookDelivery {
    pub entity_id: String,
}

impl Queue for WebhookDelivery {
    const NAME: &'static str = "webhook.delivery";
    const RETRY_DELAYS: &'static [Duration] = &[
        Duration::from_secs(1),
        Duration::from_secs(5),
        Duration::from_secs(15),
    ];
}
```

To add a queue:

1. Add a module to `src/queues` with the job type and its `Queue` implementation.
2. In [`src/queues/mod.rs`](src/queues/mod.rs), add the `pub mod` line and a `topology::declare::<YourJob>` line to `declare`.

`Broker::connect` declares every queue. Declaring is idempotent, so the first service that connects after a deploy creates the new queues, and the broker keeps running.

- RabbitMQ rejects a queue declared again with different arguments. A retry delay is part of its queue's name, so changing a delay creates a new retry queue.
- A queue removed from the crate stays on the broker until it is deleted by hand.

## Publishing and consuming

```rust
use hash_queue::{Broker, Job, queues::webhook_delivery::WebhookDelivery};

let broker = Broker::connect("amqp://localhost:5672").await?;

broker.publish(&WebhookDelivery { entity_id }).await?;

broker
    .consume(|jobs: Vec<Job<WebhookDelivery>>| deliver(jobs))
    .await?;
```

The job type selects the queue: `publish` sends a `WebhookDelivery` to `webhook.delivery`, and a handler that takes `Vec<Job<WebhookDelivery>>` consumes from it.

- `publish` returns after the broker has stored the job.
- `consume` hands its handler one batch at a time, as the queue's `BATCH` describes. A queue that sets no `BATCH` hands over one job at a time. Run more consumers to process more jobs in parallel.
- Delivery is at least once. `job.id` stays the same across retries, so a handler can use it to skip work it has already done.
- `consume` returns an error when the connection drops. The process should exit and be restarted by its supervisor. The broker delivers unacknowledged jobs again.

## Batches

A queue sets `BATCH` in its `Queue` implementation to have its jobs handled in batches. `consume` then hands its handler a batch once it holds `max_size` jobs, or once `max_wait` has passed since its first job arrived. The consumer's prefetch is `max_size`, so the broker never holds back jobs a batch could take.

```rust
impl Queue for EntityEmbedding {
    const NAME: &'static str = "embedding.entity";
    const RETRY_DELAYS: &'static [Duration] = &[Duration::from_secs(5)];
    const BATCH: BatchPolicy = BatchPolicy {
        max_size: NonZeroU16::new(500).expect("batch size should not be zero"),
        max_wait: Duration::from_secs(5),
    };
}
```

- A batch has one outcome. When the handler fails, every job in the batch moves to its next retry queue, or is parked once its retries are used. Each job keeps its own attempt count, so a retried job joins a later batch.
- A job that cannot be parsed goes through the retries on its own and is left out of the batch.
- Every job is acknowledged on its own once its batch is handled.
- Each worker builds its own batches from the jobs the broker gives it. With several workers and little traffic, batches are smaller and are handed over after `max_wait`.

## Consumer priority

`Broker::with_consumer_priority` sets the priority of the consumers a broker starts. The broker hands a queue's jobs to its highest-priority consumer until that consumer holds `max_size` unacknowledged jobs. Only then do lower-priority consumers receive jobs. Consumers with the same priority, which is 0 unless set, take turns.

Giving each worker a different priority fills one worker's batches before the next worker receives jobs. The priority is an argument of the consumer, not of the queue, so it can change on every deploy.

## Running the example

[`examples/demo.rs`](examples/demo.rs) consumes every queue, or publishes to them when run with `publish`. Start the broker, then run the consumer and the publisher in separate terminals:

```bash
docker compose -f libs/@local/queue/compose.yml up -d --wait
```

```bash
cargo run -p hash-queue --example demo
```

```bash
cargo run -p hash-queue --example demo -- publish
```

The consumer starts a Temporal workflow, so the Temporal server from the main compose stack must be running on port 7233. Publishing sends a webhook job for `entity-1`, which succeeds, one for `fail-entity`, which fails every attempt and ends in `webhook.delivery.failed`, a Temporal trigger job, and 1,100 entity embedding jobs. The embedding jobs are handled in three batches: two of 500 as soon as they fill up, and one of 100 five seconds later.

The management UI is at http://localhost:15672 (user `guest`, password `guest`).
