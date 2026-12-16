# HASH Integrations

- [SAP mapping and frontend handoff](dbt/sap-demo/README.md) — build the SAP transformation graph and read its mappings directly from dbt’s `manifest.json`.
- [External dbt checks proof of concept](dbt/README.md) — validate integration projects without a declared HASH package dependency.

See [`apps/hash-integrations`](../../../apps/hash-integrations) for the CLI. Integrations use dbt for transformations instead of the former Rust engine and YAML pipeline definitions.
