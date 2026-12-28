import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

test("on both agents, a turn that changed the net and committed nothing ends at its reply, and every request of it carries the allowance and the selection", async () => {
  const { exitCode, stdout, stderr } = await runNodeScript(
    join(import.meta.dirname, "turn-ends-at-reply.integration.ts"),
    join(import.meta.dirname, "../../../.."),
  );
  expect(exitCode, stderr || stdout).toBe(0);
  expect(stdout).toContain("TURN_ENDS_AT_REPLY_PASS");
});
