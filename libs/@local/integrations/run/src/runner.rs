//! The entry point for a caller that takes a run through its steps, such as a workflow engine.

use core::iter;
use std::path::PathBuf;

use error_stack::{Report, ResultExt as _};
use serde::{Deserialize, Serialize};
use time::OffsetDateTime;
use tokio::{fs, process::Command};
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};

use crate::{
    lake::SourceFile,
    run::{RunError, RunId, Stage, StartInput, complete, start},
    stage::{StageError, capture, collect},
    storage::{Integration, Storage},
};

/// Reports how a step ended that did not finish, and with that what the caller can do.
///
/// The report holds the error of the call that the step made.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum StepError {
    #[display("the step did not finish, and doing it again can help")]
    Retryable,
    /// The README says what a person does for each error below this one in the report.
    #[display("the step cannot finish until a person has looked at the run")]
    Stopped,
}

/// One step of a run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, derive_more::Display)]
#[serde(rename_all = "snake_case")]
pub enum Step {
    /// Creates the run, or goes on with it if it was created before.
    #[display("start")]
    Start,
    #[display("{_0}")]
    Stage(Stage),
    /// Ends the run, so that the next one can start.
    #[display("complete")]
    Complete,
}

impl Step {
    /// Every step of a run, in the order a caller does them.
    pub fn all() -> impl Iterator<Item = Self> {
        iter::once(Self::Start)
            .chain(Stage::ALL.map(Self::Stage))
            .chain(iter::once(Self::Complete))
    }
}

/// Names the run to work on. Whoever asks for a run makes `id` once, with [`RunId::new`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunRequest {
    pub web: WebId,
    pub vendor: String,
    /// The ID of the integration.
    pub integration: EntityUuid,
    pub id: RunId,
    /// The version of the vendor's source file to collect with.
    pub source_version: u32,
}

/// Does the steps of runs with what one machine has: the bucket, the sources and the program that
/// collects.
#[derive(Debug, Clone)]
pub struct Runner {
    bucket: String,
    sources: PathBuf,
    program: String,
    arguments: Vec<String>,
}

impl Runner {
    /// A runner for the runs of every integration in `bucket`, an `s3://bucket/prefix` URI.
    ///
    /// `sources` is the folder of the sources, which holds the source files of every vendor.
    /// `program` with `arguments` collects a vendor, and is started in that folder.
    #[must_use]
    pub const fn new(
        bucket: String,
        sources: PathBuf,
        program: String,
        arguments: Vec<String>,
    ) -> Self {
        Self {
            bucket,
            sources,
            program,
            arguments,
        }
    }

    /// Does `step` of the run that `run` names.
    ///
    /// A step that finished before does nothing, so a caller can do every step again.
    ///
    /// # Errors
    ///
    /// - [`StepError::Retryable`] if doing the step again can help
    /// - [`StepError::Stopped`] if it cannot: the request is not valid, a stage failed for good,
    ///   another run of the integration is active, or the step before has not finished
    pub async fn step(&self, run: &RunRequest, step: Step) -> Result<(), Report<StepError>> {
        let integration = Integration::new(run.web, run.vendor.as_str(), run.integration)
            .change_context(StepError::Stopped)?;
        let storage = Storage::s3(&self.bucket, integration).change_context(StepError::Stopped)?;
        match step {
            Step::Start => {
                let input = StartInput {
                    run: run.id,
                    submitted_at: OffsetDateTime::now_utc(),
                    source_version: run.source_version,
                };
                start(&storage, input).await.map_err(of_run)
            }
            Step::Stage(Stage::Collect) => {
                let mut command = Command::new(&self.program);
                command.args(&self.arguments).current_dir(&self.sources);
                collect(&storage, run.id, command).await.map_err(of_stage)
            }
            Step::Stage(Stage::Capture) => {
                let source = self.source_file(run).await?;
                capture(&storage, run.id, &source).await.map_err(of_stage)
            }
            Step::Complete => complete(&storage, run.id).await.map_err(of_run),
        }
    }

    /// The source file of the vendor and the version that `run` names.
    async fn source_file(&self, run: &RunRequest) -> Result<SourceFile, Report<StepError>> {
        let path = self
            .sources
            .join("vendors")
            .join(&run.vendor)
            .join(format!("source.v{}.yaml", run.source_version));
        let yaml = fs::read_to_string(path)
            .await
            .change_context(StepError::Stopped)?;
        SourceFile::parse(&yaml).change_context(StepError::Stopped)
    }
}

/// What an error of the state of a run means for the caller.
fn of_run(report: Report<RunError>) -> Report<StepError> {
    let context = if report.current_context().is_retryable() {
        StepError::Retryable
    } else {
        StepError::Stopped
    };
    report.change_context(context)
}

/// What an error of a stage means for the caller.
fn of_stage(report: Report<StageError>) -> Report<StepError> {
    let context = match report.current_context() {
        StageError::Retryable => StepError::Retryable,
        StageError::Failed | StageError::NotReady | StageError::Refused => StepError::Stopped,
    };
    report.change_context(context)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_are_start_then_every_stage_then_complete() {
        let steps: Vec<_> = Step::all()
            .map(|step| serde_json::to_string(&step).expect("a step should serialize"))
            .collect();

        assert_eq!(
            steps,
            [
                r#""start""#,
                r#"{"stage":"collect"}"#,
                r#"{"stage":"capture"}"#,
                r#""complete""#,
            ]
        );
    }
}
