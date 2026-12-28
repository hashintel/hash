mod command;
#[cfg(test)]
pub(crate) mod tests;

use error_stack::Report;
use object_store::UpdateVersion;
use tokio::process::Command;

use self::command::CommandError;
use crate::{
    run::{self, Failure, RunError, RunId, RunRecord, Stage, current},
    storage::Storage,
};

/// Reports why a stage did not finish, and with that what the caller can do.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum StageError {
    #[display("the stage stopped, and running it again can help")]
    Retryable,
    /// The `failure` in `run.json` holds the reason. The run stays active until it is removed.
    #[display("the stage failed for good")]
    Failed,
    #[display("the stage before this one has not finished")]
    NotReady,
    /// The run is not the active or the last completed run, or its state is not valid.
    #[display("the run cannot be worked on")]
    Refused,
}

/// Runs `command` as the `stage` of `run`, and records in `run.json` how it ended.
///
/// The command inherits the environment, and gets three variables:
///
/// - `HASH_STAGE_STORAGE_URI`: the address of the integration's place in the bucket
/// - `HASH_STAGE_RUN_FILE`: a copy of the run's `run.json`, to read only. The command must never
///   write the `run.json` in the bucket.
/// - `HASH_STAGE_REASON_FILE`: where to write why the stage failed for good
///
/// Its exit code says how the stage ended:
///
/// - 0: the stage is done, and everything it wrote is in the bucket.
/// - 65: the stage failed for good. The reason file can say why, as text.
/// - anything else, or a signal: running the stage again can help.
///
/// A stage that finished before is left as it is, and its command does not run.
///
/// # Errors
///
/// - [`StageError::Retryable`] if the command ended in any other way than done or failed for good,
///   the bucket cannot be read or written, or another attempt recorded its result first
/// - [`StageError::Failed`] if the command failed for good, or the run failed before
/// - [`StageError::NotReady`] if the stage before `stage` has not finished
/// - [`StageError::Refused`] if the run cannot be worked on
pub async fn run_stage(
    storage: &Storage,
    run: RunId,
    stage: Stage,
    command: Command,
) -> Result<(), Report<StageError>> {
    let (mut record, version) = begin(storage, run, stage).await?;
    if record.has_finished(stage) {
        return Ok(());
    }
    let result = match command::execute(storage, &record, command).await {
        Ok(()) => {
            record.finished.push(stage);
            Ok(())
        }
        Err(report) => {
            let CommandError::Failed { message } = report.current_context() else {
                return Err(report.change_context(StageError::Retryable));
            };
            record.failure = Some(Failure {
                stage,
                message: message.clone(),
            });
            Err(report.change_context(StageError::Failed))
        }
    };
    run::save(storage, &record, Some(version))
        .await
        .map_err(from_run)?;
    result
}

/// Reads the record of `run` and its version, if `stage` may work on it.
async fn begin(
    storage: &Storage,
    run: RunId,
    stage: Stage,
) -> Result<(RunRecord, UpdateVersion), Report<StageError>> {
    let (record, version) = run::load(storage, run).await.map_err(from_run)?;
    let (current, _) = current::read(storage).await.map_err(from_run)?;
    if current.active != Some(run) && current.last_completed != Some(run) {
        return Err(from_run(Report::new(RunError::NotActive)));
    }
    if record.failure.is_some() {
        return Err(Report::new(StageError::Failed));
    }
    if stage
        .before()
        .is_some_and(|before| !record.has_finished(before))
    {
        return Err(Report::new(StageError::NotReady));
    }
    Ok((record, version))
}

/// What an error reading or writing the state of the run means for a stage.
fn from_run(report: Report<RunError>) -> Report<StageError> {
    let context = if report.current_context().is_retryable() {
        StageError::Retryable
    } else {
        StageError::Refused
    };
    report.change_context(context)
}
