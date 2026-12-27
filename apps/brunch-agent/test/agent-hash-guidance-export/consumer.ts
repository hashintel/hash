/**
 * A plain Node consumer of `@hashintel/brunch-agent/agent/hash-guidance`, as a
 * Node-only host such as the HASH agent server would write one: checked with
 * NodeNext resolution and no DOM, and run by Node itself, which loads the
 * built package by its name. `agent-hash-guidance-export.test.ts` does both.
 */
import {
  activateHashSkill,
  type HashSkill,
  type HashSkillActivation,
  hashSkills,
  hashSystemPrompt,
  readHashSkillResource,
} from "@hashintel/brunch-agent/agent/hash-guidance";

type IsAny<Type> = 0 extends 1 & Type ? true : false;

// Fails to compile if the entry's types collapse to `any`.
const promptIsTyped: IsAny<typeof hashSystemPrompt> = false;
const skillIsTyped: IsAny<HashSkill> = false;
const activationIsTyped: IsAny<HashSkillActivation> = false;
const resourceIsTyped: IsAny<ReturnType<typeof readHashSkillResource>> = false;

// @ts-expect-error A resource may be missing, so it is not always text.
const alwaysText: string = readHashSkillResource("modelling", "mapping.md");
// @ts-expect-error No field of that name.
const nonexistent: unknown = hashSkills[0]?.path;

process.stdout.write(
  JSON.stringify({
    resolved: import.meta
      .resolve("@hashintel/brunch-agent/agent/hash-guidance"),
    typed: [promptIsTyped, skillIsTyped, activationIsTyped, resourceIsTyped],
    systemPrompt: hashSystemPrompt,
    skillNames: hashSkills.map(({ name }) => name),
    modelling: activateHashSkill("modelling"),
    mapping: readHashSkillResource("modelling", "references/mapping.md"),
    otherSkillsResource:
      readHashSkillResource("modelling", "references/docs.md") ?? null,
    alwaysText,
    nonexistent: nonexistent ?? null,
  }),
);
