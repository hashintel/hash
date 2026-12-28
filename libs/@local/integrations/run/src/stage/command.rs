use std::process::ExitStatus;

use error_stack::{Report, ResultExt as _};
use tokio::{fs, process::Command};

use crate::{run::RunRecord, storage::Storage};

/// The exit code of a command that running it again cannot help.
const FAILED_FOR_GOOD: i32 = 65;

/// Reports why the command of a stage did not finish the stage.
#[derive(Debug, derive_more::Display, derive_more::Error)]
pub(super) enum CommandError {
    #[display("the files for the command could not be written")]
    Prepare,
    #[display("the command could not be started")]
    Start,
    #[display("the command ended with {status}")]
    Exited { status: ExitStatus },
    /// The command failed for good and gave this reason.
    #[display("{message}")]
    Failed { message: Box<str> },
}

/// Runs `command` until it ends.
pub(super) async fn execute(
    storage: &Storage,
    record: &RunRecord,
    mut command: Command,
) -> Result<(), Report<CommandError>> {
    let directory = tempfile::tempdir().change_context(CommandError::Prepare)?;
    let run_file = directory.path().join("run.json");
    let reason_file = directory.path().join("reason");
    let bytes = serde_json::to_vec_pretty(record).expect("a run record should serialize to JSON");
    fs::write(&run_file, bytes)
        .await
        .change_context(CommandError::Prepare)?;

    let status = command
        .env("HASH_STAGE_STORAGE_URI", storage.uri())
        .env("HASH_STAGE_RUN_FILE", &run_file)
        .env("HASH_STAGE_REASON_FILE", &reason_file)
        .kill_on_drop(true)
        .status()
        .await
        .change_context(CommandError::Start)?;
    match status.code() {
        Some(0) => Ok(()),
        Some(FAILED_FOR_GOOD) => {
            let reason = fs::read(&reason_file)
                .await
                .unwrap_or_else(|_| b"the command gave no reason".to_vec());
            let message = String::from_utf8_lossy(&reason).trim().into();
            Err(Report::new(CommandError::Failed { message }))
        }
        _ => Err(Report::new(CommandError::Exited { status })),
    }
}
