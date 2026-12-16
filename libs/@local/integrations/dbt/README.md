# dbt integrations

Run `./ci.sh` here with `uv`, `jq`, `curl`, `tar` and Bash on macOS or Linux (x86-64 or ARM64). It uses pinned `dbt-oss` 2.0.15 and DuckDB CLI 2.0.1 in an isolated tool environment. It fetches the matching checksum-verified DuckDB shared library for dbt's ADBC driver. The first run also downloads the tools and the DuckLake extension. No Labs checkout, Graph, credentials or running services are required.

- [SAP mapping](sap-demo/README.md): build the real models against a small synthetic fixture, exercise incremental updates and deletions, and compare the native dbt manifest against the gold tables. Open `sap-demo/work/handoff/index.html` after the run. The Test workflow publishes `manifest.json` and the synthetic preview as `sap-mappings`.
- [Aviation](examples/aviation): test the external metadata verifier below. This earlier example uses a different output convention (`models/outputs/`); the SAP project checks its own projection and rule contract instead.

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
