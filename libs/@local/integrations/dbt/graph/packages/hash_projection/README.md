# hash_projection

Reusable dbt-oss macros, checks and tests for DuckDB/DuckLake. The **root project** owns every model. No Graph connection, generated model registry or CLI variables are needed.

## Project layout

1. Declare `config.meta.hash` in native dbt YAML. An entity has `kind: entity`, a versioned `entity_type` URL and an ordered `identity` list. A link has `kind: link`, `entity_type` and two endpoints (`left` and `right`), each with `entity_type` and `identity`. Each mapped column declares `config.meta.hash.property_type` and one of `data_type` (versioned URL), `currency` or `quantity` (unit column). Dynamic projections call the project's `hash_units()` macro for a list of `{family, code, type_id}` mappings.
2. Create two silver snapshot models. `projected_entities.sql` calls `{{ hash_projection.graph_output('entity', ['people', 'teams']) }}`. `projected_links.sql` calls `{{ hash_projection.graph_output('link', ['memberships']) }}` or passes `[]` for no links. The macro calls `ref()` on each name, so dbt handles aliases and dependencies. These complete snapshots allow deletion reconciliation without repeating the projections.
3. Create `models/outputs/entities.sql`, `links.sql` and `mappings.sql` containing `{{ hash_projection.entities() }}`, `{{ hash_projection.links() }}` and `{{ hash_projection.mappings() }}` respectively. The mappings macro reads the two snapshots' resolved dependencies, including models that return zero rows. The entity and link macros own the incremental merge and deletion logic.
4. Materialize models as tables by default. Configure `outputs` with `+schema: gold` and `+tags: [gold]`. Override `generate_schema_name` in the root project to use the exact custom schema rather than prefixing it with the target schema. Set `info_schema: {version: 1}` in `dbt_project.yml`.

Run `dbt deps` and `dbt build`. The package checks root model configurations and dependencies before execution and tests physical output schemas, identities, endpoints and mapped properties after materialization. The separate HASH runner handles publication and delivery is a separate step.
