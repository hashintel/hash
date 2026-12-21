# dbt integrations

Run `./ci.sh` here with `uv`, `jq`, `curl`, `tar` and Bash on macOS or Linux (x86-64 or ARM64). It installs pinned `dbt-oss` 2.0.15 and DuckDB CLI 2.0.1 in an isolated tool environment. It fetches the matching checksum-verified DuckDB shared library for dbt's ADBC driver. The first run also downloads the tools and the DuckLake extension. No Labs checkout, Graph, credentials or running services are required.

- [Directory](examples/directory): CI copies a small project outside HASH, builds it with the Graph package, tests incremental updates, deletions and failed checks, and compares the native manifest with gold. See `work/directory/target/manifest.json` or download `dbt-mappings` from the Test workflow. CI also runs standalone `dbt deps` and `dbt build` without Graph. The example uses migrated system types for a separate [live delivery check](../../../../apps/hash-integrations/README.md#live-delivery-check-on-a-clean-database).
- [Aviation](examples/aviation): CI separately tests the earlier metadata-only convention described below.

## SQL formatting

From this directory, run `uvx --python 3.12 sqlfluff@4.5.0 format .` to format or `uvx --python 3.12 sqlfluff@4.5.0 lint --warn-unused-ignores .` to check the DuckDB SQL. Use `fix` to apply additional automatic fixes and review the diff. SQLFluff uses Jinja stand-ins; dbt CI separately executes real project macros.

## Integration-owned outputs

Each integration owns `gold.entities`, `gold.links` and `gold.mappings`. It declares mappings with native [model and column metadata](https://docs.getdbt.com/reference/resource-configs/meta) and uses [hash_projection](graph/packages/hash_projection) for reusable macros, configuration checks and tests. With its profile and bronze data in place, the integration can run `dbt deps` and `dbt build` without the HASH runner or Graph.

## Run an external Graph project

Put `dbt`, `duckdb` and `jq` on `PATH` using the versions above. Make the matching DuckDB shared library available to dbt via `LD_LIBRARY_PATH` (Linux) or `DYLD_LIBRARY_PATH` (macOS). From this directory:

```sh
project=/absolute/path/to/dbt-project
workspace=$PWD/work/my-connection
./run.sh "$project" --check      # Verify output configuration and mappings offline
./run.sh "$project" "$workspace" # Existing graph.ducklake with complete bronze inputs
```

[run.sh](run.sh) takes a **trusted local directory**, not a repository URL or uploaded SQL. It removes Graph delivery credentials from the environment before running the project's Jinja, SQL, hooks and tests with your permissions. This is not a sandbox. It supplies [profiles](profiles.yml) and loads `hash_projection` through `--packages-install-path`. The runner uses the bundled package instead of downloading the standalone project's dependency. No model generation, extra parse pass or `--vars` injection is required.

The workspace belongs to HASH, not the external project. Use a separate directory per instance. The runner builds `+tag:gold`, runs package and project tests and compares `target/manifest.json` with gold. Only then does it replace `published.json` with the resolved `hash_instance`, tested version, table UUIDs, counts and type references, including the permitted directed endpoint pairs for each link type. Use one writer and **complete snapshots**: absent rows are removed from the incremental tables. Failed builds may change working tables, not the last published pointer. If a hook or another writer advances the DuckLake snapshot between the start of testing and export, the runner refuses to publish. Stop concurrent writes and rerun the build. The [Rust sender](../../../../apps/hash-integrations/README.md) runs separately.

### Generated and ingested inputs

Both producers supply a complete snapshot of the same business tables in the workspace's `graph.ducklake`. Use a separate workspace for each instance. For generated data, point the generator at `$workspace/graph.ducklake` before running dbt. For ingestion, wait for a complete load. The default source schema is `bronze`; if the collector uses another schema, select it at run time:

```sh
./run.sh "$project" "$workspace"                            # bronze
HASH_DBT_BRONZE_SCHEMA=ingested ./run.sh "$project" "$workspace"  # ingested
```

Bind the schema in [sources.yml](examples/directory/models/sources.yml). Only [staging](examples/directory/models/staging/stg_people.sql) reads `source()` and selects the business columns. Downstream models use `ref()` and never depend on `_dlt_id` or `_dlt_load_id`. The schema selects the input, not its storage location: the DuckLake catalog and profile determine local or object storage. The optional Delta loader only populates `bronze`.

### Local MinIO

To run dbt and delivery as separate containers, see [the Compose jobs](../../../../apps/hash-integrations/README.md#run-a-drop-in-project-with-docker-compose). Both jobs take the same workspace and MinIO settings. Set `HASH_MINIO_ENDPOINT` to override the default `127.0.0.1:9000` for the host CLI and dbt profile.

Start the [HASH MinIO service](../../../../infra/compose/README.md). Create a separate `hash-integrations` bucket on `http://127.0.0.1:9000`. Export `DBT_ENV_SECRET_S3_KEY` and `DBT_ENV_SECRET_S3_SECRET` for a development account with access to that bucket. Use the same environment for the runner and sender. Do not put credentials in the project.

For development, a third argument loads a complete Delta snapshot (one lowercase directory per table, each containing `_delta_log/`) before building:

```sh
./run.sh "$project" "$workspace" /path/to/delta-snapshot
```

The first load creates `$workspace/graph.ducklake` for metadata and an isolated `s3://hash-integrations/<random-prefix>/` for data. Inlining is disabled so bronze, silver and gold rows live in MinIO. Subsequent loads reuse that catalog. Omit the third argument to rebuild against existing bronze, including data loaded by a separate collector. This loader is a development substitute for ingestion, not a change feed. CI uses a local catalog without MinIO.

### Project contract

Start with [the directory example](examples/directory). The external dbt project owns SQL transformations, versioned type references and source-specific tests, not storage or delivery.

1. Set `profile: hash_graph` and `info_schema: {version: 1}` in [dbt_project.yml](examples/directory/dbt_project.yml). Set `vars.hash_instance` to the stable delivery instance, defaulting to the project name. Declare the input tables as dbt sources using the configurable bronze schema above. The default model schema is `silver`.
2. Declare `config.meta.hash` in model properties YAML. See [people](examples/directory/models/people.yml) and [memberships](examples/directory/models/memberships.yml). Set `kind`, `entity_type` and either `identity` or both `left` and `right`. Each endpoint has its own `entity_type` and `identity`. Declare properties on output columns, including on link models. Always declare identity separately, even when a property reads the same column.
3. Only projects using dynamic `currency` or `quantity` mappings need a `hash_units()` macro. It returns an array of `family`, `code`, `type_id` mappings. Static types need no unit catalog. The [HASH API TypeScript migrations](../../../../apps/hash-api/src/graph/ensure-system-graph-is-initialized/migrate-ontology-types/migrations) own system types. Neither dbt nor the sender installs schemas.

4. Declare the input names once in the project's [silver projections](examples/directory/models/projection). The macro calls `ref()` for each input. Keep at least one entity model and pass `[]` for no links. The two snapshots allow incremental reconciliation of removed records.
5. Create the [three output models](examples/directory/models/outputs) in the root project. Tag them `gold` and use the exact schema `gold` via [generate_schema_name](examples/directory/macros/generate_schema_name.sql). The [output check](graph/packages/hash_projection/checks/mapped_outputs.sql) verifies model ownership, schema, names, tags, materializations and dependency coverage. The [schema test](graph/packages/hash_projection/tests/output_schema.sql) verifies the physical columns and types even on empty tables. Only the runner publishes a snapshot.

### Entity and endpoint identities

Each `identity` is a nonempty ordered list of distinct column names, including for single keys. For example, `identity: [order, position]` on an entity matches `identity: [order_ref, position_ref]` on the link's `right` endpoint of that type. Match the order, not necessarily the column names. Normalize the values in SQL before projection.

Single keys are cast to text. Composite keys escape `%` as `%25` and `:` as `%3A` within each component, then join with `::` (`hash_identity_separator: ':'` supports existing single-colon IDs). Null keys or components fail projection. An empty component is distinct from a missing one. Treat key order and separator as permanent for a published instance.

### Map output columns

Declare the property on the transformed output column, as in [teams.yml](examples/directory/models/teams.yml):

```yaml
models:
  - name: teams
    config:
      meta:
        hash:
          kind: entity
          entity_type: https://hash.ai/@h/types/entity-type/institution/v/1
          identity: [name]
    columns:
      - name: name
        config:
          meta:
            hash:
              property_type: https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1
              data_type: https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1
```

Use full versioned HTTPS URLs for entity, link, endpoint, property and data types. Each property requires one of `data_type`, `currency` or `quantity`; there is no implicit text type. `currency` and `quantity` name additional output columns used to select a data type. The runner builds the models and gold projections together. `--check` runs `dbt check` for projection dependencies and `dbt run-operation hash_projection.validate_mappings` for semantic declarations using an in-memory profile. The operation reads the complete Jinja graph because column metadata is unavailable to `dbt check` SQL on dbt-oss 2.0.15. The package's `mapping_parity` test also validates all declarations and compares them with the materialized mapping rows during `dbt build`.

### Read the native manifest

The handoff is an unmodified dbt `manifest.json`. No extra mapping export is needed.

```js
const outputs = Object.values(manifest.nodes).filter(
  (node) =>
    node.resource_type === "model" &&
    node.package_name === manifest.metadata.project_name &&
    node.meta.hash,
);
```

Group by `node.unique_id`, not type URL. Read `node.meta.hash` for type and identity or endpoints. Iterate `Object.values(node.columns)` and read `column.meta.hash` for property declarations. Resolve versioned IDs through Graph. Follow `depends_on.nodes` through `manifest.nodes` and `manifest.sources` for the upstream SQL graph. The rules describe model outputs, not the physical columns from which they were computed. The manifest contains SQL, macros and invocation metadata. Review it before sharing.

## External dbt checks proof of concept

Run HASH-owned metadata checks against a dbt project outside this repository. The project needs neither `packages.yml` nor a copy of the checks. The verifier uses Rust `dbt-oss` 2.0.15, Bash and `jq`; it does not run `dbt deps`, compile models, read vendor data or connect to a warehouse.

From this directory:

```sh
dbt --version
./verify.sh examples/aviation
./test.sh
```

`test.sh` copies the example outside the repository, verifies the valid project and exercises six rejection cases, including removal of a mandatory check. To check a different trusted project, run `./verify.sh /absolute/path/to/project`.

**This is not a sandbox.** Only run trusted examples locally. Before accepting uploads, isolate the entire dbt process, including parsing and Jinja rendering, with no network or credentials, read-only project and policy mounts, separate writable scratch space and resource limits. Do not rely on dbt metadata checks for security.

### Project interface

See [the example declarations](examples/aviation/models/schema.yml). Set `info_schema: {version: 1}` in `dbt_project.yml`. Put at least one enabled output in `models/outputs/`. Models elsewhere are intermediates. Declare output columns in YAML and set `config.meta.hash` on each output:

- `kind`: `entity` or `link`, with a nonempty `entity_type`.
- Entities: `key` names a declared identity column.
- Links: `left` and `right` each name an entity output (`model`) and a local identity column (`column`).
- `properties`: map each remaining declared column to `property_type` and `data_type`. Property types must be unique per output. The check uses model metadata because `node_columns.meta` is unavailable during `dbt check` in the tested version.

### How verification works

[verify.sh](verify.sh) supplies [the package directory](packages/hash_checks) via `--packages-install-path`, a credential-free profile and fresh artifact paths. The flag points to the **parent** of `hash_checks`, not its `checks/` directory. The script requires exactly one passing `run_results.json` entry for each mandatory package-qualified check ID. A successful dbt exit alone is insufficient: discovering no checks can also succeed.

This discovery behavior is version-sensitive. Run `./test.sh` when upgrading dbt. The proof of concept assumes a self-contained project; it does not resolve third-party dependencies. It checks declarations, not actual SQL columns, ontology validity, data values or sender compatibility.
