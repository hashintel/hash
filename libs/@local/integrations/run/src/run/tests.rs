use pretty_assertions::assert_eq;
use rstest::rstest;
use tokio::process::Command;
use uuid::Uuid;

use super::{
    Failure, RunError, RunId, RunRecord, Stage, complete,
    current::{self, CURRENT_FILE, Current},
    load, run_file, save,
};
use crate::{
    stage::{StageError, run_stage},
    storage::Storage,
    testing::{error_of, memory, started},
};

pub(crate) const FIRST: RunId = RunId(Uuid::from_u128(1));
pub(crate) const SECOND: RunId = RunId(Uuid::from_u128(2));

async fn current(storage: &Storage) -> Current {
    let (current, _) = current::read(storage)
        .await
        .expect("should read current.json");
    current
}

/// Starts `run` and records that each stage finished.
async fn started_and_finished(storage: &Storage, run: RunId) -> RunRecord {
    started(storage, run).await;
    let (mut record, version) = load(storage, run).await.expect("should load run.json");
    record.finished = vec![Stage::Collect, Stage::Capture];
    save(storage, &record, Some(version))
        .await
        .expect("should save run.json");
    record
}

async fn completed(storage: &Storage, run: RunId) {
    started_and_finished(storage, run).await;
    complete(storage, run)
        .await
        .expect("should complete the run");
}

/// `run.json` is a storage format, and a person edits it to continue a run that failed.
#[tokio::test]
async fn run_json_format() {
    let storage = memory();
    let mut record = started_and_finished(&storage, FIRST).await;
    record.finished = vec![Stage::Collect];
    record.failure = Some(Failure {
        stage: Stage::Capture,
        message: "a file holds no key column".into(),
    });
    insta::assert_json_snapshot!(record);
}

/// A misspelt field in a file that was edited by hand must not read as an empty one.
#[rstest]
#[case::current(CURRENT_FILE.to_owned())]
#[case::run(run_file(FIRST))]
#[tokio::test]
async fn unknown_field(#[case] key: String) {
    let storage = memory();
    started(&storage, FIRST).await;
    let (bytes, version) = storage
        .read_versioned(&key)
        .await
        .expect("should read the file")
        .expect("the file should exist");
    let edited = String::from_utf8_lossy(&bytes).replacen('{', r#"{ "activ": null,"#, 1);
    storage
        .replace_if(&key, Some(version), edited.into())
        .await
        .expect("should edit the file");

    assert_eq!(
        error_of(complete(&storage, FIRST).await),
        RunError::Unreadable
    );
    assert_eq!(
        error_of(run_stage(&storage, FIRST, Stage::Collect, Command::new("true")).await),
        StageError::Refused
    );
}

/// A repeated start keeps what the run recorded, and does not bring back a run that is over.
#[tokio::test]
async fn start_repeated() {
    let storage = memory();
    let record = started_and_finished(&storage, FIRST).await;
    started(&storage, FIRST).await;
    let (kept, _) = load(&storage, FIRST).await.expect("should load run.json");
    assert_eq!(kept, record);

    complete(&storage, FIRST)
        .await
        .expect("should complete the run");
    started(&storage, SECOND).await;
    assert_eq!(
        current(&storage).await,
        Current {
            active: Some(SECOND),
            last_completed: Some(FIRST),
        }
    );
    completed(&storage, SECOND).await;
    for run in [SECOND, FIRST] {
        started(&storage, run).await;
        assert_eq!(
            current(&storage).await,
            Current {
                active: None,
                last_completed: Some(SECOND),
            },
            "a repeated start should change nothing"
        );
    }
}
