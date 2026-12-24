/**
 * `@hashintel/brunch-agent/server/http` is consumed by a host that is neither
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

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const consumer = fileURLToPath(
  new URL("server-http-export/consumer.ts", import.meta.url),
);
const typescriptCompiler = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

test("plain Node loads the built entry by name and calls each helper", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      consumer,
    ],
    { cwd: appRoot },
  );
  const { resolved, ...output } = JSON.parse(stdout) as {
    resolved: string;
  } & Record<string, unknown>;

  expect(resolved).toMatch(
    /\/libs\/@hashintel\/brunch-agent\/dist\/server\/http\.js$/,
  );
  expect(output).toEqual({
    typed: [false, false, false],
    origins: {
      exact: "https://app.example.com",
      wildcardRefused: null,
      list: ["https://a.example.com", "https://*.b.example.com"],
    },
    session: { refused: { kind: "refused" }, webId: null },
    unnarrowedWebId: null,
    admission: { allowed: true },
    instance: {
      instanceId:
        "569d4642dc746a69137ad2c10ee75f79c2be15df09b14a665fb497937063f1a6",
      owned: true,
      foreign: false,
    },
  });
});

test("a NodeNext consumer without DOM types the entry from its built declarations alone", async () => {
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
      /\/libs\/@hashintel\/brunch-agent\/dist\/server\/http\.d\.ts$/,
    ),
  );
  // Neither the package's sources, its root entry, a framework nor DOM types.
  // The one other declaration is the chunk the entry shares with the root
  // entry for a conversation's identity.
  expect(
    files.filter(
      (file) =>
        file.includes("/libs/@hashintel/brunch-agent/src/") ||
        /\/brunch-agent\/dist\/(?!server\/http\.d\.ts$|conversation-identity-[\w-]+\.d\.ts$)/u.test(
          file,
        ) ||
        /\/node_modules\/(?:hono|@flue)\//u.test(file) ||
        /\/lib\.dom(?:\.[a-z]+)*\.d\.ts$/u.test(file),
    ),
  ).toEqual([]);
});
