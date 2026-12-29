pub(crate) mod current;
mod record;
mod start;
#[cfg(test)]
pub(crate) mod tests;

use error_stack::{Report, ResultExt as _};
use object_store::UpdateVersion;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub use self::{
    current::complete,
    record::{Failure, FinishedStage, Input, RunRecord, Stage},
    start::{StartInput, start},
};
use crate::storage::Storage;

/// Identifies one run of an integration.
#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    Hash,
    Serialize,
    Deserialize,
    derive_more::Display,
    derive_more::From,
)]
#[serde(transparent)]
pub struct RunId(Uuid);

impl RunId {
    /// A new run id, a UUID of version 7.
    #[expect(
        clippy::new_without_default,
        reason = "a run id is made for a new run, it has no default"
    )]
    #[must_use]
    pub fn new() -> Self {
        Self(Uuid::now_v7())
    }
}

/// Reports why a run could not be started or completed, or its state not be read or written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum RunError {
    #[display("the run has no `run.json`")]
    NotFound,
    #[display("the file is not a `run.json` or `current.json`")]
    Unreadable,
    #[display("the file changed since it was read")]
    Changed,
    #[display("another run of the integration is active: {active}")]
    RunActive { active: RunId },
    #[display("`current.json` names another run")]
    NotActive,
    #[display("the last stage of the run has not finished")]
    NotFinished,
    #[display("the bucket could not be read or written")]
    Storage,
}

impl RunError {
    /// Whether making the same call again can help. Every other error needs another call first, or
    /// a person.
    #[must_use]
    pub const fn is_retryable(self) -> bool {
        match self {
            Self::Changed | Self::Storage => true,
            Self::NotFound
            | Self::Unreadable
            | Self::RunActive { .. }
            | Self::NotActive
            | Self::NotFinished => false,
        }
    }
}

/// The key of the run's record.
fn run_file(run: RunId) -> String {
    format!("runs/{run}/run.json")
}

/// Reads the record of `run` and its version, which [`save`] compares before it writes.
pub(crate) async fn load(
    storage: &Storage,
    run: RunId,
) -> Result<(RunRecord, UpdateVersion), Report<RunError>> {
    let (bytes, version) = storage
        .read_versioned(&run_file(run))
        .await
        .change_context(RunError::Storage)?
        .ok_or_else(|| Report::new(RunError::NotFound))?;
    let record = serde_json::from_slice(&bytes).change_context(RunError::Unreadable)?;
    Ok((record, version))
}

/// Writes `record` to its `run.json` if the file still has the version `expected`, or creates
/// the file if `expected` is `None`. Otherwise it writes nothing and returns
/// [`RunError::Changed`].
pub(crate) async fn save(
    storage: &Storage,
    record: &RunRecord,
    expected: Option<UpdateVersion>,
) -> Result<(), Report<RunError>> {
    write(storage, &run_file(record.input.run), record, expected).await
}

/// Writes `state` as JSON to `key` under the rule of [`save`].
async fn write(
    storage: &Storage,
    key: &str,
    state: &(impl Serialize + Sync),
    expected: Option<UpdateVersion>,
) -> Result<(), Report<RunError>> {
    let bytes = serde_json::to_vec_pretty(state).expect("the state of a run should serialize");
    let written = storage
        .replace_if(key, expected, bytes.into())
        .await
        .change_context(RunError::Storage)?;
    if written {
        Ok(())
    } else {
        Err(Report::new(RunError::Changed))
    }
}
