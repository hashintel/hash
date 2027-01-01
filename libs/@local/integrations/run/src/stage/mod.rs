mod capture;
mod collect;
pub(crate) mod command;
#[cfg(test)]
pub(crate) mod tests;

use std::process::ExitStatus;

use error_stack::Report;
use object_store::UpdateVersion;
use time::OffsetDateTime;

pub use self::{capture::capture, collect::collect};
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

/// Reports why the work of a stage did not end well.
///
/// Every error but [`WorkError::Failed`] means that running the stage again can help.
#[derive(Debug, Clone, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum WorkError {
    #[display("the bucket could not be read or written")]
    Storage,
    #[display("a local file could not be read or written")]
    LocalFile,
    #[display("the lake could not be read or changed")]
    Lake,
    #[display("the command could not be started")]
    Start,
    #[display("the command ended with {status}")]
    Exited { status: ExitStatus },
    /// Running the stage again cannot help, for this reason.
    #[display("{message}")]
    Failed { message: Box<str> },
}

/// Does `work` as the `stage` of `run`, and records in `run.json` how it ended.
///
/// `work` is given the record of the run and the last completed run. A stage that finished before
/// is left as it is, and its work is not done again.
///
/// # Errors
///
/// - [`StageError::Retryable`] if the work ended with any error but [`WorkError::Failed`],
///   `run.json` cannot be read or written, or another attempt recorded its result first
/// - [`StageError::Failed`] if the work failed for good, or the run failed before
/// - [`StageError::NotReady`] if the stage before `stage` has not finished
/// - [`StageError::Refused`] if the run cannot be worked on
pub async fn run_stage(
    storage: &Storage,
    run: RunId,
    stage: Stage,
    work: impl AsyncFnOnce(&RunRecord, Option<RunId>) -> Result<(), Report<WorkError>>,
) -> Result<(), Report<StageError>> {
    let Some((mut record, version, last_completed)) = begin(storage, run, stage).await? else {
        return Ok(());
    };
    let started_at = OffsetDateTime::now_utc();
    let ended = work(&record, last_completed).await;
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
            let WorkError::Failed { message } = report.current_context() else {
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

/// Reads the record of `run`, its version and the last completed run, or returns `None` if `stage`
/// has finished.
///
/// `current.json` is read first, so that a run which completes between the two reads shows its
/// stages as finished.
async fn begin(
    storage: &Storage,
    run: RunId,
    stage: Stage,
) -> Result<Option<(RunRecord, UpdateVersion, Option<RunId>)>, Report<StageError>> {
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
    Ok(Some((record, version, current.last_completed)))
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
