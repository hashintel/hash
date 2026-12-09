import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

test("a three-move turn builds and folds through the built app, and folds the same with the setting off", async () => {
  const directory =
    process.env.THREE_MOVE_OBSERVATION_DIRECTORY ??
    mkdtempSync(join(tmpdir(), "three-move-turn-"));
  process.stdout.write(`Three-move observations: ${directory}\n`);
  const run = (phase: string) =>
    runNodeScript(
      join(import.meta.dirname, "three-move-turn.integration.ts"),
      join(import.meta.dirname, "../../../.."),
      { THREE_MOVE_OBSERVATION_DIRECTORY: directory, THREE_MOVE_PHASE: phase },
    );
  const build = await run("build");
  expect(build.exitCode, build.stderr || build.stdout).toBe(0);
  expect(build.stdout).toContain("THREE_MOVE_TURN_PASS");
  const observed = JSON.parse(
    readFileSync(join(directory, "observed-build.json"), "utf8"),
  ) as Record<string, unknown>;
  // What the built app did with each case, as the observation records it.
  expect(observed.fold).toMatchObject({ rejected: [] });
  expect(observed.closing).toMatchObject({ status: "recorded" });
  // A change call beside an unsettled commit is refused before the browser
  // is asked, so nothing it names is applied.
  expect(observed.changeBeside).toMatchObject({
    changes: [{ status: "not-attempted" }],
    ledger: { status: "refused", code: "concurrent-commit" },
  });
  expect(observed.changeB).toMatchObject({
    changes: [{ status: "not-attempted" }],
    ledger: { status: "refused", code: "concurrent-commit" },
  });
  expect(observed.changeA).toMatchObject({
    output: { ledger: { status: "recorded", ids: ["r1"] } },
  });
  expect(observed.settled).toEqual({
    "read-1": "settled",
    "change-beside": "unissued",
    "change-a": "settled",
    "change-b": "unissued",
  });

  const fold = await run("fold");
  expect(fold.exitCode, fold.stderr || fold.stdout).toBe(0);
  expect(fold.stdout).toContain("THREE_MOVE_TURN_PASS");
});
