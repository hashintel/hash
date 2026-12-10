/**
 * The Petrinaut browser tools every Brunch agent mounts in a document-bound
 * conversation: the canonical catalogue, the filtered net readers and the
 * reviewed experiment draft, each executed through the browser-call rendezvous.
 * The agent's own guidance says when to use them; nothing is mounted here.
 */

import { useInitialData, useTool } from "@flue/runtime";

import { type SdcpnInitialData } from "@hashintel/brunch-agent";

import { createDraftExperimentTool } from "./petrinaut-tools/draft-experiment.ts";
import {
  asyncCanonicalPetrinautTools,
  netReaderTools,
} from "./petrinaut-tools/petrinaut-construction.ts";

import type { BrowserToolExecutor } from "./conversation/browser-tool-executor.ts";
import type { FlueConversationSnapshot } from "@flue/sdk";

/** Petrinaut's canonical tools, each executed through the browser-call rendezvous. */
export { asyncCanonicalPetrinautTools };

type SdcpnToolOptions = {
  readonly executeBrowserTool?: BrowserToolExecutor;
  /**
   * The conversation's canonical history. When given, the canonical tools
   * and the experiment draft take short element IDs and resolve them from it
   * before issuing a call.
   */
  readonly history?: () => Promise<FlueConversationSnapshot>;
  readonly authorizeDraft?: Parameters<
    typeof createDraftExperimentTool
  >[0]["authorizeDraft"];
};

/** Mounts the Petrinaut browser tools in a document-bound conversation. */
export const usePetrinautTools = (options?: SdcpnToolOptions): void => {
  const initialData = useInitialData<SdcpnInitialData>();
  if (initialData) {
    if (!options?.authorizeDraft)
      throw new Error(
        "A document-bound conversation requires draft history authorization.",
      );
    if (!options.executeBrowserTool)
      throw new Error(
        "A document-bound conversation requires browser tool execution.",
      );
    useTool(
      createDraftExperimentTool({
        authorizeDraft: options.authorizeDraft,
        executeBrowserTool: options.executeBrowserTool,
        ...(options.history === undefined ? {} : { history: options.history }),
      }),
    );
    for (const tool of asyncCanonicalPetrinautTools(
      options.executeBrowserTool,
      options.history === undefined ? {} : { history: options.history },
    ))
      useTool(tool);
    for (const tool of netReaderTools(options.executeBrowserTool))
      useTool(tool);
  }
};
