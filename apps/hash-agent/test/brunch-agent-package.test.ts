/**
 * The HASH agent server consumes `@hashintel/brunch-agent` as a built package:
 * plain Node loads its entries by name and reads the HASH guidance the package
 * ships beside its build, and this app's NodeNext compiler types the entries
 * from their emitted declarations. Both run against
 * `brunch-agent-package/consumer.ts`, through the package's `dist` that this
 * task's `^build` refreshes.
 */
import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "vitest";

const appRoot = fileURLToPath(new URL("..", import.meta.url));
const consumer = fileURLToPath(
  new URL("brunch-agent-package/consumer.ts", import.meta.url),
);
const typescriptCompiler = join(
  dirname(createRequire(import.meta.url).resolve("typescript/package.json")),
  "bin",
  "tsc",
);
const packagePath = "/libs/@hashintel/brunch-agent/";

interface ConsumerOutput {
  readonly resolved: readonly string[];
  readonly ledger: unknown;
  readonly systemPrompt: string;
  readonly skills: readonly {
    readonly name: string;
    readonly instructions: string;
    readonly resources: Record<string, string | undefined>;
  }[];
  readonly refusals: readonly unknown[];
}

test("plain Node runs the built entries and reads every guidance file the package ships", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      consumer,
    ],
    { cwd: appRoot },
  );
  const { resolved, ledger, systemPrompt, skills, refusals } = JSON.parse(
    stdout,
  ) as ConsumerOutput;

  for (const url of resolved) {
    expect(fileURLToPath(url)).toContain(`${packagePath}dist/`);
  }
  expect(ledger).toEqual({
    status: "recorded",
    revision: 1,
    entities: [{ address: "e1", name: "Desk" }],
  });
  expect(refusals).toEqual([null, null, null]);

  // The files below the guidance directory are exactly those the reader
  // names: the prompt, each skill's `SKILL.md` and the resources it lists.
  const guidance = fileURLToPath(
    new URL("../../src/server/guidance/hash/", resolved[1]),
  );
  const read = (file: string) => readFile(join(guidance, file), "utf8");
  const shipped = (
    await readdir(guidance, { recursive: true, withFileTypes: true })
  )
    .filter((entry) => entry.isFile())
    .map((entry) => relative(guidance, join(entry.parentPath, entry.name)));
  const named = skills.flatMap(({ name, resources }) => [
    `skills/${name}/SKILL.md`,
    ...Object.keys(resources).map((resource) => `skills/${name}/${resource}`),
  ]);
  expect(shipped.sort()).toEqual(["prompts/system.md", ...named].sort());

  expect(systemPrompt).not.toBe("");
  expect(systemPrompt).toBe((await read("prompts/system.md")).trim());
  const skillFiles = await Promise.all(
    skills.map(({ name }) => read(`skills/${name}/SKILL.md`)),
  );
  const resourceFiles = await Promise.all(
    skills.flatMap(({ name, resources }) =>
      Object.keys(resources).map((resource) =>
        read(`skills/${name}/${resource}`),
      ),
    ),
  );
  skills.forEach(({ instructions }, index) => {
    expect(instructions).not.toBe("");
    expect(skillFiles[index]).toContain(instructions);
  });
  expect(skills.flatMap(({ resources }) => Object.values(resources))).toEqual(
    resourceFiles,
  );
});

test("this app's NodeNext compiler types the package from its emitted declarations", async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [typescriptCompiler, "--project", "tsconfig.json", "--listFiles"],
    { cwd: appRoot },
  );
  const packageFiles = stdout
    .split("\n")
    .filter(
      (file) =>
        file.includes(packagePath) &&
        // Its own dependencies, which an install may place beside it.
        !file.includes(`${packagePath}node_modules/`),
    )
    .map((file) => file.slice(file.indexOf(packagePath) + packagePath.length));

  expect(packageFiles).toEqual(
    expect.arrayContaining([
      "dist/index.d.ts",
      "dist/agent/hash-guidance.d.ts",
      "dist/agent/basis.d.ts",
      "dist/server/http.d.ts",
    ]),
  );
  // The root declarations may name `InterviewBudget` through the package's
  // `./interview-budget` entry, whose types are still its one self-contained
  // source module; no other source is read.
  expect(
    packageFiles.filter(
      (file) =>
        !file.startsWith("dist/") &&
        file !== "src/contracts/hosts/petrinaut/interview-budget.ts",
    ),
  ).toEqual([]);
});
