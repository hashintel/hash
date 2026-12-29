import {
  isSDCPNEqual,
  mutationActionInputSchemas,
  type PetrinautAiMutationToolName,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { netElementLookupOf } from "../../../contracts/hosts/petrinaut/net-element-lookup";
import {
  type AiToolCall,
  type AiToolOutput,
  summarizePetrinautAiToolCall,
  toBlockedOutput,
  toPetrinautAiToolOutput,
} from "./tool-summaries";

import type {
  EditResult,
  PluginDocument,
  PluginEdits,
} from "@hashintel/petrinaut/ui/plugin";

type PetrinautAiMutationCall = Extract<
  AiToolCall,
  { toolName: PetrinautAiMutationToolName }
>;

/**
 * Synchronous host boundary for canonical mutations, not commands or title changes.
 */
export type PetrinautAiMutationExecutor = (
  mutation: Extract<AiToolCall, { toolName: PetrinautAiMutationToolName }> & {
    toolCallId: string;
    /** May be called once, only before the executor returns. */
    execute: () => AiToolOutput;
  },
) => AiToolOutput;

/**
 * Why a create may not take the ID it was given: the elements of the net that
 * already hold it. Petrinaut refuses an edit that gives an ID another object
 * of the document holds, but it refuses by throwing, and a thrown tool reaches
 * the model without its message. This check refuses first, with a reason the
 * model can act on: the ID and the kind of element that holds it. It covers
 * the `add` tools whose input carries a top-level `id`, against every holder
 * but a type element. A type element is neither checked nor a holder, whether
 * added on its own or with its type: its ID is its own among the elements of
 * its type, so two types may each hold an element with the same ID, a place
 * may hold a type element's ID, and one that another element of its own type
 * holds is left to Petrinaut. IDs nested in other creates, such as a
 * component's contents, are not checked either.
 */
const duplicateIdReason = (
  { toolName, input }: PetrinautAiMutationCall,
  definition: SDCPN,
): string | undefined => {
  const id = "id" in input ? input.id : undefined;
  if (!toolName.startsWith("add") || typeof id !== "string") {
    return undefined;
  }
  // A type element's ID is its own among its type's elements, outside the
  // document-wide ID space the `add` tools draw from.
  const holders = netElementLookupOf(definition)({ id }).filter(
    ({ kind }) => kind !== "typeElement",
  );
  if (holders.length === 0) {
    return undefined;
  }
  const described = holders.map(({ kind }) => {
    const words = kind.replace(
      /[A-Z]/g,
      (letter) => ` ${letter.toLowerCase()}`,
    );
    return `${/^[aeiou]/.test(words) ? "an" : "a"} ${words}`;
  });
  return `Not added: the ID "${id}" already belongs to ${described.join(" and ")}. Give the new element a different ID.`;
};

/**
 * Execute one canonical mutation while Petrinaut owns its no-op detection and
 * model-facing output. Hosts may observe around this synchronous boundary,
 * but do not need a full editor instance to use it. An edit the plugin API
 * refuses, such as on a read-only editor, reports `applied: false` with the
 * refusal and never a change.
 */
export const executePetrinautAiMutation = ({
  aiToolCall,
  getDefinition,
  edit,
}: {
  aiToolCall: PetrinautAiMutationCall;
  getDefinition: () => SDCPN;
  edit: PluginEdits;
}): AiToolOutput => {
  const definition = getDefinition();

  if (!Object.hasOwn(mutationActionInputSchemas, aiToolCall.toolName)) {
    throw new Error(`Unsupported Petrinaut mutation: ${aiToolCall.toolName}`);
  }

  const duplicateReason = duplicateIdReason(aiToolCall, definition);
  if (duplicateReason !== undefined) {
    return { applied: false, reason: duplicateReason };
  }

  const summary = summarizePetrinautAiToolCall(aiToolCall, { definition });
  const callback = edit[aiToolCall.toolName] as (
    input: typeof aiToolCall.input,
  ) => EditResult;
  const result = callback(aiToolCall.input);
  if (!result.applied) {
    return toBlockedOutput(result.reason);
  }

  // Only the unchanged document is observed here. The mutation may have
  // declined for a reason narrower than "already present" (an arc between the
  // same endpoints with a different weight, for one), so the reason must not
  // claim the requested state exists.
  if (isSDCPNEqual(definition, getDefinition())) {
    return {
      applied: false,
      reason: `${summary.title} left the document unchanged.`,
    };
  }

  return toPetrinautAiToolOutput(summary);
};

const applyMutation = ({
  aiToolCall,
  document,
}: {
  aiToolCall: PetrinautAiMutationCall;
  document: Pick<PluginDocument, "net" | "edit">;
}): AiToolOutput =>
  executePetrinautAiMutation({
    aiToolCall,
    getDefinition: () => document.net.get(),
    edit: document.edit,
  });

export const applyPetrinautAiMutation = ({
  aiToolCall,
  document,
  toolCallId,
  executeMutation,
}: Parameters<typeof applyMutation>[0] & {
  toolCallId?: string;
  executeMutation?: PetrinautAiMutationExecutor;
}): AiToolOutput => {
  if (!executeMutation) return applyMutation({ aiToolCall, document });
  if (!toolCallId)
    throw new Error("A mutation executor requires a tool call ID.");

  let active = true;
  let executed = false;
  try {
    return executeMutation({
      ...aiToolCall,
      toolCallId,
      execute: () => {
        if (!active) throw new Error("Mutation execution must be synchronous.");
        if (executed) throw new Error("A mutation may execute only once.");
        executed = true;
        return applyMutation({ aiToolCall, document });
      },
    });
  } finally {
    // Even a throwing host cannot retain work beyond this generation's turn.
    active = false;
  }
};
