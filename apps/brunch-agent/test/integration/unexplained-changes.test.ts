import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

test("a turn that changes the net without a reflection naming the change hears of it, after a commit or after offer_answers, hears again only of a later change, and a stop with no new change ends the turn; its continuation, alone or beside the commit check's, keeps the allowance and selection; on the website agent and the HASH agent", async () => {
  const { exitCode, stdout, stderr } = await runNodeScript(
    join(import.meta.dirname, "unexplained-changes.integration.ts"),
    join(import.meta.dirname, "../../../.."),
  );
  process.stdout.write(
    stdout
      .split("\n")
      .filter((line) => line.startsWith("UNEXPLAINED_"))
      .join("\n"),
  );
  expect(exitCode, stderr || stdout).toBe(0);
  expect(stdout).toContain("UNEXPLAINED_PASS");
});
