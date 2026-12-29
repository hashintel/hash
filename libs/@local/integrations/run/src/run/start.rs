use error_stack::Report;
use time::OffsetDateTime;

use super::{
    Input, RunError, RunId, RunRecord,
    current::{self, CURRENT_FILE, Current},
    load, save, write,
};
use crate::storage::Storage;

/// What a run is started with.
#[derive(Debug, Clone)]
pub struct StartInput {
    /// The id of the run, which the caller makes with [`RunId::new`] once per run.
    pub run: RunId,
    /// When the run was asked for.
    pub submitted_at: OffsetDateTime,
    /// The version of the vendor's source file to collect with.
    pub source_version: u32,
}

/// Starts the run `input.run` of the integration that `storage` belongs to.
///
/// Writes the run's `run.json` and names the run as active in `current.json`. A run starts only
/// when no other run of the integration is active. A run that failed for good stays active.
///
/// Starting a run again is safe: it finishes a start that was interrupted, and does nothing to a
/// run that was already started. A caller whose start failed starts the same run again.
///
/// # Errors
///
/// - [`RunError::RunActive`] if another run of the integration is active. Nothing is written.
/// - [`RunError::Changed`] if `current.json` or `run.json` changed since it was read. Starting the
///   same run again can succeed.
/// - [`RunError::Unreadable`] if `current.json` is not valid. It has to be fixed by hand.
/// - [`RunError::Storage`] if the bucket cannot be read or written. Starting the same run again can
///   succeed.
pub async fn start(storage: &Storage, input: StartInput) -> Result<(), Report<RunError>> {
    let run = input.run;
    let (current, version) = current::read(storage).await?;
    // An earlier start of this run can have got through although its caller saw an error, and the
    // run can have completed since.
    if current.active == Some(run) || current.last_completed == Some(run) {
        return Ok(());
    }
    if let Some(active) = current.active {
        return Err(Report::new(RunError::RunActive { active }));
    }

    // `run.json` is written before the run becomes active, so that every stage of an active run
    // finds its record.
    let number = current.last_number + 1;
    let record = RunRecord::new(Input {
        run,
        number,
        integration: storage.integration().clone(),
        submitted_at: input.submitted_at,
        source_version: input.source_version,
    });
    match save(storage, &record, None).await {
        // The file is there from an earlier start of this run. If no stage recorded anything, that
        // start can have stopped before it activated the run, and this one goes on. Otherwise the
        // run was active before: making it active again would put it after runs that came later.
        Err(report) if *report.current_context() == RunError::Changed => {
            let (mut earlier, version) = load(storage, run).await?;
            if !earlier.is_new() {
                return Ok(());
            }
            // Another run can have started since, with the number that this one was given then.
            if earlier.input.number != number {
                earlier.input.number = number;
                save(storage, &earlier, Some(version)).await?;
            }
        }
        result => result?,
    }
    // If another start wrote `current.json` since it was read above, this one is refused.
    let activated = Current {
        active: Some(run),
        last_number: number,
        ..current
    };
    write(storage, CURRENT_FILE, &activated, version).await
}
