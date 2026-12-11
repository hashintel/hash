import path from "node:path";

export const repositoryRoot = path.resolve(import.meta.dirname, "../../../..");

/** The histories the tests of `buildFlowRunEvents` read, without the events those tests don't read. */
export const eventFixturesDirectory = path.join(
  repositoryRoot,
  "libs/@local/hash-backend-utils/tests/fixtures/flow-run-histories",
);

/**
 * Whole histories, which `replay-flow-run-histories.ts` replays against the current workflow code, with a folder inside
 * for each set recorded on later code. They aren't committed: at about 1,500 lines each they'd swamp a change, and
 * replaying them is a check made by hand.
 */
export const replayFixturesDirectory = path.join(
  repositoryRoot,
  "apps/hash-ai-worker-ts/var/flow-run-replay-histories",
);
