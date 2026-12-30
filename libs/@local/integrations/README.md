# HASH Integrations

1. An external producer supplies a complete Bronze snapshot in DuckLake.
2. The [dbt project](dbt/README.md) transforms Bronze into Silver. The shared [hash_projection package](dbt/graph/packages/hash_projection) builds Gold and publishes the completed version.
3. The [Rust sink](../../../apps/hash-integrations/sink/README.md) delivers each publication to Graph and persists delivery state in the same lake.

The [integrations profile](../../../apps/hash-integrations/README.md#run-continuous-workers-in-the-development-stack) runs dbt and the sink alongside the development Graph.
