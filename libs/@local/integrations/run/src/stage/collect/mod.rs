#[cfg(test)]
mod tests;

use error_stack::{Report, ResultExt as _};
use tokio::process::Command;

use super::{StageError, WorkError, command::execute, run_stage};
use crate::{
    run::{RunId, Stage},
    storage::Storage,
};

/// What dlt goes on from in the next run: the marker of its folder, and its cursors.
///
/// Its `_dlt_version` has to stay behind: with the earlier columns, dlt refuses a column that a
/// later source file adds.
const CURSORS: [&str; 2] = ["init", "_dlt_pipeline_state"];

/// Collects what changed at the vendor since the last completed run, with `command`.
///
/// The command finds dlt's cursors of that run in the folder `collect` of the folder it is given.
/// What it leaves in `collect` is stored with `run`.
///
/// # Errors
///
/// The errors of [`run_stage`].
pub async fn collect(
    storage: &Storage,
    run: RunId,
    command: Command,
) -> Result<(), Report<StageError>> {
    run_stage(
        storage,
        run,
        Stage::Collect,
        async |record, last_completed| {
            let directory = tempfile::tempdir().change_context(WorkError::LocalFile)?;
            let folder = directory.path().join("collect");
            if let Some(last) = last_completed {
                storage
                    .download(&place(last), &CURSORS, &folder)
                    .await
                    .change_context(WorkError::Storage)?;
            }
            execute(command, directory.path(), record).await?;
            storage
                .upload(&folder, &place(run))
                .await
                .change_context(WorkError::Storage)
        },
    )
    .await
}

/// Where the rows that `run` collected are, and dlt's cursors after it.
pub(super) fn place(run: RunId) -> String {
    format!("runs/{run}/collect")
}
