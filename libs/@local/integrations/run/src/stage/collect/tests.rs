use alloc::sync::Arc;

use futures_util::TryStreamExt as _;
use object_store::{ObjectStore as _, memory::InMemory};
use pretty_assertions::assert_eq;

use super::collect;
use crate::{
    RunId, StageError, Storage,
    run::current,
    stage::tests::{FINISH, shell},
    testing::{COLLECT, error_of, linear, started},
};

const FAIL: &str = "cd $HASH_STAGE_FOLDER; touch collect/half; exit 1";

/// A run stores what it collected itself, and nothing of an attempt that failed or wrote nothing.
/// The second run is given up, so the third one goes on from the first.
#[tokio::test]
async fn runs_store_their_own_rows_only() {
    let store = Arc::new(InMemory::new());
    let storage = Storage::new(Arc::<InMemory>::clone(&store), linear());
    for (count, first_attempt, completes) in [(1, FINISH, true), (2, FAIL, false), (2, FAIL, true)]
    {
        let run = RunId::new();
        started(&storage, run).await;
        assert_eq!(
            error_of(collect(&storage, run, shell(first_attempt)).await),
            StageError::Retryable
        );
        collect(&storage, run, shell(COLLECT))
            .await
            .expect("should collect");

        let place = format!("runs/{run}/collect");
        let files: Vec<_> = store
            .list(Some(&place.as_str().into()))
            .map_ok(|file| file.location.to_string())
            .try_collect()
            .await
            .expect("should list the files");
        let expected = [
            "_dlt_pipeline_state/cursor",
            &format!("_dlt_version/{count}"),
            "init",
            &format!("issues/{count}"),
        ];
        assert_eq!(files, expected.map(|file| format!("{place}/{file}")));

        let (mut state, version) = current::read(&storage)
            .await
            .expect("should read current.json");
        state.active = None;
        if completes {
            state.last_completed = Some(run);
        }
        let bytes = serde_json::to_vec(&state).expect("should serialize to JSON");
        storage
            .replace_if("current.json", version, bytes.into())
            .await
            .expect("should complete the run or give it up");
    }
}
