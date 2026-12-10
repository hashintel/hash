import { defineTool } from "@flue/runtime";

import {
  brunchTools,
  draftPetrinautExperimentInputSchema,
} from "@hashintel/brunch-agent";

import {
  browserResultEnvelope,
  type BrowserToolExecutor,
} from "../conversation/browser-tool-executor.ts";
import {
  resolveShortIdCall,
  shortIdReferenceInputOf,
} from "./petrinaut-construction.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

/**
 * Drafts one experiment for this conversation. The server resolves the
 * canonical read from history, not from model-authored identities, then issues
 * the proposal to the browser, which prepares it against the live model, shows
 * it as drafted, not run, and returns that preparation as this call's result.
 * Nothing here starts a run.
 *
 * Given the conversation's history, the model names the scenario and metrics
 * by the short IDs its net results assign, and the server resolves them, as
 * it does for Petrinaut's tools, recording what it resolved beside the result.
 */
export const createDraftExperimentTool = (options: {
  authorizeDraft: (toolCallId: string) => Promise<void>;
  executeBrowserTool: BrowserToolExecutor;
  history?: () => Promise<FlueConversationSnapshot>;
}) => {
  const { history } = options;
  const description =
    "Draft one experiment from the latest canonical getLatestNetDefinition read in this conversation. Use saved identifiers from that read. The browser prepares the proposal against the live model and shows it as drafted, not run, with Run and Dismiss; the person starts it. Carry every restriction the request cannot enforce in `unsupported` — the request has no constraints — and never fold one into the objective. Call once per meaningful configuration; a later call supersedes the earlier draft. Do not call this to run an experiment.";
  if (history)
    return defineTool({
      name: brunchTools.draftPetrinautExperiment,
      description,
      input: shortIdReferenceInputOf({
        toolName: brunchTools.draftPetrinautExperiment,
        inputSchema: draftPetrinautExperimentInputSchema,
      }),
      async run({ data, toolCallId, signal }) {
        await options.authorizeDraft(toolCallId);
        const { input, resolvedElementIds } = await resolveShortIdCall({
          toolName: brunchTools.draftPetrinautExperiment,
          data,
          history,
          ...(signal === undefined ? {} : { signal }),
        });
        const result = await options.executeBrowserTool({
          toolName: brunchTools.draftPetrinautExperiment,
          input: draftPetrinautExperimentInputSchema.parse(input),
          toolCallId,
          signal,
          ...(resolvedElementIds === undefined ? {} : { resolvedElementIds }),
        });
        return {
          output: browserResultEnvelope(result, resolvedElementIds),
          terminate: false,
        };
      },
    });
  return defineTool({
    name: brunchTools.draftPetrinautExperiment,
    description,
    input: draftPetrinautExperimentInputSchema,
    async run({ data, toolCallId, signal }) {
      await options.authorizeDraft(toolCallId);
      const result = await options.executeBrowserTool({
        toolName: brunchTools.draftPetrinautExperiment,
        input: data,
        toolCallId,
        signal,
      });
      return { output: browserResultEnvelope(result), terminate: false };
    },
  });
};
