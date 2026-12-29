mod command;
#[cfg(test)]
pub(crate) mod tests;

use error_stack::Report;
use object_store::UpdateVersion;
use time::OffsetDateTime;
use tokio::process::Command;

use self::command::CommandError;
use crate::{
    run::{self, Failure, FinishedStage, RunError, RunId, RunRecord, Stage, current},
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
    /// The run is not the active run, or its state is not valid.
    #[display("the run cannot be worked on")]
    Refused,
}

/// Runs `command` as the `stage` of `run`, and records in `run.json` how it ended.
///
/// The README says what the command is given and what its exit code means. The command has to be
/// the program that does the work: a program which that one starts goes on when the caller stops
/// waiting.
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
    let Some((mut record, version)) = begin(storage, run, stage).await? else {
        return Ok(());
    };
    let started_at = OffsetDateTime::now_utc();
    let ended = command::execute(storage, &record, command).await;
    let ended_at = OffsetDateTime::now_utc();
    let result = match ended {
        Ok(()) => {
            let finished = FinishedStage {
                started_at,
                finished_at: ended_at,
            };
            record.stages.insert(stage, finished);
            Ok(())
        }
        Err(report) => {
            let CommandError::Failed { message } = report.current_context() else {
                return Err(report.change_context(StageError::Retryable));
            };
            record.failure = Some(Failure {
                stage,
                failed_at: ended_at,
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

/// Reads the record of `run` and its version, or returns `None` if `stage` has finished.
///
/// `current.json` is read first, so that a run which completes between the two reads shows its
/// stages as finished.
async fn begin(
    storage: &Storage,
    run: RunId,
    stage: Stage,
) -> Result<Option<(RunRecord, UpdateVersion)>, Report<StageError>> {
    let (current, _) = current::read(storage).await.map_err(from_run)?;
    let (record, version) = run::load(storage, run).await.map_err(from_run)?;
    if record.failure.is_some() {
        return Err(Report::new(StageError::Failed));
    }
    if record.has_finished(stage) {
        return Ok(None);
    }
    if current.active != Some(run) {
        return Err(from_run(Report::new(RunError::NotActive)));
    }
    if stage
        .before()
        .is_some_and(|before| !record.has_finished(before))
    {
        return Err(Report::new(StageError::NotReady));
    }
    Ok(Some((record, version)))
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
