# HASH Integrations Run

Records the runs of an integration in S3 and runs their stages.

An integration connects a web to a vendor, such as one Linear workspace. Its ID is the UUID of the entity in the Graph that holds its settings. A web can have several integrations of one vendor. A run takes it through two stages: collect, which reads the vendor, and capture, which adds the rows that changed to the integration's DuckLake.

## What is stored

```text
tenants/{web}/integrations/{vendor}/{integration}/
  current.json          the active run, the last completed run and the last number
  runs/{run}/run.json   what the run works with and which stages finished
  runs/{run}/collect/   the rows the run collected, and dlt's cursors after it
  lake/                 the DuckLake of the integration
```

`current.json` and `run.json` are written only if they are unchanged since they were read.

> [!WARNING]
> Only this crate may write these two files. A stage gets a copy of `run.json` to read, and must never write the one in the bucket. The exceptions are made by a person, to continue a run or to give it up.

`run.json` is what a run continues from:

- `input` is written by the start and stays the same: the run, its number, the integration, when the run was asked for, and the version of the vendor's source file. What a tenant sets for an integration, such as its key or the tables it selected, is not part of a run.
- `stages` has an entry for each stage that is done, with the times its last attempt started and finished. A stage without an entry has to run, and a stage with one is not run again.
- `failure` is written when a stage fails for good, with the time and the reason.

Runs are numbered from 1, and a run that starts later has a higher number. `current.json` keeps the last number, so a run that was given up keeps its own.

## A run

1. `start` creates the run. It is refused while another run of the integration is active.
2. Each stage does its work, first collect and then capture.
3. `complete` ends the run after its last stage, so that the next one can start.

`run_stage` is the same for every stage: it checks that the stage may run, does the work it is given, and records how that ended. What a stage does is in a module of its own below `stage`, such as `collect`. A new stage needs a place in `Stage::ALL`, such a module, and its line in `Runner::step`.

The crate does not retry by itself. Its errors tell the caller what helps:

| Error                                               | What helps                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `StageError::Retryable`, `RunError::is_retryable()` | The same call again. How often is up to the caller.                                                     |
| `StageError::Failed`                                | A person, as described below. The reason is in `run.json`.                                              |
| `StageError::NotReady`, `RunError::NotFinished`     | Running the stage that is missing.                                                                      |
| `RunError::RunActive`                               | Completing the active run first. If its caller is gone, any caller can continue it: the error names it. |
| `StageError::Refused`, any other `RunError`         | A person: the run is not the current one, or a file is broken.                                          |

Until the next run completes, every call can be repeated: a `start` that was interrupted goes on, and what is done stays as it is.

A run that failed for good stays active and blocks its integration. To continue it, remove `failure` from its `run.json` by hand and run the stage again.

To give a run up instead, set `active` to `null` in `current.json` by hand. The next run collects its rows again, because it starts from the cursors of the last completed run.

## One entry point

A caller that only orders the steps, such as a workflow engine, needs nothing but `Runner`:

```rust,ignore
let runner = Runner::new(bucket, sources, program, arguments);
for step in Step::all() {
    runner.step(&request, step).await?;
}
```

- **`Runner` holds what one machine has:** the bucket, the folder of the sources, and the program that collects.
- **`RunRequest` names the run:** the web, the vendor, the integration, the run's ID and the version of the source file. It is plain data, so it can be sent to another machine.
- **`Step::all()` is start, every stage in order, and complete.** A step that finished before does nothing, so every step can be done again.
- **`StepError` says what the caller can do:** `Retryable` means the same step again, `Stopped` means a person has to look. The table above says what helps for the error below it in the report.

## What a stage is given

A stage can run a command, as collect does. The command inherits the environment, and gets three variables:

| Variable                 | Holds                                              |
| ------------------------ | -------------------------------------------------- |
| `HASH_STAGE_FOLDER`      | The path of a local folder for the stage's files   |
| `HASH_STAGE_RUN_FILE`    | The path of a copy of `run.json`, to read only     |
| `HASH_STAGE_REASON_FILE` | The path to write to why the stage failed for good |

For `collect`, the folder `collect` in it holds dlt's cursors as the last completed run left them. After the command, everything in `collect` is stored with the run. Rows of earlier runs are not in it, so they are not stored again. The command is the [`collect` step of the sources](../sources/README.md#collecting-as-a-stage-of-a-run).

## What its exit means

| Exit code     | The stage                      | Recorded in `run.json`                                      |
| ------------- | ------------------------------ | ----------------------------------------------------------- |
| 0             | is done                        | the stage, in `stages`                                      |
| 65            | failed for good                | `failure`, with the text of the reason file if there is one |
| anything else | can succeed when it runs again | nothing                                                     |

Four rules for a stage follow from this:

- **It ends with 0 only when everything it wrote is complete.** Nothing checks its files after that.
- **It can run again after it stopped at any point.** An upload that stopped halfway leaves its files, so capture can find a row twice.
- **Its caller runs one attempt at a time.** Nothing locks a stage. If a second attempt to collect ends after capture started, its rows can be missed.
- **Its command is the program that does the work,** such as `.venv/bin/python collect.py`, and not a wrapper such as `uv run`. When the caller stops waiting, only the program it started is stopped.

The reason must not hold a credential.

## Capture

`capture` reads the Parquet files that the run collected, `runs/{run}/collect/{table}/`, and adds a version to `history` for each row that changed. It is given the source file of the version that the run collected with.

| The row                                    | Added as                    |
| ------------------------------------------ | --------------------------- |
| Not held, or held as deleted               | `create`                    |
| Held with another hash                     | `update`                    |
| Held with the same hash                    | nothing                     |
| Reported as deleted by the vendor, if held | `delete`, with only the key |

- **Rows are told apart by the `primary_key` of the source file.**
- **A run adds at most one version of a row.** A key can arrive more than once in a run: the row was collected twice, or it changed while the run collected. Then only the last row of the last file counts. The states in between are not stored, so `history` holds the state of a row per run and not every edit. dlt names a file after the time of its load, so the last file is the latest. Within a file, the last row is the latest only if the vendor returns its rows in that order.
- **The hash covers the columns that are not empty,** each with its name, in the order of the names. A new column that is empty leaves the hash of a row as it was. A time is hashed as its count of microseconds, so the time zone of the connection does not change it. The same JSON with its keys in another order gives another hash.
- **A vendor reports a deleted row with a column of its own,** which the source file marks with `hard_delete`. Capture reads that column from the files. It is not a column of the lake.
- **All tables are written together, or none.** A capture that runs again for the same run adds nothing.

A row that is missing from a list which was read in full gets no `delete`: nothing reports it.

## The lake

> [!NOTE]
> This is a first version to test the stages with. Search the code for `TEMPORARY` to find what is to be replaced.

Each integration has a DuckLake of its own. For each table of the vendor's source file, such as `issues`, it has:

- **`history.issues`, a table with every version of every row.** A change adds a row, and no row is updated or removed.
- **`bronze.issues`, a view of the latest version of each row,** without the rows that were deleted.

The table has the columns of the source file, without the one that marks a row as deleted, and three more:

| Column       | Holds                                                                         |
| ------------ | ----------------------------------------------------------------------------- |
| `_run`       | The number of the run that wrote the version                                  |
| `_operation` | `create`, `update` or `delete`                                                |
| `_hash`      | A hash of the row's values, to tell whether a row changed. `NULL` in a delete |

The source file's `primary_key` tells rows apart. It can be one column, such as `id`, or several that count together, such as `issue_id` and `label_id`. A run writes at most one version of a row. DuckLake does not enforce keys, so whoever writes has to keep to that. The rows as they were after a run are the latest ones up to its number:

```sql
SELECT * FROM (
    SELECT * FROM history.issues WHERE _run <= 12
    QUALIFY row_number() OVER (PARTITION BY id ORDER BY _run DESC) = 1
) WHERE _operation <> 'delete'
```

```rust,ignore
let mut lake = Lake::open(&storage).await?;
lake.create_tables(&SourceFile::parse(&yaml)?)?;
lake.save(&storage).await?;
```

- `open` fetches the catalog file, `graph.ducklake`, or makes an empty lake. The catalog is a file only until it is kept in Postgres. DuckDB reads and writes the data files in the bucket itself.
- `create_tables` adds the tables and views that are missing. A table that exists is left as it is.
- `save` writes the catalog back, only if it is unchanged since `open`. Data files that no saved catalog names are not part of the lake. They stay in the bucket.

## Settings

`Storage::s3` reads the region, the endpoint and the credentials from the `AWS_*` environment variables. DuckDB reads the same variables itself, and needs an access key: `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. The role of an ECS task does not work for it.

MinIO needs its address twice, because DuckDB has variables of its own for it:

```sh
AWS_ENDPOINT_URL=http://localhost:9000
AWS_ALLOW_HTTP=true
DUCKDB_S3_ENDPOINT=localhost:9000
DUCKDB_S3_USE_SSL=false
```

## Tests

The tests of the storage and the lake start a MinIO container and need a running Docker daemon. The lake downloads DuckDB's extensions for DuckLake and S3 once per machine, which needs the network.

[`src/tests.rs`](src/tests.rs) has a table of what each call does in each state of a run. A new stage adds its states and a column to it. The other tests there take a run through its life while every access to the bucket fails in turn, and while two callers run at the same time.
