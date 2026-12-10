import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

const run = (commitCheck: string) =>
  runNodeScript(
    join(import.meta.dirname, "commit-check.integration.ts"),
    join(import.meta.dirname, "../../../.."),
    { BRUNCH_COMMIT_CHECK: commitCheck },
  );

test("with the commit check on, a turn that recorded nothing is asked once to commit, and its commit ends the turn", async () => {
  const { exitCode, stdout, stderr } = await run("true");
  expect(exitCode, stderr || stdout).toBe(0);
  expect(stdout).toContain("COMMIT_CHECK_ON_PASS");
});

test("with the commit check off, no turn is asked to commit", async () => {
  const { exitCode, stdout, stderr } = await run("");
  expect(exitCode, stderr || stdout).toBe(0);
  expect(stdout).toContain("COMMIT_CHECK_OFF_PASS");
});
