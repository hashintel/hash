import { defineSkill } from "@flue/runtime";

import {
  reflectionDescriptions,
  type ReflectionDescriptions,
} from "@hashintel/brunch-agent";

import { commitToolDescription } from "../shared/ledger-tools.ts";
import system from "./prompts/system.md?raw";
import modellingChecks from "./skills/modelling/references/checks.md?raw";
import modellingExperimentConfiguration from "./skills/modelling/references/experiment-configuration.md?raw";
import modellingMapping from "./skills/modelling/references/mapping.md?raw";
import modellingSkill from "./skills/modelling/SKILL.md?raw";
import petrinautDocs from "./skills/petrinaut/references/docs.md?raw";
import petrinautExamples from "./skills/petrinaut/references/examples.md?raw";
import petrinautExperiments from "./skills/petrinaut/references/experiments.md?raw";
import petrinautSkill from "./skills/petrinaut/SKILL.md?raw";

/**
 * What the Petrinaut agent reads in a three-move turn: the closing-commit
 * texts, each with the passages that place the account, a step's reasons and
 * the checks in their own moves. Each passage must occur exactly once in the
 * text it changes, so a rewording of the original fails when the texts are
 * built, at start-up with the setting on, instead of silently leaving the old
 * instruction in place. With the setting off nothing here is built.
 */
interface Passage {
  readonly where: string;
  readonly before: string;
  readonly after: string;
}

const replaceOnce = (text: string, { where, before, after }: Passage) => {
  const count = text.split(before).length - 1;
  if (count !== 1)
    throw new Error(
      `The ${where} should hold its passage once, but holds it ${count} times.`,
    );
  return text.replace(before, () => after);
};

const systemCommit: Passage = {
  where: "system prompt",
  before:
    "Put everything one exchange yields in one commit call, and close the exchange with one response that carries your reply to the _user_ and that commit with `endTurn` set: the reply first, then the call.",
  after:
    "At the start of an exchange that brings new account from the _user_, commit that account before any net change, in a commit call without `endTurn`: its claims, entities and gaps, and what they supersede. Give the reason for a step's net changes in the same `net_change` call as the changes, citing by ID the claims and entities it rests on instead of restating them. Close the exchange with one response that carries your reply to the _user_ and the closing commit with `endTurn` set: the reply first, then the call. The closing commit records what the exchange's checks and runs showed: the obligations they owe and those they discharge, and any claim or gap a check surfaced. It does not restate a reason a `net_change` call already gave.",
};

const commitReflection: Passage = {
  where: "ledger_commit description",
  before:
    "In reflection text give the reasons behind accepted net changes and what observed net elements represent, not the change itself, which the net's names and descriptions already carry;",
  after:
    "The reason for a step's net changes goes with them in that step's net_change call, which cites claims and entities by ID. Reflections here are for what a check or run shows, and for a reason that spans several steps; in reflection text give that, not a reason a net_change call already gave, nor the change itself, which the net's names and descriptions already carry;",
};

const commitReflectionText: Passage = {
  where: "ledger_commit reflection text description",
  before:
    "The reflection itself: why an accepted change was made, what referenced net elements represent, and any consequential approximation or omission,",
  after:
    "The reflection itself: what a check or run shows of the referenced net elements, or a reason that spans several steps' net changes, and any consequential approximation or omission,",
};

const commitReflectionPayload: Passage = {
  where: "ledger_commit reflection payload description",
  before:
    "Reflect on the constructed net: an accepted change, what net elements represent, or a consequential approximation or omission.",
  after:
    "Reflect on the constructed net: what a check or run shows, a reason spanning several steps' net changes, or a consequential approximation or omission.",
};

const modellingReflections: Passage = {
  where: "modelling skill",
  before:
    "Every accepted step of net changes gets a reflection in the exchange's commit, made after its net steps, anchored to the net elements the step created or changed and to the claims they carry: why the change was made, what those elements represent, and any stand-in, inference, default, approximation, revision or target loss, with what it affects. The net's names and descriptions already say what changed; do not restate them. An exchange that changes nothing in the net gets no reflection unless leaving it unchanged is itself a modelling decision. Where a result will rest on one of these, the same commit records an obligation naming the run that would test it; a reflection that cites a run's observed result discharges the obligations that run met.",
  after:
    "Commit the account an exchange brings before building on it: at the exchange's start, before any net change, commit the claims, entities and gaps from the USER's message, without endTurn. In that commit, supersede each earlier claim or gap the message corrects or partly answers, naming it by the ID its commit's receipt gave, and record as a gap whatever of it the message leaves open. Every step of net changes then carries its reflections in its own `net_change` call, each naming the changes it explains by position and citing by ID the claims and entities they carry, without restating them: why the change was made, what those elements represent, and any stand-in, inference, default, approximation, revision or target loss, with what it affects. A reflection may name a group of changes that shares a reason. A change whose reason needs no words may go unnamed. The net's names and descriptions already say what changed; do not restate them. An exchange that changes nothing in the net gets no reflection unless leaving it unchanged is itself a modelling decision. The exchange's closing commit records what its checks and runs showed: where a result will rest on one of these, an obligation naming the run that would test it; for an inspection or run made in the exchange, its obligation and a reflection citing the observed result, which discharges it; and any claim or gap a check surfaced. It does not restate a reason a `net_change` call already gave.",
};

const petrinautFragment: Passage = {
  where: "petrinaut skill",
  before:
    "Send one bounded connected fragment in one step, as parallel mutation calls in dependency order: the types, parameters and differential equations it needs; then places and transitions; then arcs. The host runs a step's calls in that order. You choose every new ID, so the calls that build one fragment do not depend on each other's results.",
  after:
    "Send one bounded connected fragment in one step, as one `net_change` call whose changes are in dependency order: the types, parameters and differential equations it needs; then places and transitions; then arcs. The host applies a call's changes in that order. You choose every new ID, so the changes that build one fragment do not depend on each other's results.",
};

const petrinautRenameTool: Passage = {
  where: "petrinaut skill",
  before: "rename the net using the setNetTitle tool.",
  after: "rename the net with a `setNetTitle` change in a `net_change` call.",
};

const petrinautTitleStep: Passage = {
  where: "petrinaut skill",
  before: "call `setNetTitle` with a concise",
  after: "make a `setNetTitle` change in a `net_change` call with a concise",
};

const frontmatterPattern =
  /^---\nname: (?<name>.+)\ndescription: (?<description>.+)\n---\n(?<body>[\s\S]*)$/;

/** A packaged skill's `SKILL.md`, as a definition with `passages` applied to its body in order. */
const skillWith = (
  markdown: string,
  passages: readonly [Passage, ...Passage[]],
  files: Record<string, string>,
) => {
  const parts = frontmatterPattern.exec(markdown)?.groups;
  if (
    parts?.name === undefined ||
    parts.description === undefined ||
    parts.body === undefined
  )
    throw new Error(`The ${passages[0].where} has no name and description.`);
  return defineSkill({
    name: parts.name,
    description: parts.description,
    instructions: passages.reduce(replaceOnce, parts.body),
    files,
  });
};

/** Build what a three-move turn reads; throws if a source passage has changed. */
export const buildThreeMoveTexts = () => ({
  system: replaceOnce(system, systemCommit).trim(),
  commitDescription: replaceOnce(commitToolDescription, commitReflection),
  reflectionDescriptions: {
    description: replaceOnce(
      reflectionDescriptions.description,
      commitReflectionPayload,
    ),
    text: replaceOnce(reflectionDescriptions.text, commitReflectionText),
  } satisfies ReflectionDescriptions,
  modellingSkill: skillWith(modellingSkill, [modellingReflections], {
    "references/checks.md": modellingChecks,
    "references/experiment-configuration.md": modellingExperimentConfiguration,
    "references/mapping.md": modellingMapping,
  }),
  petrinautSkill: skillWith(
    petrinautSkill,
    [petrinautFragment, petrinautRenameTool, petrinautTitleStep],
    {
      "references/docs.md": petrinautDocs,
      "references/examples.md": petrinautExamples,
      "references/experiments.md": petrinautExperiments,
    },
  ),
});

export type ThreeMoveTexts = ReturnType<typeof buildThreeMoveTexts>;
