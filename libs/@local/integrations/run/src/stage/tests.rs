use core::time::Duration;

use pretty_assertions::assert_eq;
use rstest::rstest;
use tokio::{process::Command, time};

use super::{StageError, run_stage};
use crate::{
    run::{self, RunId, RunRecord, Stage},
    storage::Storage,
    testing::{error_of, memory, started},
};

pub(crate) const FINISH: &str = "exit 0";
pub(crate) const FAIL: &str = r#"echo 'the key was revoked' > "$HASH_STAGE_REASON_FILE"; exit 65"#;

/// A stand-in for the command of a stage.
pub(crate) fn shell(script: &str) -> Command {
    let mut command = Command::new("sh");
    command.args(["-c", script]);
    command
}

async fn record(storage: &Storage, run: RunId) -> RunRecord {
    let (record, _) = run::load(storage, run).await.expect("should load run.json");
    record
}

/// A person continues a run that failed for good by removing the failure, at the stage that failed.
#[rstest]
#[case::first_stage(Stage::Collect, FAIL, "the key was revoked")]
#[case::last_stage(Stage::Capture, "exit 65", "the command gave no reason")]
#[tokio::test]
async fn failed_run(#[case] stage: Stage, #[case] script: &str, #[case] reason: &str) {
    let storage = memory();
    let run = RunId::new();
    started(&storage, run).await;
    if let Some(before) = stage.before() {
        run_stage(&storage, run, before, shell(FINISH))
            .await
            .expect("should finish the stage before");
    }

    assert_eq!(
        error_of(run_stage(&storage, run, stage, shell(script)).await),
        StageError::Failed
    );
    let (mut failed, version) = run::load(&storage, run)
        .await
        .expect("should load run.json");
    let failure = failed.failure.take().expect("should record the failure");
    assert_eq!((failure.stage, &*failure.message), (stage, reason));

    run::save(&storage, &failed, Some(version))
        .await
        .expect("should remove the failure");
    run_stage(&storage, run, stage, shell(FINISH))
        .await
        .expect("the run should continue at the stage that failed");
}

/// A stage that did not finish is run again, in the same run. What finished before stays finished.
#[rstest]
#[tokio::test]
async fn retry(
    #[values(Stage::Collect, Stage::Capture)] stage: Stage,
    #[values("exit 2", "kill -9 $$")] script: &str,
) {
    let storage = memory();
    let run = RunId::new();
    started(&storage, run).await;
    if let Some(before) = stage.before() {
        run_stage(&storage, run, before, shell(FINISH))
            .await
            .expect("should finish the stage before");
    }
    let mut expected = record(&storage, run).await;

    for _ in 0..3 {
        assert_eq!(
            error_of(run_stage(&storage, run, stage, shell(script)).await),
            StageError::Retryable
        );
        assert_eq!(record(&storage, run).await, expected);
    }
    run_stage(&storage, run, stage, shell(FINISH))
        .await
        .expect("a later attempt should finish the stage");
    let recorded = record(&storage, run).await;
    let finished = recorded.stages[&stage];
    assert!(finished.started_at <= finished.finished_at);
    expected.stages.insert(stage, finished);
    assert_eq!(recorded, expected);
}

/// Of two attempts at the same time, the first to end is recorded. The other can only say that
/// running the stage again helps, although its command failed for good.
#[tokio::test]
async fn slower_attempt_failed() {
    let storage = memory();
    let run = RunId::new();
    started(&storage, run).await;

    let (first, second) = tokio::join!(
        run_stage(&storage, run, Stage::Collect, shell(FINISH)),
        run_stage(
            &storage,
            run,
            Stage::Collect,
            shell(&format!("sleep 0.3; {FAIL}"))
        ),
    );
    first.expect("the first attempt should finish the stage");
    assert_eq!(error_of(second), StageError::Retryable);
    assert_eq!(record(&storage, run).await.failure, None);
}

/// Only the active run may start a command, also when a stage of the last completed run is not
/// finished, such as one that was added after the run.
#[tokio::test]
async fn last_completed_run_unfinished_stage() {
    let storage = memory();
    let run = RunId::new();
    started(&storage, run).await;
    for stage in [Stage::Collect, Stage::Capture] {
        run_stage(&storage, run, stage, shell(FINISH))
            .await
            .expect("should finish the stage");
    }
    run::complete(&storage, run)
        .await
        .expect("should complete the run");
    let (mut unfinished, version) = run::load(&storage, run)
        .await
        .expect("should load run.json");
    unfinished.stages.remove(&Stage::Capture);
    run::save(&storage, &unfinished, Some(version))
        .await
        .expect("should save run.json");

    assert_eq!(
        error_of(run_stage(&storage, run, Stage::Capture, shell(FINISH)).await),
        StageError::Refused
    );
}

#[tokio::test]
async fn command_environment() {
    let storage = memory();
    let run = RunId::new();
    started(&storage, run).await;
    let directory = tempfile::tempdir().expect("should create a directory");

    let mut command = shell(
        r#"cp "$HASH_STAGE_RUN_FILE" run.json; printf %s "$HASH_STAGE_STORAGE_URI" > uri; exit 1"#,
    );
    command.current_dir(&directory);
    assert_eq!(
        error_of(run_stage(&storage, run, Stage::Collect, command).await),
        StageError::Retryable
    );

    let read = |name| std::fs::read(directory.path().join(name)).expect("should read the file");
    assert_eq!(read("uri"), storage.uri().as_bytes());
    assert_eq!(
        serde_json::from_slice::<RunRecord>(&read("run.json")).expect("should be a run record"),
        record(&storage, run).await
    );
}

/// A caller that gives up stops the program it started. Programs which that one started go on.
#[tokio::test]
async fn command_stopped_with_caller() {
    let storage = memory();
    let run = RunId::new();
    started(&storage, run).await;
    let directory = tempfile::tempdir().expect("should create a directory");

    let mut command = shell("touch started; sleep 0.4; touch finished");
    command.current_dir(&directory);
    let stage = run_stage(&storage, run, Stage::Collect, command);
    let _elapsed = time::timeout(Duration::from_millis(200), stage)
        .await
        .expect_err("the command should take longer than its caller waits");
    time::sleep(Duration::from_millis(400)).await;

    assert!(directory.path().join("started").exists());
    assert!(!directory.path().join("finished").exists());
}
