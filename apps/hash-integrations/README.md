# HASH Integrations

## Overview

HASH Integrations loads data from external sources into the HASH graph.

## Usage

```shell
cargo run --package hash-integrations -- --help
```

### Run a drop-in project with Docker Compose

[compose.yaml](compose.yaml) provides two one-shot jobs. It uses the existing development MinIO and a host Graph, not a second copy of either. Start MinIO via [the development stack](../../infra/compose/README.md), create the `hash-integrations` bucket and grant a development account access. The producer must supply a **complete** bronze snapshot in a separate workspace per instance. Attach `ducklake:/absolute/workspace/graph.ducklake` with a unique `DATA_PATH 's3://hash-integrations/<prefix>/'` and call `lake.set_option('data_inlining_row_limit', 0)` on the attached `lake` before loading data. The runner checks these settings. Bronze, silver and gold data files live in MinIO; keep the local catalog, `published.json` and dbt artifacts together on the workspace volume.

Create a private env file **outside the checkout** for each project:

```dotenv
HASH_DBT_PROJECT=/absolute/path/to/trusted-dbt-project
HASH_DBT_WORKSPACE=/absolute/path/to/workspace
HASH_INSTANCE=example-connection
DBT_ENV_SECRET_S3_KEY=...
DBT_ENV_SECRET_S3_SECRET=...
# Only needed for delivery:
HASH_GRAPH_HTTP_PORT=4000
HASH_WEB_ID=...
HASH_ACTOR_ID=...
HASH_SERVICE_SECRET=...
```

Use the [project contract](../../libs/@local/integrations/dbt/README.md#project-contract). The project is mounted read-only and the runner supplies the shared package and profile. Match `HASH_INSTANCE` to `hash_instance` (default: dbt project name). From the repository root, in Bash:

```sh
jobs=(docker compose -p example-connection --env-file /absolute/path/to/connection.env -f apps/hash-integrations/compose.yaml)
"${jobs[@]}" run --rm --build transform
# Only after successful publication, against a disposable Graph:
"${jobs[@]}" run --rm --build --no-deps sink
"${jobs[@]}" run --rm --no-deps sink --instance example-connection --verify-only
```

Alternatively `"${jobs[@]}" --profile deliver up --build sink` runs the sink only after a successful transform. Without the profile, `up` only transforms. `--no-deps` deliberately reuses the last publication, even after a later build failed. Do not overlap jobs for one workspace. The sink mounts the workspace read-only, not the project. Only the sink receives Graph credentials. Use trusted projects: SQL, Jinja and hooks execute with the transform container's access to storage.

The jobs reach MinIO at `host.docker.internal:9000` (override `HASH_MINIO_ENDPOINT` with `host:port`, no scheme). The sink forwards its private loopback port to the host Graph without publishing any ports. On native Linux the host services must be reachable from the Docker bridge; a loopback-only host listener may not be reachable. Use only a private development network, not public listeners.

For a [shared PostgreSQL catalog](../../libs/@local/integrations/dbt/README.md#shared-postgresql-catalog), set `HASH_DBT_TARGET=shared` and the documented PostgreSQL and S3 variables in the Compose environment file. Use `host.docker.internal` instead of `127.0.0.1` for host services. Both jobs use the same PostgreSQL catalog and bucket; the workspace still carries the publication. For direct CLI delivery, replace the file argument below with `--catalog postgres:` and keep the same storage environment. Do not put credentials in the catalog argument.

The transform uses the [bundled JSON ontology](../../libs/@local/integrations/dbt/README.md#use-a-json-ontology) by default. To use a different snapshot, put it in the mounted project and set `HASH_DBT_ONTOLOGY=/project/ontology.json` in the Compose env file. The sink still checks the destination Graph.

### Deliver a published gold snapshot to a local Graph

Build the binary with `cargo build --locked -p hash-integrations`. From the HASH root, transform first, then supply credentials for a **disposable local Graph** only to delivery:

```sh
workspace=$PWD/var/integrations/my-connection
./libs/@local/integrations/dbt/run.sh /path/to/dbt-project "$workspace"
# Set HASH_WEB_ID, HASH_ACTOR_ID (the web's machine actor), HASH_SERVICE_SECRET
# and HASH_GRAPH_HTTP_PORT in the delivery shell only.
./target/debug/hash-integrations deliver \
  --catalog "$workspace/graph.ducklake" --publication "$workspace/published.json" \
  --instance your-integration-instance
```

For [MinIO-backed data](../../libs/@local/integrations/dbt/README.md#local-minio), keep `DBT_ENV_SECRET_S3_KEY` and `DBT_ENV_SECRET_S3_SECRET` set for both commands. The local file holds DuckLake metadata; DuckDB reads data from the `hash-integrations` bucket.

The sender uses one read-only connection through the `duckdb` Rust crate to read `gold.entities` and `gold.links` at the published DuckLake version. It does not need the DuckDB CLI or dbt's ADBC library. The embedded engine needs its own matching DuckLake extension (and `httpfs` for MinIO). Allow the first download or preinstall the extensions as the user running delivery. It checks table UUIDs, counts, identity uniqueness and link endpoints. It does not interpret dbt mappings. [dbt generates the UUIDs and directed link data](../../libs/@local/integrations/dbt/graph/packages/hash_projection/README.md#graph-identities). The sender deserializes `link_data`, binds its unassigned endpoint web IDs to the destination and rejects pre-bound, draft or absent endpoints. Keep the instance name stable: it participates in the UUIDv5 identity and edition provenance.

The HTTP client only connects to `127.0.0.1`. Before writing, it checks that Graph exposes the exact entity, property and data type URLs in `published.json`, including any dynamic data types used by the records. Regenerate older publications with `transform` to populate `entity_uuid` and `link_data` before switching senders. The sender rejects an instance mismatch before opening the catalog. Keep historical snapshots until delivery finishes: the sender resolves table UUIDs at the published version even if a failed rebuild replaced the tables. Missing or inaccessible versions stop delivery. The sender never installs or updates types. Run [HASH API system migrations](../hash-api/src/graph/ensure-system-graph-is-initialized/migrate-ontology-types/migrations) before delivery. Graph validates the records against its schemas.

This is full-snapshot reconciliation, not a change feed. The CLI loads the snapshot and queries the web in memory. It creates or patches entities before links, then reads back and compares the stored objects. Rerunning after a partial request failure reconciles the actual destination; there is no separate cursor. Use one writer and a complete, current publication. There is no cross-request transaction or protection against choosing an older publication.

- `--verify-only` fails on a difference without writing.
- An omitted scalar property is removed from an owned record. Nested properties are unsupported.
- Missing records stop delivery unless `--archive-missing` is explicit. Only read-only editions with matching machine actor and instance provenance are eligible, links first. Do not opt in for a partial snapshot.

See [running an external dbt project](../../libs/@local/integrations/dbt/README.md) for the required package interface. Match `--instance` to the project's `hash_instance` variable (defaults to the project name).

### Native reader check without Graph

With the [dbt prerequisites](../../libs/@local/integrations/dbt/README.md#run-an-external-graph-project) installed, run from the repository root in Bash without storage credentials:

```sh
export HASH_DBT_TEST_WORKSPACE=$(mktemp -d)
dbt_root=$PWD/libs/@local/integrations/dbt
catalog="ducklake:$HASH_DBT_TEST_WORKSPACE/graph.ducklake"
duckdb -no-agent -no-init -bail "$catalog" < "$dbt_root/examples/directory/fixtures/bronze.sql"
"$dbt_root/run.sh" "$dbt_root/examples/directory" "$HASH_DBT_TEST_WORKSPACE"
# Replace the current links without publishing. The reader must still return the old rows.
duckdb -no-agent -no-init -bail "$catalog" -c 'CREATE OR REPLACE TABLE gold.links AS SELECT 1 AS invalid'
cargo test --locked -p hash-integrations read_directory_snapshot -- --ignored
```

The test opens and closes the catalog twice. It compares dbt's entity and link IDs with the original Rust UUIDv5 algorithm and checks a scalar property and both directed endpoints in a non-nil web. Remove the temporary workspace afterwards.

### Live delivery check on a clean database

This opt-in check **writes to Graph**. It is not part of dbt CI. Use an isolated development stack with a fresh PostgreSQL volume, never an existing user database. It uses local DuckLake storage, not MinIO.

1. From the repository root, start `yarn dev` with the standard development configuration. Wait for Graph migrations and API system ontology initialization to finish. Sign up locally and create a fresh web. The directory fixture uses the migrated Person, Institution and Affiliated With types; it installs nothing.
2. In the Graph database, run `SELECT substring(identifier FROM 8) AS web_id, id AS actor_id FROM machine_actor WHERE identifier LIKE 'system-%';`. Choose the row for that web. Export `HASH_WEB_ID`, `HASH_ACTOR_ID`, `HASH_GRAPH_HTTP_PORT` (normally `4000`) and the local Graph's `HASH_SERVICE_SECRET`. Do not commit credentials.
3. Install the [dbt and DuckDB prerequisites](../../libs/@local/integrations/dbt/README.md#run-an-external-graph-project), including the matching shared library. Run:

```sh
cargo build --locked -p hash-integrations
bash apps/hash-integrations/check-delivery.sh
```

The [check](check-delivery.sh) first rejects a wrong instance, then creates three entities and two links and verifies three properties. It forces a failed replacement of `gold.links` and runs `--verify-only` against the previous publication. The command must report zero creates, patches and archives at the same snapshot. The script removes its temporary warehouse, not the Graph records. Use a fresh web for each run.

Telemetry is configured with the same flags and environment variables as [`hash-graph`](../hash-graph), which share its `HASH_GRAPH_` prefix.
