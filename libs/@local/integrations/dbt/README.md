# dbt integrations

Run `./ci.sh` here with `uv`, `jq`, `curl`, `tar` and Bash on macOS or Linux (x86-64 or ARM64). It installs pinned `dbt-oss` 2.0.15 and DuckDB CLI 2.0.1 in an isolated tool environment. It fetches the matching checksum-verified DuckDB shared library for dbt's ADBC driver. The first run also downloads the tools and the DuckLake extension. No Labs checkout, Graph, credentials or running services are required.

CI copies the [directory project](examples/directory) outside HASH and tests its mappings, incremental updates, deletions and failed checks. See `work/directory/target/manifest.json` or download `dbt-mappings` from the Test workflow. The [live delivery tests](../../../../apps/hash-integrations/sink/README.md#run-the-live-test) exercise the same project against a disposable Graph.

## DuckLake compatibility

DuckDB clients do not need identical versions to share a DuckLake snapshot. Each client needs extensions built for its own DuckDB version and platform, support for the DuckLake metadata schema and data files, and access to the metadata database. With the local profile, that database is itself a DuckDB file, even when Parquet files live in MinIO.

Local checks with the standard extensions found that DuckDB 2.0.0 and 2.0.1 could read each other's snapshots. The bundled 2.0.1 Rust reader also read a 1.5.6 publication. In the other direction, 1.5.6 supported DuckDB file versions 64–68 and could not open the version 69 catalog created by 2.0.x. A newer writer can upgrade an existing file, so test against a copy before upgrading. PostgreSQL metadata avoids this particular file-format constraint, not DuckLake schema or extension compatibility requirements.

## SQL formatting

From this directory, run `uvx --python 3.12 sqlfluff@4.5.0 format .` to format or `uvx --python 3.12 sqlfluff@4.5.0 lint --warn-unused-ignores .` to check the DuckDB SQL. Use `fix` to apply additional automatic fixes and review the diff. SQLFluff uses Jinja stand-ins; dbt CI separately executes real project macros.

## Shared Gold and publication models

Each integration supplies sources, Silver SQL (including joins), [model and column metadata](https://docs.getdbt.com/reference/resource-configs/meta), and the two projections `projected_entities` and `projected_links`. Enable [hash_projection](graph/packages/hash_projection/README.md#project-layout) as in the [standalone fixture](examples/directory/dbt_project.yml). dbt builds the integration and package as one graph. The package owns `gold.entities`, `gold.links`, `gold.mappings` and `hash_projection.publications`.

Install dependencies once with `dbt deps` or supply the preinstalled package directory through `DBT_PACKAGES_INSTALL_PATH`. Run mapping checks and tests on a fixture lake in CI. Run `dbt run` on each complete input. The [publication model](graph/packages/hash_projection/models/publications.sql) records the Gold snapshot for the Rust sink after its three dependencies succeed. Give each integration instance its own catalog and one dbt writer.

## Run a project

Use dbt-oss 2.0.15 and DuckDB CLI 2.0.1. For a local example, start in this directory with a fresh workspace. [driver.sh](driver.sh) provisions the matching shared library. The [development Compose profile](../../../../apps/hash-integrations/README.md#run-continuous-workers-in-the-development-stack) provides the tools and package inside the dbt image.

```bash
workspace=$(mktemp -d)
bash driver.sh "$workspace"
if [[ $(uname -s) == Darwin ]]; then
  export DYLD_LIBRARY_PATH="$workspace${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
else
  export LD_LIBRARY_PATH="$workspace${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi
export DBT_PROFILES_DIR="$PWD"
export HASH_DBT_CATALOG="$workspace/graph.ducklake"
cd examples/directory
dbt deps
duckdb -no-agent -bail "ducklake:$HASH_DBT_CATALOG" <fixtures/bronze.sql
dbt run
```

The project must supply [ontology.json](examples/directory/ontology.json) in the working directory or point `HASH_DBT_ONTOLOGY` at an absolute path. [graph/snapshot.sh](graph/snapshot.sh) can export publicly readable schemas from a local Graph during provisioning. Review the export before using it. See [the ontology format](graph/packages/hash_projection/README.md).

Set `HASH_DBT_BRONZE_SCHEMA` to use an input schema other than `bronze`. For PostgreSQL with S3, use the [shared_s3 profile](profiles.yml) with `DBT_TARGET=shared_s3`, libpq connection variables, `DBT_ENV_SECRET_S3_KEY` and `DBT_ENV_SECRET_S3_SECRET`. Set `HASH_S3_BUCKET`, `HASH_S3_ENDPOINT` and `AWS_REGION` for your storage. The development stack configures these for MinIO. Keep Graph credentials out of the dbt process.

### Project contract

Start with [the directory example](examples/directory). The external dbt project owns SQL transformations, versioned type references and source-specific tests, not storage or delivery.

1. Set `profile: hash_graph` and `info_schema: {version: 1}` in [dbt_project.yml](examples/directory/dbt_project.yml). Set `vars.hash_instance` to the stable delivery instance, defaulting to the project name. Declare the input tables as dbt sources using the configurable bronze schema above. The default model schema is `silver`.
2. Declare `config.meta.hash` in model properties YAML. See [people](examples/directory/models/people.yml) and [memberships](examples/directory/models/memberships.yml). Set `kind`, `entity_type` and either `identity` or both `left` and `right`. Each endpoint has its own `entity_type` and `identity`. Optionally set `decision_at` on the entity or link mapping to the name of a timestamp column. Declare properties on output columns, including on link models. Always declare identity separately, even when a property reads the same column.
3. Only projects using dynamic `currency` or `quantity` mappings need a `hash_units()` macro. It returns an array of `family`, `code`, `type_id` mappings. Static types need no unit catalog. The [HASH API TypeScript migrations](../../../../apps/hash-api/src/graph/ensure-system-graph-is-initialized/migrate-ontology-types/migrations) own system types. Neither dbt nor the sender installs schemas.
4. Declare the input names once in the project's [Silver projections](examples/directory/models/projection). The macro calls `ref()` for each input. Keep at least one entity model and pass `[]` for no links. The package owns all three Gold models and the publication model.

### Entity and endpoint identities

Each `identity` is a nonempty ordered list of distinct column names, including for single keys. For example, `identity: [order, position]` on an entity matches `identity: [order_ref, position_ref]` on the link's `right` endpoint of that type. Match the order, not necessarily the column names. Normalize the values in SQL before projection.

Single keys are cast to text. Composite keys escape `%` as `%25` and `:` as `%3A` within each component, then join with `::` (`hash_identity_separator: ':'` supports existing single-colon IDs). Null keys or components fail projection. An empty component is distinct from a missing one. Treat key order and separator as permanent for a published instance.

dbt generates [stable Graph UUIDs and directed link data](graph/packages/hash_projection/README.md#graph-identities). The incremental outputs add `entity_uuid` to both tables and `link_data` to `gold.links`, retaining the original source keys. Rebuild and publish once before using the new sender with an older warehouse. The next incremental run adds and populates these columns without changing the Graph identities.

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

Use full versioned HTTPS URLs for entity, link, endpoint, property and data types. Each property requires one of `data_type`, `currency` or `quantity`; there is no implicit text type. `currency` and `quantity` name additional output columns used to select a data type.

### When validation runs

CI runs these commands in a project with the package installed and a disposable fixture lake configured.

```sh
dbt check --profile hash_verify --select '*'
dbt run-operation hash_projection.validate_mappings --profile hash_verify
dbt build
```

The [four checks](graph/packages/hash_projection/checks) validate project metadata. The operation validates column mappings against the ontology. Both use the in-memory profile. The build exercises real models and [five package tests](graph/packages/hash_projection/tests) against the fixture. The [CI suite](graph/test.sh) also checks that dbt ran the expected checks and tests.

At runtime, `dbt run` publishes after its Gold dependencies succeed. A publication records successful materialization. It carries no guarantee about tests or unrelated models.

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
