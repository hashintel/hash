# Webhook delivery example

The producer publishes two `WebhookDelivery` jobs to `webhook.delivery`. The consumer delivers the one for `entity-1`. The one for `fail-entity` fails every attempt: it is retried after 1, 5 and 15 seconds and then parked in `webhook.delivery.failed`.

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
