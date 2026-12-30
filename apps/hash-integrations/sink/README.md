# Continuous Gold delivery

## Deliver dbt snapshots

Run the [dbt project](../../../libs/@local/integrations/dbt/README.md) once to publish a complete snapshot. Use a dedicated writable DuckLake catalog per instance, a Graph with the required ontology versions, and the same machine actor and web on every restart. Set `HASH_SERVICE_SECRET`, `HASH_ACTOR_ID`, `HASH_WEB_ID` and optionally `HASH_GRAPH_HTTP_PORT` for the sender. From the repository root, in Bash, run

```bash
cargo build --locked -p hash-integrations
sender=(target/debug/hash-integrations sink --dbt-snapshots
        --catalog "$workspace/graph.ducklake" --instance "$HASH_INSTANCE")
"${sender[@]}" --drain
"${sender[@]}" --watch
```

Use `--catalog postgres:` with the [shared storage settings](../README.md) for a continuous sender alongside dbt. Set `PGSSLMODE=verify-full` with `PGSSLROOTCERT` or explicitly use `disable` for a local development database. A file catalog allows one process at a time. The watcher detaches while idle, but use sequential builds and drains for local dbt runs. The [development profile](../README.md#run-continuous-workers-in-the-development-stack) runs the watcher with a PostgreSQL catalog and MinIO.

The sender reads each `hash_projection.publications.version` in ascending order. It [checks table UUIDs and counts and compares the complete projection](../src/subcommand/sink/sql/dbt/import.sql) with the latest requested state. Each publication costs a full Gold read and a comparison with delivery state. Unchanged rows skip Graph. A source `decision_at` travels to Graph on creates and material changes. Graph assigns transaction time.

| DuckLake table        | What survives a restart                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `delivery.checkpoint` | Destination, writer token and last imported version in `generation`. The checkpoint commits together with new work. |
| `delivery.entities`   | Latest confirmed Graph edition and watermark per entity, plus all outstanding versions and their payloads.          |
| `delivery.links`      | Same state for links, including both endpoint UUIDs.                                                                |

Each batch claims `pending` or due `retry` rows as `sending` before HTTP. A restart checks interrupted claims against Graph. Success replaces the previous `delivered` row and clears the payload. An exhausted or permanent failure stays `failed` and blocks newer versions of that identity. Repair the underlying problem and run `"${sender[@]}" --requeue "$OPERATION_ID"` with the watcher stopped. This resets one failed row and exits.

The sender finishes ready work before importing another version. A link remains pending until both endpoints have confirmed active editions. Confirmations survive across publications. Blocked links, sleeping retries and failed records can carry forward. `--drain` stops at the initial publication frontier and exits unsuccessfully if work remains.

Missing rows stop import by default. Only enable `--archive-missing` for complete projections. The sender archives links before their endpoints. Absence carries no source decision timestamp, so Graph assigns the archive time. The sender tracks identities it has imported and does not search the web for other missing records.

Both [status tables](../src/subcommand/sink/sql/dbt/state.sql) partition Parquet by `status`. A status change moves the current row into the destination partition. The sender checks for fragmentation at startup and after 32 nonempty imports or completed delivery batches combined. For each table it rewrites files with at least 50% deleted rows when delete files exist. With at least 32 files smaller than 16 MiB it also merges adjacent small files within partitions. Each maintenance call processes at most 64 input files. Compaction runs between batches.

Keep unimported Gold versions available. Once imported, outstanding work has its own payload and can survive expiration of that Gold version. The sender never expires snapshots or deletes historical files. Clearing a delivered payload only affects the current table version.

Inspect the backlog and active files in a DuckDB session with the catalog attached as `lake`.

```sql
SELECT status, count(*) FROM lake.delivery.links GROUP BY status;
SELECT generation, operation_id, left_uuid, right_uuid, attempts, reason
FROM lake.delivery.links WHERE status IN ('pending', 'retry', 'failed', 'sending');
SELECT data_file, data_file_size_bytes, delete_file
FROM ducklake_list_files('lake', 'links', schema => 'delivery');
```

## Run the live test

Use Docker, the repository Rust toolchain, Python 3.14 and DuckDB CLI 2.0.1. Set `MIGRATED_DEV_GRAPH` to the database name of an idle development template in `hash-postgres-1`. The container must expose PostgreSQL on loopback and supply `POSTGRES_PASSWORD`. Set `SINK_TEST_POSTGRES` to use another container.

Use a development database with Graph and HASH API system migrations, Person, Institution, Affiliated With and the `example-org` web with its machine actor. Use `--web` to select another web. Keep Python assertions enabled. From the repository root, run

```bash
cargo build --locked -p hash-integrations -p hash-graph
python3.14 apps/hash-integrations/sink/tests/live.py --template "$MIGRATED_DEV_GRAPH"
```

The [test](tests/live.py) clones the template for each backend, starts a loopback Graph with a random service secret and writes [mock Gold snapshots](tests/projection.sql). It checks delayed links, decision times, crash recovery, retries, archives and publication integrity. The shared run creates a separate catalog database and an ephemeral MinIO container. It removes the clones, catalog and test container on exit. Use `--storage file` or `--storage shared` to isolate a backend.

With [dbt and its DuckDB driver](../../../libs/@local/integrations/dbt/README.md#run-a-project) installed, add `--dbt-directory` to run the real directory project. This tests an initial publication, a Bronze edit and an unchanged rerun against Graph. The [Compose test](../README.md#run-continuous-workers-in-the-development-stack) also checks worker restarts and edits to a mounted project.
