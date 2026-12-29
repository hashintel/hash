//! The life cycle of a run: what each call does in each state, and that a run ends as it should
//! while the bucket fails and callers run at the same time.
//!
//! A caller here does what the crate asks of it: it makes a call again if its error can be retried,
//! and stops at any other error.

use alloc::sync::Arc;
use core::{
    future::{Future as _, poll_fn},
    pin::pin,
    task::Poll,
};

use pretty_assertions::assert_eq;
use rstest::rstest;
use tokio::task;

use self::Step::{Complete, Fail, Finish, Start, StartNext};
use crate::{
    RunError::{self, NotActive, NotFinished},
    RunId,
    Stage::{self, Capture, Collect},
    StageError::{self, Failed, NotReady, Refused},
    Storage, collect, complete,
    run::{
        current, load,
        tests::{FIRST, SECOND},
    },
    stage::tests::{FAIL, FINISH, shell},
    start,
    testing::{COLLECT, Fault, FaultyStore, linear, memory, plain, run_command, start_input},
};

#[derive(Debug, Clone, Copy)]
enum Step {
    Start,
    Finish(Stage),
    Fail(Stage),
    Complete,
    StartNext,
}

/// An integration in which the run `FIRST` went through `steps`. The next run is `SECOND`.
async fn after(steps: &[Step]) -> Storage {
    let storage = memory();
    for step in steps {
        match *step {
            Start => start(&storage, start_input(FIRST))
                .await
                .expect("should start the run"),
            Finish(stage) => run_command(&storage, FIRST, stage, shell(FINISH))
                .await
                .expect("should finish the stage"),
            Fail(stage) => assert_eq!(
                plain(run_command(&storage, FIRST, stage, shell(FAIL)).await),
                Err(Failed)
            ),
            Complete => complete(&storage, FIRST)
                .await
                .expect("should complete the run"),
            StartNext => start(&storage, start_input(SECOND))
                .await
                .expect("should start the next run"),
        }
    }
    storage
}

const ACTIVE: RunError = RunError::RunActive { active: FIRST };

/// What each call does in each state. For a stage, `Ok` says whether its command ran. Starting the
/// same run again always succeeds.
#[rstest]
#[rustfmt::skip]
// after these calls                                                                 start another run collect       capture        complete
#[case::no_run(&[],                                                                  Ok(()),           Err(Refused), Err(Refused),  Err(NotActive))]
#[case::started(&[Start],                                                            Err(ACTIVE),      Ok(true),     Err(NotReady), Err(NotFinished))]
#[case::collected(&[Start, Finish(Collect)],                                         Err(ACTIVE),      Ok(false),    Ok(true),      Err(NotFinished))]
#[case::captured(&[Start, Finish(Collect), Finish(Capture)],                         Err(ACTIVE),      Ok(false),    Ok(false),     Ok(()))]
#[case::completed(&[Start, Finish(Collect), Finish(Capture), Complete],              Ok(()),           Ok(false),    Ok(false),     Ok(()))]
#[case::next_active(&[Start, Finish(Collect), Finish(Capture), Complete, StartNext], Ok(()),           Ok(false),    Ok(false),     Ok(()))]
#[case::collect_failed(&[Start, Fail(Collect)],                                      Err(ACTIVE),      Err(Failed),  Err(Failed),   Err(NotFinished))]
#[case::capture_failed(&[Start, Finish(Collect), Fail(Capture)],                     Err(ACTIVE),      Err(Failed),  Err(Failed),   Err(NotFinished))]
#[tokio::test]
async fn every_call_in_every_state(
    #[case] state: &[Step],
    #[case] starts_other: Result<(), RunError>,
    #[case] collects: Result<bool, StageError>,
    #[case] captures: Result<bool, StageError>,
    #[case] completes: Result<(), RunError>,
) {
    for (run, expected) in [(FIRST, Ok(())), (SECOND, starts_other)] {
        let storage = after(state).await;
        assert_eq!(plain(start(&storage, start_input(run)).await), expected);
    }
    for (stage, expected) in [(Collect, collects), (Capture, captures)] {
        let storage = after(state).await;
        let directory = tempfile::tempdir().expect("should create a directory");
        let mut command = shell(&format!("touch ran; {FINISH}"));
        command.current_dir(&directory);
        let result = plain(run_command(&storage, FIRST, stage, command).await);
        let ran = directory.path().join("ran").exists();
        assert_eq!(result.map(|()| ran), expected, "running {stage}");
    }
    let storage = after(state).await;
    assert_eq!(plain(complete(&storage, FIRST).await), completes);
}

/// Starts `run`, again as long as that can help.
async fn started(storage: &Storage, run: RunId) -> Result<(), RunError> {
    loop {
        match plain(start(storage, start_input(run)).await) {
            Err(error) if error.is_retryable() => {}
            result => return result,
        }
    }
}

/// Takes `run` from its start to its end, with `capture` as the command of its last stage.
async fn drive(storage: &Storage, run: RunId, capture: &str) -> Result<(), StageError> {
    started(storage, run).await.expect("the run should start");
    for stage in [Collect, Capture] {
        loop {
            let result = match stage {
                Collect => collect(storage, run, shell(COLLECT)).await,
                Capture => run_command(storage, run, stage, shell(capture)).await,
            };
            match plain(result) {
                Err(StageError::Retryable) => {}
                result => break result?,
            }
        }
    }
    while let Err(error) = plain(complete(storage, run).await) {
        assert!(error.is_retryable(), "completing should succeed: {error}");
    }
    Ok(())
}

/// Asserts that `run`, which came after `before`, left the integration as a run without any fault
/// does.
async fn assert_ended(storage: &Storage, before: Option<RunId>, run: RunId, failed: bool) {
    let (record, _) = load(storage, run).await.expect("should load run.json");
    let (current, _) = current::read(storage)
        .await
        .expect("should read current.json");
    let cursor = format!("runs/{run}/collect/_dlt_pipeline_state/cursor");
    let (cursor, _) = storage
        .read_versioned(&cursor)
        .await
        .expect("should reach the store")
        .expect("collect should store its cursor");
    let number = record.input.number;
    assert_eq!(current.last_number, number);
    assert_eq!(cursor, format!("{number}\n"), "each run counts on by 1");
    assert_eq!(
        (
            record.stages.into_keys().collect(),
            record.failure.map(|failure| failure.stage),
            current.active,
            current.last_completed,
        ),
        if failed {
            (vec![Collect], Some(Capture), Some(run), before)
        } else {
            (vec![Collect, Capture], None, None, Some(run))
        }
    );
}

/// Each access to the bucket fails in turn, alone and with the two after it, before or after it
/// takes effect. Two runs end the same way every time, and the second goes on from the first.
#[rstest]
#[case::completes(FINISH, Ok(()))]
#[case::fails(FAIL, Err(Failed))]
#[tokio::test]
async fn bucket_fails_at_any_access(
    #[case] capture: &str,
    #[case] expected: Result<(), StageError>,
    #[values(1, 3)] length: usize,
    #[values(false, true)] answer_lost: bool,
) {
    for first in 0.. {
        let store = Arc::new(FaultyStore::new(Fault {
            accesses: first..first + length,
            answer_lost,
        }));
        let storage = Storage::new(Arc::<FaultyStore>::clone(&store), linear());
        let (before, run) = (RunId::new(), RunId::new());

        assert_eq!(drive(&storage, before, FINISH).await, Ok(()));
        assert_eq!(drive(&storage, run, capture).await, expected);
        if !store.has_failed() {
            assert!(first >= 20, "two runs should access the bucket more often");
            break;
        }
        assert_ended(&storage, Some(before), run, expected.is_err()).await;
    }
}

/// Two callers take the same run through its life, one some steps behind the other.
#[tokio::test]
async fn callers_of_one_run() {
    for steps_behind in 0..12 {
        let storage = Storage::new(Arc::new(FaultyStore::default()), linear());
        let run = RunId::new();
        let (first, second) = tokio::join!(drive(&storage, run, FINISH), async {
            for _ in 0..steps_behind {
                task::yield_now().await;
            }
            drive(&storage, run, FINISH).await
        });
        assert_eq!((first, second), (Ok(()), Ok(())));
        assert_ended(&storage, None, run, false).await;
    }
}

/// Two runs start at the same time, one some steps behind the other. Only one becomes active.
#[tokio::test]
async fn callers_of_two_runs() {
    for steps_behind in 0..6 {
        let storage = Storage::new(Arc::new(FaultyStore::default()), linear());
        let (one, two) = (RunId::new(), RunId::new());
        let results = tokio::join!(started(&storage, one), async {
            for _ in 0..steps_behind {
                task::yield_now().await;
            }
            started(&storage, two).await
        });
        let (current, _) = current::read(&storage)
            .await
            .expect("should read current.json");
        let active = current.active.expect("one of the runs should be active");
        let refused = Err(RunError::RunActive { active });
        assert_eq!(
            results,
            if active == one {
                (Ok(()), refused)
            } else {
                (refused, Ok(()))
            }
        );
    }
}

/// A caller stalls between its two reads, while another one completes the run and starts the next.
#[tokio::test]
async fn stalled_caller() {
    let storage = Storage::new(Arc::new(FaultyStore::default()), linear());
    let (run, next) = (RunId::new(), RunId::new());
    started(&storage, run).await.expect("the run should start");

    // The store yields once before each access, so the second poll ends before the second read.
    let mut stalled = pin!(run_command(&storage, run, Collect, shell("exit 1")));
    for _ in 0..2 {
        poll_fn(|context| {
            assert!(stalled.as_mut().poll(context).is_pending());
            Poll::Ready(())
        })
        .await;
    }
    drive(&storage, run, FINISH)
        .await
        .expect("the run should complete");
    started(&storage, next)
        .await
        .expect("the next run should start");

    assert_eq!(
        plain(stalled.await),
        Ok(()),
        "the stage has finished, so its command should not run"
    );
}
