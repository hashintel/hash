#[cfg(test)]
mod tests;

use error_stack::{Report, ResultExt as _};

use super::{StageError, WorkError, collect::place, run_stage};
use crate::{
    lake::{Lake, LakeError, SourceFile},
    run::{RunId, Stage},
    storage::Storage,
};

/// Adds the rows that `run` collected to the lake of the integration, each as a new version with
/// the number of the run.
///
/// A row the lake does not hold is a `create`, one it holds with other values an `update`, and one
/// the vendor reports as deleted a `delete`. A row it holds with the same values adds nothing.
///
/// `source` has to be the source file of the version that the run collected with.
///
/// # Errors
///
/// The errors of [`run_stage`].
pub async fn capture(
    storage: &Storage,
    run: RunId,
    source: &SourceFile,
) -> Result<(), Report<StageError>> {
    capture_with(storage, run, source, Lake::open).await
}

/// Captures into the lake that `open` returns.
async fn capture_with(
    storage: &Storage,
    run: RunId,
    source: &SourceFile,
    open: impl AsyncFnOnce(&Storage) -> Result<Lake, Report<LakeError>>,
) -> Result<(), Report<StageError>> {
    run_stage(storage, run, Stage::Capture, async |record, _| {
        let mut lake = open(storage).await.change_context(WorkError::Lake)?;
        lake.create_tables(source).change_context(WorkError::Lake)?;
        let collected = format!("{}/{}", storage.uri(), place(run));
        lake.capture(source, &collected, record.input.number)
            .change_context(WorkError::Lake)?;
        lake.save(storage).await.change_context(WorkError::Lake)
    })
    .await
}
