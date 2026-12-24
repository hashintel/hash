# hash_projection

Reusable dbt-oss macros, checks and tests for DuckDB/DuckLake. The **root project** owns every model. No Graph connection, generated model registry or CLI variables are needed.

## Data type catalog

The default [ontology.json](ontology.json) is a snapshot of a demo Graph. Run standalone dbt from the project directory with the default `dbt_packages` install path, or set `HASH_DBT_ONTOLOGY` to an absolute path. A supplied file **replaces** the snapshot. It may be hand-written. Each array accepts plain schemas or `{ "schema": ... }` entries as returned by Graph. Include all mapped versions and their parents. For example, this minimal catalog permits one required URL on a bookmark:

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

## Graph identities

The package keeps source keys for incremental reconciliation and adds `entity_uuid` (UUID) to both gold tables and `link_data` (JSON) to links. [UUIDv5](macros/uuid.sql) uses the original sender namespace and `instance::versioned_type::source_id`. For a link, `source_id` is `left_type::left_id::right_type::right_id`. Keep the instance, versions, key encoding and endpoint order stable. Changing any of them changes Graph identities.

`link_data` uses Graph's `leftEntityId` and `rightEntityId` fields. The nil web UUID before `~` means unbound. The [integrity test](tests/graph_integrity.sql) compares both IDs with the actual endpoint rows. Delivery binds the web; no web ID or Graph credentials are needed to build.

## Project layout

1. Declare `config.meta.hash` in native dbt YAML. An entity has `kind: entity`, a versioned `entity_type` URL and an ordered `identity` list. A link has `kind: link`, `entity_type` and two endpoints (`left` and `right`), each with `entity_type` and `identity`. Each mapped column declares `config.meta.hash.property_type` and one of `data_type` (versioned URL), `currency` or `quantity` (unit column). Dynamic projections call the project's `hash_units()` macro for a list of `{family, code, type_id}` mappings.
2. Create two silver snapshot models. `projected_entities.sql` calls `{{ hash_projection.graph_output('entity', ['people', 'teams']) }}`. `projected_links.sql` calls `{{ hash_projection.graph_output('link', ['memberships']) }}` or passes `[]` for no links. The macro calls `ref()` on each name, so dbt handles aliases and dependencies. These complete snapshots allow deletion reconciliation without repeating the projections.
3. Create `models/outputs/entities.sql`, `links.sql` and `mappings.sql` containing `{{ hash_projection.entities() }}`, `{{ hash_projection.links() }}` and `{{ hash_projection.mappings() }}` respectively. The mappings macro reads the two snapshots' resolved dependencies, including models that return zero rows. The entity and link macros own the incremental merge and deletion logic.
4. Materialize models as tables by default. Configure `outputs` with `+schema: gold` and `+tags: [gold]`. Override `generate_schema_name` in the root project to use the exact custom schema rather than prefixing it with the target schema. Set `info_schema: {version: 1}` in `dbt_project.yml`.

Run `dbt deps` and `dbt build`. The package checks root model configurations and dependencies before execution and tests physical output schemas, identities, endpoints and mapped properties after materialization. The `mapping_parity` test compares declaration fields with `gold.mappings` in both directions, including duplicate and missing rows. It deliberately ignores generated SQL and transformation names. The separate HASH runner handles publication; delivery is a separate step.

## Validate a project without bronze data

After `dbt deps`, run both commands from the integration project with a DuckDB profile (in-memory is sufficient):

```sh
dbt check --select '*'
dbt run-operation hash_projection.validate_mappings
```

[Native dbt checks](https://docs.getdbt.com/docs/build/checks?version=2) run locally at the start of `dbt build` too. `--select` scopes the resources being checked, not the package that supplies the checks. The package enforces four project-wide rules:

- [Bronze sources](checks/bronze_sources.sql): enabled root sources use `HASH_DBT_BRONZE_SCHEMA` (default `bronze`). Read them through unmapped staging models, not directly from mapped or gold models.
- [Mapped outputs](checks/mapped_outputs.sql): the root project owns the three physical gold outputs and each mapping reaches the right output.
- [Mapping declarations](checks/mapping_declarations.sql): models and endpoints declare the expected fields, versioned entity type URLs and nonempty lists of distinct key columns. Each endpoint type needs an entity mapping. Keys need not be mapped properties, so dbt binds the actual column names at build time.
- [Required tests](checks/required_tests.sql): keep the five package tests enabled with their default failure thresholds and no row filters or limits.

The operation checks column declarations and ontology compatibility. It needs the complete dbt graph and access to the local JSON file, neither of which is available to dbt-oss 2.0.15 checks. In a standalone build, the projection macros and [ontology test](tests/ontology_integrity.sql) enforce these rules without a separate operation.
