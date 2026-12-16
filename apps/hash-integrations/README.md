# HASH Integrations

## Overview

HASH Integrations loads data from external sources into the HASH graph.

## Usage

```shell
cargo run --package hash-integrations -- --help
```

### Deliver a published gold snapshot to a local Graph

Build the binary with `cargo build --locked -p hash-integrations`. Export `HASH_WEB_ID`, `HASH_ACTOR_ID` (the web's machine actor), `HASH_SERVICE_SECRET` and `HASH_GRAPH_HTTP_PORT` for a **disposable local Graph**. From the HASH root:

```sh
cd libs/@local/integrations/dbt/sap-demo
../../../../../target/debug/hash-integrations deliver \
  --catalog work/sap.ducklake --publication work/published.json --instance sap-mock
```

The sender reads `gold.ontology`, `gold.entities` and `gold.links` at the published DuckLake version via the DuckDB 2.0.1 CLI. It checks table UUIDs, counts, identity uniqueness and link endpoints. It does not interpret dbt mappings or use preview records. Keep the instance name stable: it participates in the UUIDv5 identity and edition provenance.

The HTTP client only connects to `127.0.0.1`. It compares versioned schemas before writes and supplies missing external definitions via Graph's `/load` routes in dependency order. Missing locally owned types must be installed by their owning web. Cyclic dependencies between missing definitions are unsupported.

This is full-snapshot reconciliation, not a change feed. The CLI loads the snapshot and queries the web in memory. It creates or patches entities before links, then reads back and compares the stored objects. Rerunning after a partial request failure reconciles the actual destination; there is no separate cursor. Use one writer and a complete, current publication. There is no cross-request transaction or protection against choosing an older publication.

- `--verify-only` fails on a difference without writing.
- An omitted scalar property is removed from an owned record. Nested properties are unsupported.
- Missing records stop delivery unless `--archive-missing` is explicit. Only read-only editions with matching machine actor and instance provenance are eligible, links first. Do not opt in for a partial snapshot.

See the [SAP live database test](../../libs/@local/integrations/dbt/sap-demo/README.md#live-graph-test).

Telemetry is configured with the same flags and environment variables as [`hash-graph`](../hash-graph), which share its `HASH_GRAPH_` prefix.
