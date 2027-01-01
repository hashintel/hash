use error_stack::{Report, ResultExt as _};
use object_store::UpdateVersion;
use serde::{Deserialize, Serialize};

use super::{RunError, RunId, Stage, load, write};
use crate::storage::Storage;

pub(super) const CURRENT_FILE: &str = "current.json";

/// Which run of the integration is active, and which was the last to complete, stored as
/// `current.json`.
///
/// A new run starts only when no run is active. A field the file does not know makes it
/// unreadable, so that a mistake in an edit by hand does not free the integration.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Current {
    pub active: Option<RunId>,
    pub last_completed: Option<RunId>,
    /// The number of the run that started last, also if it was given up.
    pub last_number: u32,
}

/// Reads `current.json` and its version. A missing file is an integration without runs.
pub(crate) async fn read(
    storage: &Storage,
) -> Result<(Current, Option<UpdateVersion>), Report<RunError>> {
    let Some((bytes, version)) = storage
        .read_versioned(CURRENT_FILE)
        .await
        .change_context(RunError::Storage)?
    else {
        return Ok((Current::default(), None));
    };
    let current = serde_json::from_slice(&bytes).change_context(RunError::Unreadable)?;
    Ok((current, Some(version)))
}

/// Completes `run`: names it as the last completed run, so that the integration has no active run
/// and the next one can start.
///
/// Does nothing if an earlier call already completed `run`.
///
/// # Errors
///
/// - [`RunError::NotActive`] if `current.json` names `run` neither as active nor as the last
///   completed run
/// - [`RunError::NotFinished`] if the last stage of the run has not finished
/// - [`RunError::Changed`] if `current.json` changed since it was read
/// - [`RunError::NotFound`] if the run has no `run.json`
/// - [`RunError::Unreadable`] if `current.json` or `run.json` is not valid
/// - [`RunError::Storage`] if the bucket cannot be read or written
pub async fn complete(storage: &Storage, run: RunId) -> Result<(), Report<RunError>> {
    let (current, version) = read(storage).await?;
    if current.last_completed == Some(run) {
        return Ok(());
    }
    if current.active != Some(run) {
        return Err(Report::new(RunError::NotActive));
    }
    let (record, _) = load(storage, run).await?;
    if !record.has_finished(Stage::LAST) {
        return Err(Report::new(RunError::NotFinished));
    }
    let completed = Current {
        active: None,
        last_completed: Some(run),
        ..current
    };
    write(storage, CURRENT_FILE, &completed, version).await
}
