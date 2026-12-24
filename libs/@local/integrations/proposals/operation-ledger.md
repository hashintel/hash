# Proposal: From dlt sources to a Graph operation ledger

**Status: proposed, not implemented.** This describes a replacement for the custom transformation engine, not the current CLI. The reference sender is on the BE-1230 ledger branch (`stage/send`, `sync_table/row.rs`), not yet on `main`. The vendor specifications are on the BE-1301–1308 source branch stack.

## Decision

Use **dlt → DuckLake → Rust dbt v2 → one append-only operation ledger → Rust sender**. An integration can define any number of entity and link outputs. Generate one contracted dbt batch table from those outputs and append it to a persistent DuckLake ledger in a single transaction with the publication record and cursor. The sender consumes committed operations, not a diff of the latest gold tables.

This preserves the existing ledger's **net change per identity per run** semantics. A move A → B → A within a single window produces no link operation. Across two published windows it produces two moves, delivered in order. This is not an audit log of every vendor event.

```mermaid
flowchart LR
    Vendor --> dlt --> Bronze[DuckLake source tables]
    Bronze -->|completed source window| dbt[Rust dbt v2]
    dbt --> Batch[Private operation batch]
    Batch --> Publish[Atomic publication]
    Publish --> Ledger[Operations + runs + publication cursor]
    Ledger --> Send[Rust sender] --> Graph
    Send --> Delivery[Delivery checkpoint]
```

## Ownership and storage

- **dlt** owns API access, cursors, normalization and source writes. Python is for collection, not dbt. A successful collection records a source boundary only after all required resources finish. Never interpret a partial pull, revoked access, or a missing page as deletion. Use explicit tombstones or reconciliation against a known complete enumeration.
- **DuckLake** stores data in S3 (the repository's MinIO for development). Use a dedicated `hash_integrations` database on the Graph PostgreSQL instance; keep the Graph database and credentials separate. Start with one catalog metadata schema and one object prefix per integration instance, scoped to a web and stable connection identity. Keep source, staging and ledger relations in the same catalog. Test catalog provisioning and pooling at scale before broad rollout. Names alone are not authorization: scope catalog roles and object credentials. Disable data inlining for integration data if all payloads must reside in S3.
- **Rust dbt v2 OSS** owns all transformation SQL, including joins, affected keys, property mapping and change classification. Run with in-memory DuckDB, an extension-capable external ADBC driver and DuckLake, PostgreSQL and S3 extensions. Pin compatible binaries and extensions across dlt, dbt and Rust. No Python dbt adapter or custom transformation interpreter.
- **Rust coordinator** records input bounds, runs the approved dbt artifact, publishes the batch and tracks recovery. Publication is fixed storage SQL, not vendor-specific logic. Do not mix direct PostgreSQL writes and DuckLake writes under an assumed distributed transaction.
- **Rust sender** keeps identity derivation, typed deserialization, Graph request construction, provenance, batching, conflict fallback and delivery reporting. Replace Delta reads with DuckDB queries against DuckLake. Never enumerate Parquet paths directly.

## Authoring and verification

Each integration owns its SQL, an output declaration, pinned source and ontology dependencies, and behavioral fixtures. Generate thin wrappers with literal `ref()` dependencies; the integration author does not handwrite the wire JSON, duplicate the sink schema or maintain a list of tables in Rust. Keep transformations in SQL, not YAML. Use ordinary typed intermediate models. Logical exports can be ephemeral; enforce the physical contract on the final table, not on ephemeral models.

Use a shared, versioned `hash_contracts` dbt package plus a CI verifier. The **sender-owned contract** defines column names, physical types, operations and row invariants. Generate dbt declarations and checks from it and require compatibility fixtures to pass the real Rust decoder. Add a new contract version for breaking changes; keep old readers until their batches are drained or explicitly migrated.

| Gate                    | What it establishes                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source generation       | Derive `source()` declarations and typed zero-row relations from pinned vendor `source.v1.yaml` resources with columns, using dlt's destination type mapper. Check consumed columns, keys, nullability and references. In CI, compare representative actual normalized loads with these declarations.                                                               |
| Offline `dbt check`     | Require supported export kinds, versions, mappings, materializations, endpoint models and test coverage. Compare declarations with the authoritative contracts, not only with themselves. Reject an empty export set. CI verifies the pinned package, mandatory check IDs, error severity and fresh passing results for the whole project.                          |
| Offline ontology checks | Resolve pinned inheritance with `OntologyTypeResolver` and separately verify every property, data, link and destination reference. Check required properties, duplicate mappings, allowed concrete data types, link direction and targets. Share Graph rules rather than approximate them permanently.                                                              |
| SQL binding             | Compile the DAG; use DuckDB `DESCRIBE` on compiled SQL in dependency order against isolated typed relations. Compare actual types **before** JSON serialization and again on the final projection. OSS `dbt-oss 2.0.15` can exit successfully without running requested strict analysis. Do not treat compilation alone as proof.                                   |
| Fixture tests           | Run native dbt unit tests, including deletion, null, reassignment, no-op, duplicate and retry cases. Supply zero-row upstream views visible to dbt connections. Decode fixtures with HASH Rust types and validate values against the resolved ontology. Compare incremental operations with the full before/after difference in both directions using `EXCEPT ALL`. |

Only metadata checks are necessarily warehouse-free. Use isolated PostgreSQL-backed DuckLake and MinIO for storage-backed CI, not tenant data or local database files. Test the exact artifact that will run, including generated SQL, dependencies and allowed runtime variables. Keep the approved artifact digest in each run.

Production still checks facts that depend on the actual data: completed input bounds, physical schema drift, row validity, conflicting identities, missing endpoints where required, and delivery outcomes. Keep reference full recomputations and fixture checks out of the production sync path.

## From source changes to operations

1. Serialize collection boundaries per instance. Record the last published source snapshot `P` and the next completed collection snapshot `T`. They are catalog-wide IDs, not upload counts. Ledger writes also advance catalog snapshots; they must not trigger collection. Use fresh run and attempt IDs, and pin the artifact, actor, namespace and input bounds before preparing.
2. Bootstrap from a complete snapshot at `T` as inserts. Subsequently use `ducklake_table_changes` over **`[P + 1, T]`**, both ends inclusive. Skip an empty interval. Use vendor keys, not DuckLake row IDs. Read prior and current context at `P` and `T`, never at an unpinned latest version. Preserve both sides of moves and deletes. Ignore unchanged business values and dlt bookkeeping columns.
3. For joins, explicitly derive affected output keys from all contributing sources. For example, an author rename affects that author's issues; a moved label affects both the old and new issues. Apply the same transformation to those keys at both bounds. If the affected set cannot be proven complete, use a full comparison for that model. A change to mappings, identity rules or ontology may require a deliberate backfill even without source changes.
4. Emit one net operation per identity across all exports. A changed link endpoint archives the old directed link and creates a new one. An archive must include its old identity even if the entity is absent from the new snapshot. Never derive deleted endpoints solely by joining current entity outputs.
5. Generate one `UNION ALL` model with explicit column projections and typed nulls. Use an ordinary contracted `table` materialization in a private attempt schema. No direct dbt append to published data. Isolate attempts, prevent mutation after validation, and pin the tested batch snapshot until publication completes.

## Proposed operation contract v1

One `operations_v1` table per integration instance. Keep the six existing operation names; create and update already have upsert fallbacks in the sender. Do not add a separate `upsert` operation. Source deletes map to Graph archives, not physical Graph deletion.

| Column                                                                       | DuckDB type | Rule                                                                                                                                                                                        |
| ---------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run_id`, `model_id`                                                         | `VARCHAR`   | Stable logical run and export IDs, not retry IDs or physical table names.                                                                                                                   |
| `seq`                                                                        | `BIGINT`    | Deterministic within the export, ordered by the full logical identity.                                                                                                                      |
| `op`                                                                         | `VARCHAR`   | `create_entity`, `update_entity`, `create_link`, `update_link`, `archive_link`, `archive_entity`.                                                                                           |
| `entity_type`                                                                | `VARCHAR`   | Versioned type URL for the entity or link.                                                                                                                                                  |
| `source_id`                                                                  | `VARCHAR`   | Nonempty for entities, null for links. Preserve key encoding exactly.                                                                                                                       |
| `left_entity_type`, `left_source_id`, `right_entity_type`, `right_source_id` | `VARCHAR`   | All four required for links, all null for entities. Endpoints are in the same integration namespace in v1.                                                                                  |
| `properties`                                                                 | `VARCHAR`   | JSON encoding of `PropertyObjectWithMetadata`, including the outer `value`. Full owned after-image for create/update so an update can fall back to creation. Archives carry `{"value":{}}`. |
| `remove_properties`                                                          | `VARCHAR[]` | Explicit, distinct top-level owned property base URLs removed on update. Empty otherwise. Disjoint from supplied properties. Omission alone never removes a field.                          |

Only `source_id` and the four endpoint columns are nullable. Use an empty list rather than null for no removals. Sequence numbers start at one. Project named columns explicitly on both write and read; never rely on positional `SELECT *` across different output shapes. Validate the following cases in the shared package and Rust conformance suite:

| Operation                        | Identity                                       | Properties                     | Removals                                 |
| -------------------------------- | ---------------------------------------------- | ------------------------------ | ---------------------------------------- |
| `create_entity`, `create_link`   | Entity key or both endpoints                   | Full owned values              | Empty                                    |
| `update_entity`, `update_link`   | Entity key or both endpoints                   | Full owned values after update | Previously owned keys explicitly removed |
| `archive_entity`, `archive_link` | Previous entity key or both previous endpoints | `{"value":{}}`                 | Empty                                    |

`(run_id, model_id, seq)` identifies a ledger row. Separately reject conflicting writes to the same derived Graph identity in one run. DuckLake does not enforce uniqueness. Use the existing UUIDv5 vectors for both entities and directed links. The current algorithm includes the versioned type URL; do not silently change namespaces, key encodings or type versions. Treat such changes as identity migrations. Parallel links of the same type between the same endpoints are not distinguished in v1.

## Publication, delivery and recovery

Use one active run per instance initially. Keep publication and delivery cursors separate, but do not pipeline new runs past an unresolved delivery in v1.

| Durable state                                   | Recovery action                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Input window assigned, no committed publication | Rebuild a fresh private attempt for the same run, bounds and artifact.                                                               |
| Commit outcome unknown                          | Look up `run_id` and verify the recorded bounds and digest. Resume a matching publication; stop on mismatch or a conflicting cursor. |
| Published, not delivered                        | Read the immutable ledger rows, even if staging has been removed. Do not rerun dbt.                                                  |
| Delivery interrupted                            | Resume the same generation. Replay unacknowledged writes, including when Graph may already have applied them.                        |
| Permanent refusal                               | Block the generation, record the affected identities and require repair or an audited disposition.                                   |
| Delivered                                       | No further Graph requests for this run. Allow the next window and retention processing.                                              |

Record a successful empty batch as a committed generation with zero rows and complete delivery without a Graph call. Never interpret a missing batch table, failed query, or unexpected row count as an empty batch.

- **Prepare:** dbt writes only private candidate rows. The coordinator requires the expected model and tests to succeed; a materialized table alone proves nothing. A retry may replace an unpublished attempt, never a published batch.
- **Publish:** in one DuckLake transaction, conditionally advance an existing per-instance cursor from the expected generation and `P` to the next generation and `T`. Require exactly one affected row. Append the pinned candidate by explicit columns to `operations_v1` and insert the committed run record, including generation, run ID, source bounds, contract version, artifact digest, actor, namespace, submission time and row counts. Commit all or none, including for a zero-operation run. On conflict or unknown commit outcome, reread the committed record before retrying. `NOT EXISTS` alone is not safe with concurrent writers.
- **Deliver:** a single leased sender reads published generations in order. Within a generation preserve the existing operation priority, then deterministic model/sequence/identity order. Do not sort operations from different generations together. Derive Graph IDs in Rust. Stream bounded batches; retain the sender's bulk and per-row fallbacks. Explicit removals use top-level property patches. Replay the same committed rows and provenance after interruption.
- **Checkpoint:** Graph and DuckLake are not one transaction. Assume at-least-once delivery, not exactly-once side effects. Advance delivery only on successful resolution. Persist permanent refusals for operator repair or explicit disposition; never silently lose them. This is stricter than the branch's completion behavior. Test repeated patches, archives, partial success and lost responses against the Graph before rollout.
- **Maintain:** reclaim abandoned attempts and published staging tables after verification. Retain all undelivered operations and the configured replay window. Compact ledger files through DuckLake. Protect active source windows and candidate snapshots from catalog-wide expiry. If a necessary source snapshot is gone, stop and reconcile against a trusted baseline; do not advance the cursor or infer mass deletions. Use DuckLake cleanup, never direct object deletion.

## Why one persistent ledger

Local experiments used the repository's PostgreSQL and MinIO services, Rust dbt OSS 2.0.15, and DuckLake. These are feasibility results, not production benchmarks.

- Three logical outputs (20,000 entities and 10,000 links) produced equivalent single-table and split layouts after explicit column alignment. The combined file was about 276 KiB versus 294 KiB combined for the split files. This synthetic create-only fixture did not exercise every proposed v1 field.
- A separate six-row dbt fixture exercised all six operation names through the proposed physical schema. A Rust reader using external DuckDB 2.0.1 decoded the `BIGINT` sequences, nullable identity fields, typed property objects and both empty and populated `VARCHAR[]` removal lists. This verified wire compatibility, not authorization to remove a particular property or acceptance by the Graph API.
- Appending three 30,000-row batches produced 90,000 distinct row keys. Local transactions took 30–61 ms each. The extra write buys bounded catalog growth, explicit replay retention and one reader schema. A table-per-run strategy avoids copying but creates 8,760 tables per year per hourly integration even with only one model.
- A manifest pointing to a replaced table failed immediately when its snapshot expired. Compaction preserved history; expiry did not. Immutable run tables survived expiry, but require independent lifecycle management. Keep them as a fallback if the publication copy becomes a measured bottleneck.
- Concurrent append with an existence check duplicated rows. Updating the same cursor in both transactions made one commit fail; rollback and retry tests showed no partial publication. Validate this across separate processes before release.
- The bundled DuckDB teardown failure also reproduced on 2.0.1 with the C++ `DEBUG` allocator and a released DuckLake extension. Building `libduckdb-sys` with `debug = false` selects `NDEBUG` and passed repeated [native reader checks](../../../../apps/hash-integrations/README.md#native-reader-check-without-graph). This is separate from catalog compatibility.

## Delivery plan and release gates

1. **Freeze the boundary.** Extract identity, operation, request and delivery code from the ledger branch. Specify v1 and add cross-language positive and negative fixtures, including explicit property removals and stable link IDs.
2. **Prove one vertical slice.** Provision a separate catalog database and MinIO prefix. Run an actual dlt load, Rust dbt build, transactionally published batch and Rust sender against a dedicated Graph. Reuse the aviation ontology and two-round fixtures. Assert Graph identities, links, properties, archives, provenance and replay. No production cutover before this passes.
3. **Package authoring and CI.** Generate source declarations, ontology dependencies, wrappers and checks. Port GitHub as a second integration exercising joins, incomplete pulls and source drift. Ensure every integration passes the same verifier without vendor credentials.
4. **Exercise operations.** Test concurrent processes, cancellation, crash recovery, snapshot expiry, empty runs, large batches, retention, tenant isolation and schema upgrades. Benchmark representative keys, payloads and fan-out. Verify date, numeric, nested and array serialization on the pinned stack.
5. **Cut over explicitly.** Compare old and new planned operations without double-writing the Graph. Establish a source baseline and delivery checkpoint, preserve identity mappings, and retain a rollback point. Remove custom preparation, Delta access and obsolete definitions only once parity and replay are proven.

## References

- [dbt checks](https://docs.getdbt.com/docs/build/checks), [DuckDB adapter](https://docs.getdbt.com/docs/local/connect-data-platform/duckdb-setup), [dlt DuckLake destination](https://dlthub.com/docs/dlt-ecosystem/destinations/ducklake)
- [DuckLake change feed](https://ducklake.select/docs/stable/duckdb/advanced_features/data_change_feed), [snapshot expiration](https://ducklake.select/docs/stable/duckdb/maintenance/expire_snapshots), [compaction](https://ducklake.select/docs/stable/duckdb/maintenance/merge_adjacent_files)
- [Current snapshot delivery](../../../../apps/hash-integrations/README.md), [identity algorithm](../dbt/graph/packages/hash_projection/macros/uuid.sql), [live delivery check](../../../../apps/hash-integrations/check-delivery.sh)
