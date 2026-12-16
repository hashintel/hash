# SAP mappings for HASH

This dbt project ports the [Labs SAP mock mapping](https://github.com/hashintel/labs/blob/04b29a23a7e69d244eda948c0561bf01599d081a/pocs/integrations/examples/sap-mock/sap-mock.yaml) to native dbt models. Each mapped SQL file declares its HASH output in `config(meta=...)`. The frontend reads the resulting **dbt manifest** directly. The source connection, scheduling, permissions and Graph delivery are separate concerns.

## Generate the frontend handoff

From the HASH root, with `uv`, `jq` and Bash:

```sh
./libs/@local/integrations/dbt/ci.sh
cd libs/@local/integrations/dbt/sap-demo
open work/handoff/index.html  # or open the file in any browser
```

This runs the same checks as CI. It uses a fresh DuckLake catalog with [synthetic bronze inputs](fixtures/bronze.sql), not the local demo catalog. Alternatively download **sap-mappings** from the Test workflow. The only frontend input is `manifest.json`, copied byte-for-byte from `target/manifest.json` after tests pass. `index.html` is an optional [offline preview](viewer.html) with synthetic samples. Keep both files together for the download link.

This is an internal artifact. A native [dbt manifest](https://schemas.getdbt.com/dbt/manifest/v12.json) contains project and invocation metadata, raw and compiled SQL, and macro source. Review it before sharing outside a trusted environment. Sample rows are not part of the mapping metadata.

### Read the graph

```js
const models = Object.values(manifest.nodes).filter(
  (node) =>
    node.resource_type === "model" &&
    node.package_name === manifest.metadata.project_name,
);
const outputs = models.filter((node) => node.meta.hash);
const { types, units } = models.find((node) => node.meta.hash_catalog).meta
  .hash_catalog;
const byId = new Map(types.map((type) => [type.$id, type]));
```

Each `node.unique_id` identifies a separate output, even when several relationships use the same link type. `node.meta.hash` contains `kind`, `entity_type` and ordered `rules`. An entity starts with an `identity` rule; a link starts with `left` and `right` rules with versioned `endpoint_type` URLs. The rest are `property` rules. Resolve titles with `byId.get(url).title`. Graph property object keys are base URLs, while rules use versioned URLs.

Follow `node.depends_on.nodes` recursively through `manifest.nodes` and `manifest.sources`. `node.original_file_path` and `node.compiled_code` let developers inspect the transformation. Filter `manifest.sources` by `source_name === "sap"` for the 23 bronze inputs, including join-only tables such as `VBFA`.

`source_fields` records declared `TABLE.COLUMN` origins; `inputs` are columns of the transformed model, not necessarily the source names. `derivation` explains upstream changes, `transformation` describes the final conversion, and `value_sql` and `data_type_sql` are the expressions used by the projection. `unit_map` selects a family in `units` by the second input's code (with `*` as a fallback where defined); otherwise `data_type` is fixed. Field annotations are checked for column existence and table reachability, not inferred or proven from arbitrary SQL. Per-value provenance lives separately in the gold property metadata.

### Examples for the mapping screen

- **Several tables → one entity:** [stg_makt](models/staging/stg_makt.sql) joins `MAKT` to `MARA` by material number. [Material](models/intermediate/cp_makt.sql) takes its name from `MAKT.MAKTX` and type from `MARA.MTART`.
- **One table → several entities:** `AFKO` feeds [Production Order](models/intermediate/cp_afko.sql) and [Production Order Item](models/intermediate/cp_afpo.sql). The mock [derives item `0001`](models/staging/stg_afpo.sql) from the header rather than reading a separate `AFPO` table.
- **Foreign key → link:** [Has Customer](models/relationships/edge_vbak_kunnr_relates_to_customer.sql) connects Sales Order (`VBAK.VBELN`) to Customer (`VBAK.KUNNR`), matching `KNA1.KUNNR`.
- **Sales order:** [stg_vbak](models/staging/stg_vbak.sql) retains `NETWR` and uses `ERDAT` for the mock's missing `AUDAT`. [cp_vbak](models/intermediate/cp_vbak.sql) normalizes IDs and keeps orders with eligible items. In the same file's `hash_entity` declaration, `VBAK.NETWR` becomes net value, while `VBAK.WAERK` selects GBP or EUR per row. Search for `VBAK.NETWR` in the preview.
- **Batch → Stored At → Site:** the [original logical MCHB source](https://github.com/hashintel/labs/blob/04b29a23a7e69d244eda948c0561bf01599d081a/pocs/integrations/examples/sap-mock/sap-mock.yaml#L636-L659) reads `MCHA` and `MARA`, not a physical `MCHB` table. [stg_mchb](models/staging/stg_mchb.sql) aggregates stock. [cp_batch_stock](models/intermediate/cp_batch_stock.sql) checks batch and site membership. [edge_mcha_stored_at](models/relationships/edge_mcha_stored_at.sql) puts the four amounts on the relationship, not on the batch.

The Labs inventory is 21 entity outputs, 36 directed link outputs and 131 properties (224 rules including IDs and endpoints). Keep outputs even with no rows. In particular, the mock lacks `LIPS.CHARG` and `MATDOC.EBELN/EBELP`, so two link mappings have no examples. A property with no source fields is marked `Constant` or `Unavailable in mock`; a missing value is not a fabricated source. The old runner's per-record author and publication metadata is not part of this mapping contract.

## Run with the full Labs generator

From this directory, put `dbt-oss` 2.0.15 (`dbt`), DuckDB CLI 2.0.1 (`duckdb`), `jq` and `uv` on PATH. The [Labs checkout](https://github.com/hashintel/labs/tree/04b29a23a7e69d244eda948c0561bf01599d081a/libs/sap-mock-data) defaults to a sibling of HASH; set `LABS_DIR` to override. The DuckLake and Delta extensions may download on first use.

```sh
./demo.sh run        # sap-mock generate, load bronze, transform and validate
./demo.sh load       # optional: reuse work/delta
./demo.sh transform  # optional: reuse bronze after editing SQL
open work/index.html
dbt docs serve --profiles-dir . --port 8580
```

`SEED=42` and `SCALE=0.1` are the defaults. This is a completed source snapshot, not dlt state or CDC. The full mock generated 44 tables, of which the mapping reads 23. The reference run produced 5,653 entities and 12,598 links. Only the data, not the mapping, should change between the small and full fixtures.

## Author and verify

Put `{{ config(meta=hash_entity(...)) }}` or `{{ config(meta=hash_link(...)) }}` above the model's SQL. See [Sales Order](models/intermediate/cp_vbak.sql) and [Has Customer](models/relationships/edge_vbak_kunnr_relates_to_customer.sql). The [helpers](macros/mappings.sql) expand short names to the pinned `@h` v1 URLs, except Block Protocol text and number. Pass a full URL for a different namespace or version. These helpers populate the manifest at parse time; [serialization](macros/project_rows.sql) and `gold.mappings` read the same rules.

Register each mapped model in [export_models](macros/export_models.sql) for static dbt dependency resolution. [mapped_outputs](checks/mapped_outputs.sql) checks the registration. [Data tests](tests) check IDs, endpoints, ontology, source columns and sales-order parity. [Manifest checks](check-mappings.jq) compare the actual gold rules and types with the manifest, check relationships and source reachability, and verify that the projection SQL contains the declared expressions, even for empty outputs.

[Gold](models/gold) consists of `ontology`, `mappings`, `entities` and `links`. Silver is fully recomputed. The object tables use incremental `merge` with `except all` and a deletion post-hook. Only feed **complete** snapshots; a partial input could look like a deletion. Run this trusted demo with one writer. `work/published.json` is the local DuckLake snapshot pointer and preview data, not the frontend handoff.

## Live Graph test

With the local `hash-postgres-1` development container running on port 5432, build both binaries from the HASH root:

```sh
cargo build --locked -p hash-integrations -p hash-graph --bin hash-integrations --bin hash-graph
cd libs/@local/integrations/dbt/sap-demo
./test.sh            # existing full publication, after ./demo.sh run
./test.sh --fixture  # isolated small catalog, plus update, removal and archive checks
```

Each [test](test.sh) creates a new `graph_sap_test_*` PostgreSQL database from `template0`, migrates it, starts a loopback Graph and creates a test web and machine actor over HTTP. It asserts zero ontology and knowledge records before delivery. The [Rust sender](../../../../../apps/hash-integrations/README.md) provisions the pinned external definitions, writes entities then links, and verifies the result via `/entities/query`. The test independently checks PostgreSQL counts, repeats the delivery and checks for zero new writes or editions. It stops its own Graph on exit and retains the database and logs for inspection. Use `TEST_GRAPH_PORT` to change the default 4407 (the embedded type fetcher uses the next port).

For an already running disposable Graph, set `HASH_GRAPH_HTTP_PORT`, `HASH_WEB_ID`, `HASH_ACTOR_ID` and `HASH_SERVICE_SECRET`, then use `./demo.sh send-local` or `./demo.sh verify-local`. The ordinary dbt commands never send data. Delivery compares the entire published snapshot with the destination, not a saved list of Graph requests. The default refuses archives. Only the fixture test explicitly enables archival after removing a test order.

[Ontology](macros/catalog/ontology.sql) pins the dependency closure from HASH `f369929a715f7445ba2f3754991101a70bb218c5:infra/seeded-demo/data/graph-data.sql.gz`. [Units](macros/catalog/units.sql) pins the Labs unit and currency mappings. Each fixture is a JSON array in a Jinja block so dbt can read it at parse time without a database or preprocessor. [The ontology model](models/gold/ontology.sql) exposes both as `meta.hash_catalog`.
