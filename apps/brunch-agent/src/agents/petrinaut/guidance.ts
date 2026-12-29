import {
  defineSkill,
  useInstruction,
  useModel,
  useSkill,
  useTool,
} from "@flue/runtime";

import { brunchTools } from "@hashintel/brunch-agent";
import { readHashSkillResource } from "@hashintel/brunch-agent/agent/hash-guidance";
import eliciting from "@hashintel/brunch-agent/agent/hash-guidance/skills/eliciting/SKILL.md";

import { interviewBudgetInstruction } from "../shared/interview-budget-instruction.ts";
import { createLedgerTools } from "../shared/ledger-tools.ts";
import { createOfferAnswersTool } from "../shared/offer-answers.ts";
import { createQueryBasisTool } from "../shared/query-basis.ts";
import { selectionInstruction } from "../shared/selection-instruction.ts";
import { wordsInstruction } from "../shared/words-instruction.ts";
import system from "./prompts/system.md?raw";
// `instructions.md`, not `SKILL.md`: Flue refuses `SKILL.md?raw` in the dev server.
import modellingInstructions from "./skills/modelling/instructions.md?raw";
import experimentConfiguration from "./skills/modelling/references/experiment-configuration.md?raw";
import petrinautInstructions from "./skills/petrinaut/instructions.md?raw";
import docs from "./skills/petrinaut/references/docs.md?raw";
import examples from "./skills/petrinaut/references/examples.md?raw";
import experiments from "./skills/petrinaut/references/experiments.md?raw";

import type {
  LedgerHistory,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

/** One reference this agent shares with the HASH agent, from the library's copy. */
const sharedReference = (skillName: string, relativeName: string) => {
  const text = readHashSkillResource(skillName, relativeName);
  if (text === undefined)
    throw new Error(
      `The packaged ${skillName} skill has no resource ${relativeName}.`,
    );
  return text;
};

const modelling = defineSkill({
  name: "modelling",
  description:
    "Maps the operational account to a Petrinaut SDCPN, and revises, checks and delivers it. Use before any net mutation, net revision, construction-led analysis, experiment proposal or net delivery.",
  instructions: modellingInstructions,
  files: {
    "references/checks.md": sharedReference(
      "modelling",
      "references/checks.md",
    ),
    "references/experiment-configuration.md": experimentConfiguration,
    "references/mapping.md": sharedReference(
      "modelling",
      "references/mapping.md",
    ),
  },
});

const petrinaut = defineSkill({
  name: "petrinaut",
  description:
    "Using the Petrinaut tools and writing net code. Use before the first net change, before writing lambda, kernel, dynamics, visualizer or scenario code, before writing the expression of a metric or a constraint, before drafting or creating an experiment, and when the USER asks how something in the Petrinaut UI works.",
  instructions: petrinautInstructions,
  files: {
    "references/docs.md": docs,
    "references/examples.md": examples,
    "references/experiments.md": experiments,
    "references/expressions.md": sharedReference(
      "petrinaut",
      "references/expressions.md",
    ),
  },
});

/**
 * Everything the model reads, and every tool that writes or reads the Ledger.
 * Besides the system prompt it mounts an instruction only for host context, an
 * interview allowance, preferred spellings or the editor's selection:
 * Petrinaut, runtime, experiment and `query_basis` guidance live in the skills
 * and tool descriptions instead.
 */
export const useGuidance = (
  model: string,
  options: Parameters<typeof useModel>[1],
  readHistory: () => Promise<LedgerHistory>,
  /**
   * The current submission's allowance and selection, and the conversation's
   * spellings.
   */
  hostContext: PetrinautSubmissionContext,
) => {
  useModel(model, options);
  // Flue instructions are conditional contributions, not React hook slots;
  // an empty instruction is invalid, so an absent one is omitted.
  for (const instruction of [
    interviewBudgetInstruction(hostContext.interviewBudget),
    wordsInstruction(hostContext.words ?? []),
    selectionInstruction(hostContext.selection ?? [], {
      basisQueryTool: brunchTools.queryBasis,
    }),
  ])
    if (instruction) useInstruction(instruction);
  useSkill(eliciting);
  useSkill(modelling);
  useSkill(petrinaut);
  for (const tool of createLedgerTools(readHistory)) useTool(tool);
  useTool(createOfferAnswersTool(readHistory));
  return {
    system: system.trim(),
    createQueryBasisTool,
  };
};
