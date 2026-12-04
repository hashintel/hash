# Webhook delivery example

The producer publishes four `WebhookDelivery` jobs to `webhook.delivery`. The consumer delivers the one for `entity-1`. The other three fail every attempt and end in `webhook.delivery.failed`:

- `fail-entity` is retried after the queue's delays of 1, 5 and 15 seconds, then parked.
- `throttled-entity` stands for an endpoint that answers `429` with `retry-after: 2`. It is retried after 2 seconds each time, and parked after the same number of attempts.
- `gone-entity` stands for an endpoint that answers `410`. It is parked after its first attempt.

Start the broker from the repository root:

```bash
docker compose -f libs/@local/queue/compose.yml up -d --wait
```

Start the consumer, then publish from a second terminal:

```bash
cargo run -p hash-queue --example webhook-delivery-consumer
```

```bash
cargo run -p hash-queue --example webhook-delivery-producer
```

The management UI at http://localhost:15672 (user `guest`, password `guest`) shows the parked job in `webhook.delivery.failed`, with the error in its `x-error` header.
