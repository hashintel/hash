# HASH Integrations

See [`apps/hash-integrations`](../../../apps/hash-integrations) for the CLI. Integrations use dbt for transformations instead of the former Rust engine and YAML pipeline definitions.

[`sources`](sources) describes the pull-based sources of an integration in files and collects them with dlt.

[`run`](run) records the runs of an integration in S3 and runs their stages.
