/**
 * `@hashintel/brunch-agent/agent/basis` is consumed by a host that is neither
 * Vite nor this app: plain Node loading the built package by its name, and a
 * NodeNext compiler with no DOM reading its emitted declarations. Both run
 * here against `consumer.ts`, through the built package that this task's
 * `^build` refreshes, never its source.
 */
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "vitest";

import {
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
} from "@hashintel/brunch-agent";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const consumer = fileURLToPath(
  new URL("agent-basis-export/consumer.ts", import.meta.url),
);
const typescriptCompiler = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

test("plain Node loads the built entry by name and gets each view, latest view and target", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      consumer,
    ],
    { cwd: appRoot },
  );

  const { resolved, ...views } = JSON.parse(stdout) as {
    resolved: string;
  } & Record<string, unknown>;

  expect(resolved).toMatch(
    /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/basis\.js$/,
  );
  expect(views).toEqual({
    typed: [false, false, false, false],
    mayShowNet: { read: true, change: true, hashGuide: false },
    read: { kind: "read", revision: "revision-1" },
    change: { kind: "change", revision: "revision-2", placeNames: ["Queue"] },
    changeWithoutReadBack: { kind: "nothing" },
    latest: { issuedEntry: 2, revision: "revision-2", sameCall: true },
    target: {
      ambiguous: {
        kind: "not-found",
        reason: basisQueryAmbiguousTypeElementReason,
      },
      missing: { kind: "not-found", reason: basisQueryReasons["not-found"] },
      scoped: {
        kind: "found",
        element: { kind: "typeElement", id: "size", typeId: "package" },
      },
    },
    traceTyped: [true, true],
    trace: {
      reflections: [],
      obligations: [],
      claims: [{ id: "c1", extra: { kept: true } }],
      entities: [],
      superseded: {},
      turns: [],
    },
  });
});

test("a NodeNext consumer without DOM types the entry from its built declarations", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      typescriptCompiler,
      "--ignoreConfig",
      "--noEmit",
      "--listFiles",
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "--target",
      "ESNext",
      "--lib",
      "ESNext",
      "--types",
      "node",
      "--strict",
      "--noUncheckedIndexedAccess",
      consumer,
    ],
    { cwd: appRoot },
  );
  const files = stdout.split("\n").filter((line) => line.trim() !== "");

  expect(files).toContainEqual(
    expect.stringMatching(
      /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/basis\.d\.ts$/,
    ),
  );
  expect(
    files.filter((file) => file.includes("/libs/@hashintel/brunch-agent/src/")),
  ).toEqual([]);
});
