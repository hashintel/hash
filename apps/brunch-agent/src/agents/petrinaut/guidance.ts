import { useInstruction, useModel, useSkill, useTool } from "@flue/runtime";

import {
  ledgerAppendSchemaWith,
  originSchema,
  reflectionSchemaWith,
} from "@hashintel/brunch-agent";

import { interviewBudgetInstruction } from "../shared/interview-budget-instruction.ts";
import {
  createLedgerCommitTool,
  createLedgerCompileTool,
  createLedgerTools,
} from "../shared/ledger-tools.ts";
import { createOfferAnswersTool } from "../shared/offer-answers.ts";
import { createQueryBasisTool } from "../shared/query-basis.ts";
import { wordsInstruction } from "../shared/words-instruction.ts";
import system from "./prompts/system.md?raw";
import { selectionInstruction } from "./selection-instruction.ts";
import eliciting from "./skills/eliciting/SKILL.md";
import modelling from "./skills/modelling/SKILL.md";
import petrinaut from "./skills/petrinaut/SKILL.md";
import {
  threeMoveCommitDescription,
  threeMoveModellingSkill,
  threeMovePetrinautSkill,
  threeMoveReflectionDescriptions,
  threeMoveSystem,
} from "./three-move-text.ts";

import type { TurnShape } from "../../shared/turn-shape.ts";
import type {
  LedgerHistory,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

/**
 * Everything the model reads, and every tool that writes or reads the Ledger.
 * Besides the system prompt it mounts an instruction only for host context, an
 * interview allowance, preferred spellings or the editor's selection:
 * Petrinaut, runtime, experiment and `query_basis` guidance live in the skills
 * and tool descriptions instead. A three-move turn reads the same guidance
 * with its passages on where the account, a step's reasons and the checks go.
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
  turnShape: TurnShape,
) => {
  const threeMove = turnShape === "three-move";
  useModel(model, options);
  // Flue instructions are conditional contributions, not React hook slots;
  // an empty instruction is invalid, so an absent one is omitted.
  for (const instruction of [
    interviewBudgetInstruction(hostContext.interviewBudget),
    wordsInstruction(hostContext.words ?? []),
    selectionInstruction(hostContext.selection ?? []),
  ])
    if (instruction) useInstruction(instruction);
  useSkill(eliciting);
  useSkill(threeMove ? threeMoveModellingSkill : modelling);
  useSkill(threeMove ? threeMovePetrinautSkill : petrinaut);
  for (const tool of threeMove
    ? [
        createLedgerCommitTool(readHistory, {
          input: ledgerAppendSchemaWith({
            origin: originSchema,
            reflection: reflectionSchemaWith({
              descriptions: threeMoveReflectionDescriptions,
            }),
          }),
          description: threeMoveCommitDescription,
        }),
        createLedgerCompileTool(readHistory),
      ]
    : createLedgerTools(readHistory))
    useTool(tool);
  useTool(createOfferAnswersTool(readHistory));
  return {
    system: threeMove ? threeMoveSystem : system.trim(),
    createQueryBasisTool,
  };
};
