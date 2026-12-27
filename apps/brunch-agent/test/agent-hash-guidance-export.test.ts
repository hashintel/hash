/**
 * `@hashintel/brunch-agent/agent/hash-guidance` is consumed by a host that is
 * neither Vite nor this app: plain Node loading the built package by its name,
 * and a NodeNext compiler with no DOM reading its emitted declarations. Both
 * run here against `consumer.ts`, through the built package that this task's
 * `^build` refreshes, never its source. The library's own tests cover every
 * skill and resource; this checks that a host resolves the entry and reads
 * the shipped guidance through it.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "vitest";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const consumer = fileURLToPath(
  new URL("agent-hash-guidance-export/consumer.ts", import.meta.url),
);
const typescriptCompiler = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);

/** The shipped modelling skill's directory, through the public skill export. */
const modellingDirectory = dirname(
  fileURLToPath(
    import.meta
      .resolve("@hashintel/brunch-agent/agent/hash-guidance/skills/modelling/SKILL.md"),
  ),
);

test("plain Node loads the built entry by name and reads the shipped guidance", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      consumer,
    ],
    { cwd: appRoot },
  );
  const output = JSON.parse(stdout) as Record<string, unknown>;

  expect(output.resolved).toMatch(
    /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/hash-guidance\.js$/,
  );
  expect(output.typed).toEqual([false, false, false, false]);
  expect(output.systemPrompt).toBe(
    readFileSync(
      join(modellingDirectory, "../../prompts/system.md"),
      "utf8",
    ).trim(),
  );
  expect(output.skillNames).toEqual([
    "eliciting",
    "modelling",
    "petrinaut",
    "hash-graph",
  ]);
  expect(output.modelling).toMatchObject({
    name: "modelling",
    resources: [
      "references/checks.md",
      "references/experiment-configuration.md",
      "references/mapping.md",
    ],
  });
  expect(output.mapping).toBe(
    readFileSync(join(modellingDirectory, "references/mapping.md"), "utf8"),
  );
  expect(output.otherSkillsResource).toBeNull();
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
      /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/hash-guidance\.d\.ts$/,
    ),
  );
  expect(
    files.filter((file) => file.includes("/libs/@hashintel/brunch-agent/src/")),
  ).toEqual([]);
});
