# hash_projection

The integration is the root dbt project. It owns sources, Silver transformations, mappings and source-specific tests. This package supplies the [Gold models](models/gold), [publication model](models/publications.sql), macros, checks and tests. dbt resolves their dependencies in one graph. No Graph credentials are needed.

## Data type catalog

Provide an `ontology.json` file in the project working directory, as in the [directory fixture](../../../examples/directory/ontology.json), or set `HASH_DBT_ONTOLOGY` to an absolute path. Include the versions and inherited types your project uses. Each array accepts plain schemas or `{ "schema": ... }` entries as returned by Graph. For example, this minimal catalog permits one required URL on a bookmark:

```json
{
  "dataTypes": [
    {
      "$id": "https://example.org/types/data-type/url/v/1",
      "type": "string",
      "format": "uri"
    }
  ],
  "propertyTypes": [
    {
      "$id": "https://example.org/types/property-type/address/v/1",
      "oneOf": [{ "$ref": "https://example.org/types/data-type/url/v/1" }]
    }
  ],
  "entityTypes": [
    {
      "$id": "https://example.org/types/entity-type/bookmark/v/1",
      "properties": {
        "https://example.org/types/property-type/address/": {
          "$ref": "https://example.org/types/property-type/address/v/1"
        }
      },
      "required": ["https://example.org/types/property-type/address/"]
    }
  ]
}
```

[Type resolution](macros/ontology.sql) follows `allOf` references for inherited representations. Unknown versions, duplicate IDs, cycles and directly mapped abstract types fail validation. [Serialization](macros/values.sql) emits JSON strings, numbers, booleans, objects, arrays or null, not strings containing JSON. Supply formatted strings such as RFC 3339 timestamps in the integration SQL. Dates use DuckDB's date cast; `integer` and `multipleOf: 1` reject fractional values. For objects and arrays use native DuckDB values or JSON text. For `anyOf` supply an explicit JSON value. SQL NULL omits a property; JSON `null` is a value.

[Offline checks](macros/constraints.sql) resolve inherited entity properties, required keys and directed link constraints by exact URL, including for models with zero rows. A property must reference the mapped version and allow the concrete data type or one of its ancestors in `oneOf`. A link must descend from the Block Protocol Link type and be permitted by its source's `links`; `items.oneOf` restricts destinations, while `items: {}` permits any entity. The [row test](tests/ontology_integrity.sql) checks required values, dynamically selected units and outgoing `minItems`/`maxItems`, counting subtypes and sources with zero links.

For **serialization only**, omit both `entityTypes` and `propertyTypes`. This preserves data-only catalogs but skips entity, property and link schema checks. Supplying just one array is an error. Mapping, identity and endpoint integrity tests still run. Neither mode implements all JSON Schema constraints (for example, URI syntax); Graph remains authoritative. Opaque JSON arrays and objects are supported as typed values, not nested Graph property trees or repeated property references.

## Inspect a mapping offline

Jinja reads the project's model and column declarations. DuckDB reads the catalog as JSON, walks `allOf` from the referenced types and checks the declarations. To see the intermediate results, run this from a project after `dbt deps` with its DuckDB profile (an in-memory profile works):

```sh
dbt show --inline '
  WITH {{ hash_projection.projection_contract(hash_projection.declared_rules()) }}
  SELECT owner, candidate, conversion, compatible FROM candidates ORDER BY owner
'
```

In the directory example, `people.name` has candidate `https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1`, conversion `direct` and `compatible = true`. This describes how to read the column; it doesn't query Alice's row. For a unit mapping, each candidate is a possible unit type. An incompatible candidate only fails the row test if used, provided at least one candidate is compatible.

Replace the `SELECT` with `SELECT * FROM paths` to trace inheritance, `SELECT * FROM required` to inspect required property keys, or `SELECT * FROM violations` to see the same errors as `--check`. These are query-local tables, not new objects in the warehouse.

To trace a value after a build, look up `people` in `gold.mappings`. The [mapping rules](macros/mappings.sql) use `identity`, `left` and `right` for keys and the property’s base URL for each mapped column. For `people.name`, the [projection](macros/project_rows.sql) and `gold.mappings` both use `render_property` to produce `nullif(trim(r."name"::varchar), '')`. DuckDB evaluates that expression for each person: `Alice` stays `Alice`, while whitespace alone omits the property. The declaration still exists even if the table has no people.

## Source decision time

Resolve each source key in staging before joins, filters or aggregations. Graph assigns transaction time when it writes an edition.

An entity or link can declare `config.meta.hash.decision_at: effective_at` next to `kind` and `entity_type`. Name a column, not a SQL expression. Choose the clock in SQL: a joined row might use one authoritative input, the latest contributing change or no clock at all. Use a `TIMESTAMPTZ` or an explicit UTC offset. For example, a link can use the clock of the row that establishes the relationship.

Both gold tables have a nullable `decision_at TIMESTAMPTZ`. An omitted mapping or SQL NULL lets Graph choose its default. An explicit mapping adds a `decision_at` rule in `gold.mappings`, not a property, UUID component or merge key. Existing incremental tables gain the column on their next build. Non-finite and future values fail validation. A timestamp-only change reaches gold but does not create an otherwise identical Graph edition. This is a current-state projection, not replay of intermediate versions.

## Graph identities

The package keeps source keys for incremental reconciliation and adds `entity_uuid` (UUID) to both gold tables and `link_data` (JSON) to links. [UUIDv5](macros/uuid.sql) uses the original sender namespace and `instance::versioned_type::source_id`. For a link, `source_id` is `left_type::left_id::right_type::right_id`. Keep the instance, versions, key encoding and endpoint order stable. Changing any of them changes Graph identities.

`link_data` uses Graph's `leftEntityId` and `rightEntityId` fields. The nil web UUID before `~` means unbound. The [integrity test](tests/graph_integrity.sql) compares both IDs with the actual endpoint rows. Delivery binds the web; no web ID or Graph credentials are needed to build.

## Project layout

1. Declare `config.meta.hash` in native dbt YAML. An entity has `kind: entity`, a versioned `entity_type` URL and an ordered `identity` list. A link has `kind: link`, `entity_type` and two endpoints (`left` and `right`), each with `entity_type` and `identity`. Each mapped column declares `config.meta.hash.property_type` and one of `data_type` (versioned URL), `currency` or `quantity` (unit column). Dynamic projections call the project's `hash_units()` macro for a list of `{family, code, type_id}` mappings.
2. Create two silver snapshot models. `projected_entities.sql` calls `{{ hash_projection.graph_output('entity', ['people', 'teams']) }}`. `projected_links.sql` calls `{{ hash_projection.graph_output('link', ['memberships']) }}` or passes `[]` for no links. The macro calls `ref()` on each name, so dbt handles aliases and dependencies. These complete snapshots allow deletion reconciliation without repeating the projections.
3. Use the root project's [generate_schema_name](../../../examples/directory/macros/generate_schema_name.sql) macro to keep the exact schema names `silver`, `gold` and `hash_projection`. Install the package with [packages.yml](../../../examples/directory/packages.yml) and `dbt deps` during setup. In a separate repo, use a pinned Git dependency with `subdirectory: libs/@local/integrations/dbt/graph/packages/hash_projection`.
4. Configure the root [dbt_project.yml](../../../examples/directory/dbt_project.yml). Replace `directory` with your project name. The package owns the three Gold models and `hash_projection.publications`. Remove older root-level Gold wrappers and their `outputs` configuration.

```yaml
info_schema: { version: 1 }
models:
  directory:
    +materialized: table
  hash_projection:
    +enabled: true
```

Use one writer per integration lake. Run `dbt run` against a complete input snapshot. The package merges entities and links, removes vanished keys and records mappings even when a model returns zero rows. The publication model references all three Gold models. It appends their DuckLake version, instance, table identities, counts and type references only after those dependencies succeed. A failed dependency leaves the previous publication available to the sink. The append creates a later snapshot than the one the sink reads.

Run the checks below and `dbt build` in CI against an isolated fixture lake. The package tests physical schemas, identities, endpoints and mapped properties. The `mapping_parity` test compares declaration fields with `gold.mappings` in both directions, including duplicate and missing rows. Runtime `dbt run` skips tests. A publication records successful Gold materialization and does not certify unrelated models or tests.

## Validate a project without bronze data

After `dbt deps`, run both commands from the integration project with a DuckDB profile (in-memory is sufficient):

```sh
dbt check --select '*'
dbt run-operation hash_projection.validate_mappings
```

[Native dbt checks](https://docs.getdbt.com/docs/build/checks?version=2) run locally at the start of `dbt build` too. `--select` scopes the resources being checked, not the package that supplies the checks. The package enforces four project-wide rules:

- [Bronze sources](checks/bronze_sources.sql): enabled root sources use `HASH_DBT_BRONZE_SCHEMA` (default `bronze`). Read them through unmapped staging models, not directly from mapped or gold models.
- [Mapped outputs](checks/mapped_outputs.sql) verifies that the package owns the Gold and publication models and that each mapping reaches the right output.
- [Mapping declarations](checks/mapping_declarations.sql): models and endpoints declare the expected fields, versioned entity type URLs and nonempty lists of distinct key columns. Each endpoint type needs an entity mapping. Keys need not be mapped properties, so dbt binds the actual column names at build time.
- [Required tests](checks/required_tests.sql): keep the five package tests enabled with their default failure thresholds and no row filters or limits.

The operation checks column declarations and ontology compatibility. It needs the complete dbt graph and access to the local JSON file, neither of which is available to dbt-oss 2.0.15 checks. In a standalone build, the projection macros and [ontology test](tests/ontology_integrity.sql) enforce these rules without a separate operation.
