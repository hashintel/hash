/**
 * The HASH agent's guidance as plain text, for a host that mounts it without
 * Flue: the system prompt, the four skills in the order the Brunch app mounts
 * them, each skill's instructions with the names of its resources, and a
 * reader for one resource a skill names. The Brunch app mounts the same files
 * natively, through `@hashintel/brunch-agent/agent/hash-guidance/skills/*`.
 * Its Petrinaut agent mounts `eliciting` from there too, and reads the
 * references both agents share through `readHashSkillResource`.
 *
 * Every file is read from this package's own copy, found through that public
 * skill export, so the module reads the same files whether it runs from the
 * built package or bundled into a host. A lookup reads only a resource its
 * skill names below.
 */
import { readFileSync } from "node:fs";

/** One skill as the model first sees it, before activating it. */
export interface HashSkill {
  readonly name: string;
  readonly description: string;
}

/** What activating a skill gives the model. */
export interface HashSkillActivation {
  readonly name: string;
  /** The instructions, without the frontmatter. */
  readonly instructions: string;
  /** The skill's resources, relative to its directory, each read on request. */
  readonly resources: readonly string[];
}

/** Each skill, in mounting order, with the resources its directory holds. */
const skillResources = new Map<string, readonly string[]>([
  ["eliciting", []],
  [
    "modelling",
    [
      "references/checks.md",
      "references/experiment-configuration.md",
      "references/mapping.md",
    ],
  ],
  [
    "petrinaut",
    [
      "references/docs.md",
      "references/examples.md",
      "references/experiments.md",
      "references/expressions.md",
    ],
  ],
  ["hash-graph", []],
]);

const skillFile = (name: string) =>
  new URL(
    import.meta.resolve(
      `@hashintel/brunch-agent/agent/hash-guidance/skills/${name}/SKILL.md`,
    ),
  );

const readText = (url: URL) => readFileSync(url, "utf8");

/** Frontmatter and body, split as Flue splits a `SKILL.md`. */
const skillMarkdownPattern =
  /^---\s*\r?\n(?<frontmatter>[\s\S]*?)\r?\n---\s*(?:\r?\n|$)(?<body>[\s\S]*)$/;

/**
 * The value of the frontmatter's first `field:` line, to the end of that
 * line. Any line terminator ends a line, as `$` ends one in a multiline
 * pattern.
 */
const frontmatterField = (frontmatter: string, field: string) => {
  const prefix = `${field}:`;
  const value = frontmatter
    .split(/[\n\r\u2028\u2029]/u)
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length);
  if (value === undefined || value.trim() === "")
    throw new Error(`HASH skill frontmatter has no ${field}.`);
  return value.trim();
};

const skills = [...skillResources].map(([directoryName, resources]) => {
  const markdown = readText(skillFile(directoryName));
  const parts = skillMarkdownPattern.exec(markdown)?.groups;
  if (parts?.frontmatter === undefined)
    throw new Error(`HASH skill ${directoryName} has no frontmatter.`);
  return {
    name: frontmatterField(parts.frontmatter, "name"),
    description: frontmatterField(parts.frontmatter, "description"),
    instructions: (parts.body ?? "").trim(),
    resources,
    directory: new URL(".", skillFile(directoryName)),
  };
});

/** The HASH agent's system prompt. */
export const hashSystemPrompt: string = readText(
  new URL("../../prompts/system.md", skillFile("eliciting")),
).trim();

/** The HASH agent's skills, in the order the model is offered them. */
export const hashSkills: readonly HashSkill[] = skills.map(
  ({ name, description }) => ({ name, description }),
);

const skillNamed = (name: string) =>
  skills.find((skill) => skill.name === name);

/** The named skill's instructions and resource names; nothing for another name. */
export const activateHashSkill = (
  name: string,
): HashSkillActivation | undefined => {
  const skill = skillNamed(name);
  if (!skill) return undefined;
  return {
    name: skill.name,
    instructions: skill.instructions,
    // A copy: the caller's list never changes which resources the skill lists.
    resources: [...skill.resources],
  };
};

/**
 * The text of one resource the named skill lists, by its name relative to the
 * skill; nothing for a name the skill doesn't list.
 */
export const readHashSkillResource = (
  skillName: string,
  relativeName: string,
): string | undefined => {
  const skill = skillNamed(skillName);
  return skill?.resources.includes(relativeName)
    ? readText(new URL(relativeName, skill.directory))
    : undefined;
};
