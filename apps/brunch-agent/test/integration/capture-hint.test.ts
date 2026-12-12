import { join } from "node:path";

import { expect, test } from "vitest";

import { runNodeScript } from "./run-node-script.ts";

const run = async ({
  captureHint,
  key,
  expect: mode,
  jevReply = "",
}: {
  /** `undefined` runs with the setting unset. */
  readonly captureHint: string | undefined;
  readonly key: boolean;
  readonly expect: "off" | "parse" | "jev";
  readonly jevReply?: string;
}) => {
  const { exitCode, stdout, stderr } = await runNodeScript(
    join(import.meta.dirname, "capture-hint.integration.ts"),
    join(import.meta.dirname, "../../../.."),
    {
      BRUNCH_CAPTURE_HINT: captureHint,
      CAPTURE_HINT_TYPESAFE_KEY: key ? "set" : "",
      CAPTURE_HINT_EXPECT: mode,
      CAPTURE_HINT_JEV_REPLY: jevReply,
    },
  );
  expect(exitCode, stderr || stdout).toBe(0);
  expect(stdout).toContain(`CAPTURE_HINT_MODE ${mode}`);
  expect(stdout).toContain(
    `CAPTURE_HINT_${mode === "off" ? "OFF" : "ON"}_PASS`,
  );
  return /CAPTURE_HINT_REQUESTS (\w+)/.exec(stdout)?.[1];
};

test("`off` leaves the hint out, and `parse` adds only the hint to the requests without asking Jev, even with a key", async () => {
  const [parsed, off] = await Promise.all([
    run({ captureHint: "parse", key: true, expect: "parse" }),
    run({ captureHint: "off", key: true, expect: "off" }),
  ]);
  expect(off).toBeDefined();
  expect(parsed).toBe(off);
});

test("unset, the hint asks Jev with a key and gives the parsed hint without one", async () => {
  const [withKey, withoutKey, off] = await Promise.all([
    run({
      captureHint: undefined,
      key: true,
      expect: "jev",
      jevReply: "answer",
    }),
    run({ captureHint: undefined, key: false, expect: "parse" }),
    run({ captureHint: "off", key: false, expect: "off" }),
  ]);
  expect(off).toBeDefined();
  expect(withKey).toBe(off);
  expect(withoutKey).toBe(off);
});

test("with the hint at `jev`, Jev's answers, a slow Jev and a failing Jev each leave the requests as they are but for the hint", async () => {
  const [answer, slow, error, off] = await Promise.all([
    run({ captureHint: "jev", key: true, expect: "jev", jevReply: "answer" }),
    run({ captureHint: "jev", key: true, expect: "jev", jevReply: "slow" }),
    run({ captureHint: "jev", key: true, expect: "jev", jevReply: "error" }),
    run({ captureHint: "off", key: true, expect: "off" }),
  ]);
  expect(off).toBeDefined();
  for (const requests of [answer, slow, error]) expect(requests).toBe(off);
});
