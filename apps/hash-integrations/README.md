# HASH Integrations

## Overview

HASH Integrations loads data from external sources into the HASH graph.

## Usage

```shell
cargo run --package hash-integrations -- --help
```

### Deliver published dbt snapshots continuously

After the first successful dbt publication, run [`hash-integrations sink --dbt-snapshots`](sink/README.md#deliver-dbt-snapshots) against the writable DuckLake catalog. The sender reads published versions in order, persists entity and link delivery status, and retries interrupted work. Use one writer per destination namespace.

### Run continuous workers in the development stack

Start the development Graph first. The optional [integrations profile](../../infra/compose/compose.yml) uses the existing PostgreSQL and MinIO services. The one-time `integrations-lake` job connects to the same `postgres` service as Graph. It creates a separate database and login named `integrations_ducklake` and initializes DuckLake at `s3://hash-integrations/integrations_ducklake/` with data inlining disabled. `HASH_DUCKLAKE_DATABASE` changes the database name and matching object prefix. Use one catalog per integration instance.

Set `HASH_DBT_PROJECT` to an absolute path to a trusted [dbt project](../../libs/@local/integrations/dbt/graph/packages/hash_projection/README.md#project-layout) with the shared models and a project-local `ontology.json`. Set `HASH_INSTANCE` to the project's `hash_instance` or its project name when omitted. Set `HASH_WEB_ID` and `HASH_ACTOR_ID` to the destination web and its machine actor. **The sink writes to the development Graph.** It uses the stack's `HASH_GRAPH_HTTP_PORT` and `HASH_GRAPH_SERVICE_SECRET`. Only the sink receives Graph credentials. The [directory project](../../libs/@local/integrations/dbt/examples/directory) includes an example ontology.

```sh
yarn compose --profile integrations build integrations-lake integrations-dbt integrations-sink
yarn compose --profile integrations up -d --no-recreate integrations-dbt
# Load a complete Bronze snapshot into the initialized lake before starting delivery.
yarn compose --profile integrations up -d --no-recreate integrations-sink
yarn compose --profile integrations logs -f --tail 20 integrations-dbt integrations-sink
```

For TLS inspection, set `HASH_BUILD_CA_FILE` to your trusted PEM file and add `-f apps/hash-integrations/compose.build-ca.yaml` before `build`. The builder alone uses this certificate.

The [dbt worker](watch_dbt.py) polls the configured schema (`HASH_DBT_BRONZE_SCHEMA`, default `bronze`) and read-only project and package mounts every five seconds (`DBT_POLL_SECONDS`). A change triggers one `dbt run`. The worker saves its input fingerprint in the progress volume after publication succeeds. Failures retry without advancing it. The sink starts after the first publication and runs `sink --dbt-snapshots --watch` independently. Delivery commits do not trigger transformations.

Supply complete Bronze inputs externally. Polling can combine changes between ticks and does not pin reads across models. Coordinate multi-table updates with the producer if the project needs a consistent source version. Run `yarn compose --profile integrations stop integrations-dbt integrations-sink` to pause the workers.

The [Compose regression test](sink/tests/test_dbt_compose.py) loads the directory fixture, checks an edit in Graph, restarts both workers and edits a mounted model. Build the images above and follow the [live test prerequisites](sink/README.md#run-the-live-test) with an idle template containing the `example-org` web. From the repository root, run `python3.14 -m pytest apps/hash-integrations/sink/tests/test_dbt_compose.py` with `MIGRATED_DEV_GRAPH` exported. The test uses an isolated Compose project and a disposable Graph clone.

### Run a standalone dbt project

The `project` image runs `dbt run` with the [shared package](../../libs/@local/integrations/dbt/graph/packages/hash_projection/README.md#project-layout) preinstalled. Mount a trusted dbt project and an existing DuckLake workspace containing a complete Bronze snapshot. Keep the catalog and its data files accessible at the paths recorded in DuckLake.

```sh
docker build --target project -f apps/hash-integrations/Dockerfile -t hash-dbt .
docker run --rm -v "$HASH_DBT_PROJECT:/project:ro" -v "$HASH_DBT_WORKSPACE:/lake" \
  -e HASH_DBT_CATALOG=/lake/graph.ducklake hash-dbt
```
