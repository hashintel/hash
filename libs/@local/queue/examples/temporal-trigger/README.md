# Temporal trigger example

The producer publishes one `TemporalTrigger` job to `temporal.trigger`. The consumer starts a placeholder workflow for it, using the job's ID as the workflow ID. No worker runs the workflow, so Temporal times it out after a minute.

Start the broker from the repository root. The Temporal server from the main compose stack must be running on port 7233.

```bash
docker compose -f libs/@local/queue/compose.yml up -d --wait
```

Start the consumer, then publish from a second terminal:

```bash
cargo run -p hash-queue --example temporal-trigger-consumer
```

```bash
cargo run -p hash-queue --example temporal-trigger-producer
```

The workflow shows up in the Temporal UI at http://localhost:3100.
