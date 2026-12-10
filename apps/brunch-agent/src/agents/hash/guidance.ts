import { useInstruction, useModel, useSkill, useTool } from "@flue/runtime";

import {
  brunchTools,
  ledgerAppendSchemaWith,
  originSchemaWith,
} from "@hashintel/brunch-agent";
import { migrateLegacyComponentKeys } from "@hashintel/petrinaut-core";

import { latestNetDefinition } from "../../shared/conversation/net-changes.ts";
import { shortElementIdsIn } from "../../shared/conversation/short-element-ids.ts";
import { interviewBudgetInstruction } from "../shared/interview-budget-instruction.ts";
import { createLedgerTools } from "../shared/ledger-tools.ts";
import { createQueryBasisTool } from "../shared/query-basis.ts";
import { wordsInstruction } from "../shared/words-instruction.ts";
import system from "./prompts/system.md?raw";
import eliciting from "./skills/eliciting/SKILL.md";
import hashGraph from "./skills/hash-graph/SKILL.md";
import modelling from "./skills/modelling/SKILL.md";
import petrinaut from "./skills/petrinaut/SKILL.md";

import type { FlueConversationSnapshot } from "@flue/sdk";
import type { PetrinautSubmissionContext } from "@hashintel/brunch-agent";

/** The `evidenced` origin here: what the agent reads from HASH counts too. */
export const hashEvidencedDescription =
  "It is in material the USER shared, such as a log or a document, or in records of the USER's own organisation that the agent read from HASH. What a tool computed, such as a run or an optimization, is not evidence for the account: record what it showed in a reflection.";

const hashLedgerAppendSchema = ledgerAppendSchemaWith({
  origin: originSchemaWith({ evidencedDescription: hashEvidencedDescription }),
});

/**
 * Everything the model reads, and every tool that writes or reads the Ledger.
 * Besides the system prompt it mounts an instruction only for host context, an
 * interview allowance or preferred spellings:
 * Petrinaut, HASH graph, runtime, experiment and `ledger_query_basis`
 * guidance live in the skills and tool descriptions instead. Its Ledger map
 * and basis query take HASH's names.
 */
export const useGuidance = (
  model: string,
  options: Parameters<typeof useModel>[1],
  readHistory: () => Promise<FlueConversationSnapshot>,
  /** The current submission's allowance and the conversation's spellings. */
  hostContext: PetrinautSubmissionContext,
) => {
  useModel(model, options);
  // Flue instructions are conditional contributions, not React hook slots;
  // an empty instruction is invalid, so an absent one is omitted.
  for (const instruction of [
    interviewBudgetInstruction(hostContext.interviewBudget),
    wordsInstruction(hostContext.words ?? []),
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
    {
      shortElementIdsOf: shortElementIdsIn,
      latestNetOf: (snapshot) => {
        // A stored view can list its components under `subnets`: it is read
        // the way a file is, as `ledger_query_basis` reads it.
        const latest = latestNetDefinition(snapshot);
        return latest && migrateLegacyComponentKeys(latest.definition);
      },
    },
  ))
    useTool(tool);
  return {
    system: system.trim(),
    createQueryBasisTool: (
      options: Omit<
        Parameters<typeof createQueryBasisTool>[0],
        "name" | "shortElementIdsOf"
      >,
    ) =>
      createQueryBasisTool({
        ...options,
        name: brunchTools.ledgerQueryBasis,
        shortElementIdsOf: shortElementIdsIn,
      }),
  };
};
