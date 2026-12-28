import { useInstruction, useModel, useSkill, useTool } from "@flue/runtime";

import {
  brunchTools,
  hashEvidencedDescription,
  ledgerAppendSchemaWith,
  originSchemaWith,
} from "@hashintel/brunch-agent";
import { hashSystemPrompt } from "@hashintel/brunch-agent/agent/hash-guidance";
import eliciting from "@hashintel/brunch-agent/agent/hash-guidance/skills/eliciting/SKILL.md";
import hashGraph from "@hashintel/brunch-agent/agent/hash-guidance/skills/hash-graph/SKILL.md";
import modelling from "@hashintel/brunch-agent/agent/hash-guidance/skills/modelling/SKILL.md";
import petrinaut from "@hashintel/brunch-agent/agent/hash-guidance/skills/petrinaut/SKILL.md";

import { interviewBudgetInstruction } from "../shared/interview-budget-instruction.ts";
import { createLedgerTools } from "../shared/ledger-tools.ts";
import { createOfferAnswersTool } from "../shared/offer-answers.ts";
import { createQueryBasisTool } from "../shared/query-basis.ts";
import { selectionInstruction } from "../shared/selection-instruction.ts";
import { wordsInstruction } from "../shared/words-instruction.ts";

import type {
  LedgerHistory,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";

/** HASH's Ledger entries: what the agent reads from HASH counts as evidenced too. */
const hashLedgerAppendSchema = ledgerAppendSchemaWith({
  origin: originSchemaWith({ evidencedDescription: hashEvidencedDescription }),
});

/**
 * Everything the model reads, and every tool that writes or reads the Ledger.
 * Besides the system prompt it mounts an instruction only for host context, an
 * interview allowance, preferred spellings or the editor's selection:
 * Petrinaut, HASH graph, runtime, experiment and `ledger_query_basis`
 * guidance live in the skills and tool descriptions instead. Its Ledger map
 * and basis query take HASH's names.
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
      basisQueryTool: brunchTools.ledgerQueryBasis,
    }),
  ])
    if (instruction) useInstruction(instruction);
  useSkill(eliciting);
  useSkill(modelling);
  useSkill(petrinaut);
  useSkill(hashGraph);
  for (const tool of createLedgerTools(
    readHistory,
    hashLedgerAppendSchema,
    brunchTools.ledgerQuery,
  ))
    useTool(tool);
  useTool(createOfferAnswersTool(readHistory));
  return {
    system: hashSystemPrompt,
    createQueryBasisTool: (
      options: Omit<Parameters<typeof createQueryBasisTool>[0], "name">,
    ) =>
      createQueryBasisTool({ ...options, name: brunchTools.ledgerQueryBasis }),
  };
};
