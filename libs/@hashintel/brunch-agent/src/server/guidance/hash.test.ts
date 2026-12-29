import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

import { entityKindNames } from "../../contracts/conversation/ledger/elicitation/entity-kinds";
import {
  activateHashSkill,
  hashSkills,
  hashSystemPrompt,
  readHashSkillResource,
} from "./hash";

const guidanceDirectory = new URL("./hash/", import.meta.url);
const read = (relativePath: string) =>
  readFileSync(new URL(relativePath, guidanceDirectory), "utf8");

/** Every file in a skill's directory but its `SKILL.md`, relative to it. */
const filesBeside = (skillName: string) => {
  const directory = fileURLToPath(
    new URL(`skills/${skillName}/`, guidanceDirectory),
  );
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .filter((relativeName) => relativeName !== "SKILL.md")
    .sort();
};

test("the system prompt is the packaged prompt, trimmed", () => {
  expect(hashSystemPrompt).toBe(read("prompts/system.md").trim());
  expect(hashSystemPrompt).toMatch(/^\S[\s\S]*\S$/);
});

test("the catalogue offers the four skills in mounting order, described by their own frontmatter", () => {
  expect(hashSkills.map(({ name }) => name)).toEqual([
    "eliciting",
    "modelling",
    "petrinaut",
    "hash-graph",
  ]);
  for (const { name, description } of hashSkills) {
    const markdown = read(`skills/${name}/SKILL.md`);
    expect(markdown).toMatch(/^---\n/);
    expect(markdown.split("\n")).toContain(`name: ${name}`);
    expect(markdown.split("\n")).toContain(`description: ${description}`);
  }
});

test("activation gives a skill's instructions without frontmatter and names every resource beside it", () => {
  for (const { name } of hashSkills) {
    const markdown = read(`skills/${name}/SKILL.md`);
    const activation = activateHashSkill(name);
    expect(activation?.name).toBe(name);
    expect(activation?.instructions).toBe(
      markdown.slice(markdown.indexOf("\n---\n", 4) + 5).trim(),
    );
    expect(activation?.resources).toEqual(filesBeside(name));
  }
});

test("a skill's resource reads as its packaged text", () => {
  for (const { name } of hashSkills)
    for (const resource of activateHashSkill(name)?.resources ?? [])
      expect(readHashSkillResource(name, resource)).toBe(
        read(`skills/${name}/${resource}`),
      );
});

test("the packaged mapping guide's table names exactly the registry's kinds", () => {
  const guide = readHashSkillResource("modelling", "references/mapping.md");
  const listed = [
    ...(guide ?? "").matchAll(/^\|\s*\w+\s*\|\s*`(\w+)`\s*\|/gm),
  ].map(([, kind = ""]) => kind);
  expect(listed.toSorted()).toEqual(entityKindNames.toSorted());
});

test("no caller can change a later activation's resource list through its own", () => {
  const first = activateHashSkill("modelling")?.resources;
  const second = activateHashSkill("modelling")?.resources;

  // Either a list nobody can change, or each caller's own copy.
  expect(first).toBeDefined();
  expect(second).toEqual(first);
  expect(Object.isFrozen(first) || first !== second).toBe(true);
});

test("no resource for an unknown skill, another skill's resource, or a name the skill doesn't list", () => {
  expect(activateHashSkill("unknown")).toBeUndefined();
  expect(activateHashSkill("toString")).toBeUndefined();
  for (const [skillName, relativeName] of [
    ["unknown", "references/mapping.md"],
    ["constructor", "references/mapping.md"],
    ["modelling", "references/docs.md"],
    ["eliciting", "references/mapping.md"],
    ["modelling", "references/missing.md"],
    ["modelling", "SKILL.md"],
    ["modelling", "../petrinaut/references/docs.md"],
    ["modelling", "./references/mapping.md"],
    ["modelling", "../../prompts/system.md"],
    ["modelling", "/etc/hosts"],
    ["modelling", ""],
  ] as const)
    expect(readHashSkillResource(skillName, relativeName)).toBeUndefined();
});
