# HASH Integrations

- [Run external dbt projects](dbt/README.md) — build and validate Graph tables and read mappings directly from dbt’s `manifest.json`.
- [External dbt checks proof of concept](dbt/README.md#external-dbt-checks-proof-of-concept) — check the earlier metadata-only convention without a warehouse.

See [`apps/hash-integrations`](../../../apps/hash-integrations) for the CLI. Integrations use dbt for transformations instead of the former Rust engine and YAML pipeline definitions.
