import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

const run = async (captureHint: string, jevReply = "") => {
  const { exitCode, stdout, stderr } = await runNodeScript(
    join(import.meta.dirname, "capture-hint.integration.ts"),
    join(import.meta.dirname, "../../../.."),
    { BRUNCH_CAPTURE_HINT: captureHint, CAPTURE_HINT_JEV_REPLY: jevReply },
  );
  expect(exitCode, stderr || stdout).toBe(0);
  return {
    stdout,
    requests: /CAPTURE_HINT_REQUESTS (\w+)/.exec(stdout)?.[1],
  };
};

test("with the hint on, it follows each message from the person, and the requests differ from the hint-off ones only by the hint", async () => {
  const [on, off] = await Promise.all([run("parse"), run("")]);
  expect(on.stdout).toContain("CAPTURE_HINT_ON_PASS");
  expect(off.stdout).toContain("CAPTURE_HINT_OFF_PASS");
  expect(on.requests).toBeDefined();
  expect(on.requests).toBe(off.requests);
});

test("with the hint at `jev`, Jev's answers, a slow Jev and a failing Jev each leave the requests as they are but for the hint", async () => {
  const [answer, slow, error, off] = await Promise.all([
    run("jev", "answer"),
    run("jev", "slow"),
    run("jev", "error"),
    run(""),
  ]);
  for (const { stdout } of [answer, slow, error])
    expect(stdout).toContain("CAPTURE_HINT_ON_PASS");
  expect(off.requests).toBeDefined();
  for (const { requests } of [answer, slow, error])
    expect(requests).toBe(off.requests);
});
