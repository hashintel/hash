# Entity embedding example

The producer publishes `EntityEmbedding` jobs for random entities to `embedding.entity`. The consumer handles that queue and no other. A batch holds up to 500 jobs, or the jobs that arrived within 5 seconds of its first one. Handling a batch takes 2 seconds, which stands in for starting its embedding workflows.

Start the broker, which is part of the development services, from the repository root:

```bash
yarn compose up rabbitmq --wait
```

The consumer takes its consumer priority as its first argument, 0 if none is given. The producer takes the number of jobs, 1,100 if none is given.

Each publish waits until the broker has stored the job. The producer logs the total, average and slowest time those publishes took, for example on a local single-node broker:

```text
published entity embedding jobs count=1100 total=638.453837ms average=580.412µs slowest=3.773042ms
```

## One worker

Start a consumer, then publish from a second terminal:

```bash
cargo run -p hash-queue --example entity-embedding-consumer
```

```bash
cargo run -p hash-queue --example entity-embedding-producer
```

```text
16:05:27.830  handling batch priority=0 size=500
16:05:29.877  handling batch priority=0 size=500
16:05:36.921  handling batch priority=0 size=100
```

The first two batches fill up at once and are handed over right away, 2 seconds apart because the consumer holds no more than 500 unacknowledged jobs. The last 100 jobs arrive after the second batch is acknowledged and wait the full 5 seconds.

## Two workers with different priorities

Start two consumers in separate terminals, then publish:

```bash
cargo run -p hash-queue --example entity-embedding-consumer -- 10
```

```bash
cargo run -p hash-queue --example entity-embedding-consumer -- 0
```

```bash
cargo run -p hash-queue --example entity-embedding-producer
```

```text
16:05:43.852  handling batch priority=10 size=500
16:05:44.172  handling batch priority=0 size=500
16:05:50.890  handling batch priority=10 size=100
```

The worker with priority 10 receives jobs until it holds 500. While it handles them, the worker with priority 0 takes the next 500. The last 100 go to the priority 10 worker again once it has acknowledged its first batch.

## Two workers with the same priority

Start both consumers without a priority, then publish:

```bash
cargo run -p hash-queue --example entity-embedding-consumer
```

```bash
cargo run -p hash-queue --example entity-embedding-consumer
```

```bash
cargo run -p hash-queue --example entity-embedding-producer
```

```text
16:06:00.268  handling batch priority=0 size=500
16:06:00.268  handling batch priority=0 size=500
16:06:07.316  handling batch priority=0 size=33
16:06:07.316  handling batch priority=0 size=67
```

The broker hands out jobs to both workers in turn, so both batches fill up at the same time. The last 100 jobs are split between the workers, and each waits 5 seconds before handing over its smaller batch.
