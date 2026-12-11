/**
 * Replays the flow run histories that `record-flow-run-histories.ts --for-replay` recorded against the current code of
 * the workflows that recorded them (see `workflows.ts`), and fails if any of them no longer replays. A failure means a
 * run in flight when the change ships would fail with a nondeterminism error, so the change needs a `patched()` branch.
 * The histories aren't committed, so record them first, on the code that runs in production.
 *
 *   yarn workspace @apps/hash-ai-worker-ts replay-flow-run-histories [<history>...]
 *
 * It replays every history, or those named: a history in a set (see `--for-replay=<set>`) is `<set>/<case>`.
 *
 * It needs no Temporal server. The workflows are bundled from the libraries' builds, so build
 * `@local/hash-isomorphic-utils` and `@local/hash-backend-utils` first. It isn't part of `test:unit`, because bundling
 * the workflows is slow.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import proto from "@temporalio/proto";
import { Worker } from "@temporalio/worker";

import { sentrySinks } from "@local/hash-backend-utils/temporal/sinks/sentry";

import { replayFixturesDirectory } from "./fixtures-directories.js";

const require = createRequire(import.meta.url);

const main = async () => {
  /* The histories in the folder, and in each set's folder inside it. */
  const recordedNames = (
    existsSync(replayFixturesDirectory)
      ? readdirSync(replayFixturesDirectory, { withFileTypes: true })
      : []
  )
    .flatMap((entry) =>
      entry.isDirectory()
        ? readdirSync(path.join(replayFixturesDirectory, entry.name)).map(
            (fileName) => `${entry.name}/${fileName}`,
          )
        : [entry.name],
    )
    .filter((fileName) => fileName.endsWith(".json"))
    .map((fileName) => fileName.replace(/\.json$/, ""));

  const requestedNames = process.argv.slice(2);
  const unknownName = requestedNames.find(
    (name) => !recordedNames.includes(name),
  );
  if (unknownName) {
    throw new Error(
      `No history "${unknownName}". Histories: ${recordedNames.join(", ")}`,
    );
  }

  const fixtureNames = requestedNames.length ? requestedNames : recordedNames;
  if (!fixtureNames.length) {
    throw new Error(`No histories in ${replayFixturesDirectory}`);
  }

  const histories = fixtureNames.map((fixtureName) => {
    const { history } = JSON.parse(
      readFileSync(
        path.join(replayFixturesDirectory, `${fixtureName}.json`),
        "utf8",
      ),
    ) as { history: Record<string, unknown> };

    return {
      /* Replay reports results by workflow id, so the fixture's name stands in for it. */
      workflowId: fixtureName,
      history: proto.temporal.api.history.v1.History.fromObject(history),
    };
  });

  const failedNames: string[] = [];

  for await (const result of Worker.runReplayHistories(
    {
      workflowsPath: require.resolve("./workflows.ts"),
      sinks: sentrySinks(),
    },
    histories,
  )) {
    if (result.error) {
      failedNames.push(result.workflowId);
      console.error("FAIL %s:", result.workflowId, result.error);
    } else {
      console.log(`PASS ${result.workflowId}`);
    }
  }

  if (failedNames.length) {
    console.error(
      `${failedNames.length} of ${histories.length} histories didn't replay: ${failedNames.join(", ")}`,
    );
    process.exitCode = 1;
  } else {
    console.log(`All ${histories.length} histories replayed`);
  }
};

await main();
