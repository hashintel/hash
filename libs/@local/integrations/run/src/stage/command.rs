use std::path::Path;

use error_stack::{Report, ResultExt as _};
use tokio::{fs, process::Command};

use super::WorkError;
use crate::run::RunRecord;

/// The exit code of a command that running it again cannot help.
const FAILED_FOR_GOOD: i32 = 65;

/// Runs `command` until it ends, with `folder` as the place for its files.
///
/// The README says what the command is given and what its exit code means. The command has to be
/// the program that does the work: a program which that one starts goes on when the caller stops
/// waiting.
pub(crate) async fn execute(
    mut command: Command,
    folder: &Path,
    record: &RunRecord,
) -> Result<(), Report<WorkError>> {
    let directory = tempfile::tempdir().change_context(WorkError::LocalFile)?;
    let run_file = directory.path().join("run.json");
    let reason_file = directory.path().join("reason");
    let bytes = serde_json::to_vec_pretty(record).expect("a run record should serialize to JSON");
    fs::write(&run_file, bytes)
        .await
        .change_context(WorkError::LocalFile)?;

    let status = command
        .env("HASH_STAGE_FOLDER", folder)
        .env("HASH_STAGE_RUN_FILE", &run_file)
        .env("HASH_STAGE_REASON_FILE", &reason_file)
        .kill_on_drop(true)
        .status()
        .await
        .change_context(WorkError::Start)?;
    match status.code() {
        Some(0) => Ok(()),
        Some(FAILED_FOR_GOOD) => {
            let reason = fs::read(&reason_file)
                .await
                .unwrap_or_else(|_| b"the command gave no reason".to_vec());
            let message = String::from_utf8_lossy(&reason).trim().into();
            Err(Report::new(WorkError::Failed { message }))
        }
        _ => Err(Report::new(WorkError::Exited { status })),
    }
}
