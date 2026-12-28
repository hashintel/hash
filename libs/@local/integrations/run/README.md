# HASH Integrations Run

Records the runs of an integration in S3 and runs their stages.

An integration connects a web to a vendor, such as one Linear workspace. Its ID is the UUID of the entity in the Graph that holds its settings. A web can have several integrations of one vendor. A run takes it through two stages: collect, which reads the vendor, and capture, which marks each row as created or edited.

## What is stored

```text
tenants/{web}/integrations/{vendor}/{integration}/
  current.json          the active run and the last completed run
  runs/{run}/run.json   what the run works with and which stages finished
```

Both files are written only if they are unchanged since they were read.

> [!WARNING]
> Only this crate may write these two files. A stage gets a copy of `run.json` to read, and must never write the one in the bucket. The exceptions are made by a person, to continue a run or to give it up.

`run.json` is what a run continues from:

- `input` is written by the start and stays the same: the run, the integration, when the run was asked for, and the version of the vendor's source file. What a tenant sets for an integration, such as its key or the tables it selected, is not part of a run.
- `finished` lists the stages that are done. A stage that is not in the list has to run, and a stage that is in it is not run again.
- `failure` is written when a stage fails for good, with the reason.

## A run

1. `start` creates the run. It is refused while another run of the integration is active.
2. `run_stage` runs the command of a stage, first for collect and then for capture.
3. `complete` ends the run after its last stage, so that the next one can start.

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

To give a run up instead, set `active` to `null` in `current.json` by hand. What the run collected and did not capture is then skipped, because dlt's cursors have already moved past it.

## What a stage is given

The command of a stage inherits the environment, and gets three variables:

| Variable                 | Holds                                                         |
| ------------------------ | ------------------------------------------------------------- |
| `HASH_STAGE_STORAGE_URI` | The address of the integration's place, as `s3://bucket/path` |
| `HASH_STAGE_RUN_FILE`    | The path of a copy of `run.json`, to read only                |
| `HASH_STAGE_REASON_FILE` | The path to write to why the stage failed for good            |

A stage reads and writes its data in the bucket itself. Its files are named by the run, so that the next stage finds them.

## What its exit means

| Exit code     | The stage                      | Recorded in `run.json`                                      |
| ------------- | ------------------------------ | ----------------------------------------------------------- |
| 0             | is done                        | the stage, in `finished`                                    |
| 65            | failed for good                | `failure`, with the text of the reason file if there is one |
| anything else | can succeed when it runs again | nothing                                                     |

Four rules for a stage follow from this:

- **It ends with 0 only when everything it wrote is in the bucket.** Nothing checks its files after that.
- **It can run again after it stopped at any point.** It has to account for what an earlier attempt left in the bucket.
- **Two attempts can run at the same time.** Nothing locks a stage, so an earlier attempt can still be running. They must not damage each other's files.
- **Its command is the program that does the work,** such as `.venv/bin/python collect.py`, and not a wrapper such as `uv run`. When the caller stops waiting, only the program it started is stopped.

The reason must not hold a credential.

## Settings

`Storage::s3` reads the region, the endpoint and the credentials from the `AWS_*` environment variables. For MinIO, set `AWS_ENDPOINT_URL` and `AWS_ALLOW_HTTP=true`.

## Tests

The storage tests start a MinIO container and need a running Docker daemon.

[`src/tests.rs`](src/tests.rs) has a table of what each call does in each state of a run. A new stage adds its states and a column to it. The other tests there take a run through its life while every access to the bucket fails in turn, and while two callers run at the same time.
