# HASH Integrations

Library crates for [`apps/hash-integrations`](../../../apps/hash-integrations). Each crate has a `hash-integrations-` prefix:

- `definition`: Holds the checked model of an integration definition.
- `engine`: Runs an integration's pipelines in DuckDB.

[`sources`](sources) is not a crate. It describes the pull-based sources of an integration in files and collects them with dlt.
