import { defineTool } from "@flue/runtime";

import {
  brunchTools,
  draftPetrinautExperimentInputSchema,
} from "@hashintel/brunch-agent";

import {
  browserResultEnvelope,
  type BrowserToolExecutor,
} from "../conversation/browser-tool-executor.ts";

/**
 * Drafts one experiment for this conversation. The server resolves the
 * canonical read from history, not from model-authored identities, then issues
 * the proposal to the browser, which prepares it against the live model, shows
 * it as drafted, not run, and returns that preparation as this call's result.
 * Nothing here starts a run.
 */
export const createDraftExperimentTool = (options: {
  authorizeDraft: (toolCallId: string) => Promise<void>;
  executeBrowserTool: BrowserToolExecutor;
}) =>
  defineTool({
    name: brunchTools.draftPetrinautExperiment,
    description:
      "Draft one experiment from the latest canonical getLatestNetDefinition read in this conversation. Use the scenario, scenario parameter and metric IDs that read shows, written exactly. The browser prepares the proposal against the live model and shows it as drafted, not run, with Run and Dismiss; the person starts it. Carry every restriction the request cannot enforce in `unsupported` — the request has no constraints — and never fold one into the objective. Call once per meaningful configuration; a later call supersedes the earlier draft. Do not call this to run an experiment.",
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
