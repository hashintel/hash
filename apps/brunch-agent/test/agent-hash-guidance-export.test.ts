/**
 * `@hashintel/brunch-agent/agent/hash-guidance` is consumed by a host that is
 * neither Vite nor this app: plain Node loading the built package by its name,
 * and a NodeNext compiler with no DOM reading its emitted declarations. Both
 * run here against `consumer.ts`, through the built package that this task's
 * `^build` refreshes, never its source. What Node reads is compared with the
 * Markdown the package ships, which this app mounts natively.
 */
import { execFile } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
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

const skillNames = ["eliciting", "modelling", "petrinaut", "hash-graph"];

/** A shipped skill's directory, through the package's public skill export. */
const skillDirectory = (name: string) =>
  dirname(
    fileURLToPath(
      import.meta.resolve(
        `@hashintel/brunch-agent/agent/hash-guidance/skills/${name}/SKILL.md`,
      ),
    ),
  );

/** Every file in a directory, relative to it. */
const filesWithin = (directory: string) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort();

const runConsumer = async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=ExperimentalWarning",
      consumer,
    ],
    { cwd: appRoot },
  );
  return JSON.parse(stdout) as {
    resolved: string;
    typed: boolean[];
    systemPrompt: string;
    skills: { name: string; description: string }[];
    activations: {
      name: string;
      instructions: string;
      resources: string[];
    }[];
    resources: Record<string, string>;
    refused: Record<string, null>;
  };
};

test("plain Node loads the built entry by name and reads the shipped guidance", async () => {
  const output = await runConsumer();

  expect(output.resolved).toMatch(
    /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/hash-guidance\.js$/,
  );
  expect(output.typed).toEqual([false, false, false, false]);

  const promptPath = join(
    skillDirectory("eliciting"),
    "../../prompts/system.md",
  );
  expect(output.systemPrompt).toBe(readFileSync(promptPath, "utf8").trim());

  expect(output.skills.map(({ name }) => name)).toEqual(skillNames);
  expect(output.activations.map(({ name }) => name)).toEqual(skillNames);
  for (const [index, name] of skillNames.entries()) {
    const markdown = readFileSync(
      join(skillDirectory(name), "SKILL.md"),
      "utf8",
    );
    const lines = markdown.split("\n");
    expect(lines).toContain(`name: ${name}`);
    expect(lines).toContain(
      `description: ${output.skills[index]?.description}`,
    );
    expect(output.activations[index]?.instructions).toBe(
      markdown.slice(markdown.indexOf("\n---\n", 4) + 5).trim(),
    );
    // Every resource beside the skill is advertised, and nothing else.
    const resources = filesWithin(skillDirectory(name)).filter(
      (file) => file !== "SKILL.md",
    );
    expect(output.activations[index]?.resources).toEqual(resources);
    for (const resource of resources)
      expect(output.resources[`${name}/${resource}`]).toBe(
        readFileSync(join(skillDirectory(name), resource), "utf8"),
      );
  }
  expect(Object.keys(output.resources)).toHaveLength(6);

  expect(output.refused).toEqual({
    unknownSkill: null,
    unknownSkillResource: null,
    otherSkillsResource: null,
    missingResource: null,
    skillFile: null,
    escape: null,
  });
  // Plain text: no Flue packaging paths or skill IDs.
  expect(JSON.stringify(output)).not.toMatch(/\/\.flue\/|skill:[a-z-]+:/u);
});

test("the HASH agent keeps no copy of the guidance the package ships", () => {
  const hashAgentDirectory = fileURLToPath(
    new URL("../src/agents/hash/", import.meta.url),
  );
  expect(
    filesWithin(hashAgentDirectory).filter((file) => file.endsWith(".md")),
  ).toEqual([]);
  expect(filesWithin(join(skillDirectory("eliciting"), "../.."))).toEqual(
    [
      "prompts/system.md",
      ...skillNames.flatMap((name) =>
        filesWithin(skillDirectory(name)).map(
          (file) => `skills/${name}/${file}`,
        ),
      ),
    ].sort(),
  );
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
