import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

const run = (commitCheck: string | undefined) =>
  runNodeScript(
    join(import.meta.dirname, "commit-check.integration.ts"),
    join(import.meta.dirname, "../../../.."),
    { BRUNCH_COMMIT_CHECK: commitCheck },
  );

test.each([
  ["unset", undefined],
  ["`true`", "true"],
])(
  "with the commit check %s, a turn that recorded nothing is asked once to commit, and its commit ends the turn",
  async (_setting, commitCheck) => {
    const { exitCode, stdout, stderr } = await run(commitCheck);
    expect(exitCode, stderr || stdout).toBe(0);
    expect(stdout).toContain("COMMIT_CHECK_ON_PASS");
  },
);

test("with the commit check `false`, no turn is asked to commit", async () => {
  const { exitCode, stdout, stderr } = await run("false");
  expect(exitCode, stderr || stdout).toBe(0);
  expect(stdout).toContain("COMMIT_CHECK_OFF_PASS");
});
