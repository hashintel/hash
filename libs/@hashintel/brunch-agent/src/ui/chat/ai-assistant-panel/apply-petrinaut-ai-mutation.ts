import {
  isSDCPNEqual,
  mutationActionInputSchemas,
  type PetrinautAiMutationToolName,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import {
  type NetElement,
  netElementLookupOf,
} from "../../../petrinaut/net-element-lookup";
import {
  type AiToolCall,
  type AiToolOutput,
  summarizePetrinautAiToolCall,
  toBlockedOutput,
  toPetrinautAiToolOutput,
} from "./tool-summaries";

import type { PetrinautAiMutationExecutor } from "./types";
import type {
  EditResult,
  PluginDocument,
  PluginEdits,
} from "@hashintel/petrinaut/ui/plugin";

type PetrinautAiMutationCall = Extract<
  AiToolCall,
  { toolName: PetrinautAiMutationToolName }
>;

/** The element's name, when the document gives it one. */
const nameOf = (
  definition: SDCPN,
  { kind, id }: NetElement,
): string | undefined => {
  const nets = [definition, ...(definition.components ?? [])];
  const named: { id: string; name: string }[] = (() => {
    switch (kind) {
      case "place":
        return nets.flatMap(({ places }) => places);
      case "transition":
        return nets.flatMap(({ transitions }) => transitions);
      case "type":
        return nets.flatMap(({ types }) => types);
      case "typeElement":
        return nets.flatMap(({ types }) =>
          types.flatMap(({ elements }) =>
            elements.map(({ elementId, name }) => ({ id: elementId, name })),
          ),
        );
      case "differentialEquation":
        return nets.flatMap(
          ({ differentialEquations }) => differentialEquations,
        );
      case "parameter":
        return nets.flatMap(({ parameters }) => parameters);
      case "componentInstance":
        return nets.flatMap(
          ({ componentInstances }) => componentInstances ?? [],
        );
      case "fusion":
        return nets.flatMap(({ fusions }) => fusions ?? []);
      case "scenario":
        return definition.scenarios ?? [];
      case "metric":
        return definition.metrics ?? [];
      case "component":
        return definition.components ?? [];
      case "arc":
        return [];
    }
  })();
  return named.find((element) => element.id === id)?.name;
};

/**
 * Why a create may not take the ID it was given: the elements of the net that
 * already hold it. Petrinaut stores the ID a create supplies without checking
 * it against the net, so two elements could share one ID and every later
 * reference would name both. This check stands in for that refusal until
 * Petrinaut refuses such a create itself, which would surface as a refused
 * edit below, and is then deleted. It covers the top-level `id` of the `add`
 * tools that take one; IDs nested in a create, such as a type's elements or
 * a component's contents, are not checked.
 */
const duplicateIdReason = (
  { toolName, input }: PetrinautAiMutationCall,
  definition: SDCPN,
): string | undefined => {
  const id = "id" in input ? input.id : undefined;
  if (!toolName.startsWith("add") || typeof id !== "string") {
    return undefined;
  }
  const holders = netElementLookupOf(definition)({ id });
  if (holders.length === 0) {
    return undefined;
  }
  const described = holders.map((holder) => {
    const name = nameOf(definition, holder);
    return name === undefined
      ? `the ${holder.kind}`
      : `the ${holder.kind} "${name}"`;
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
