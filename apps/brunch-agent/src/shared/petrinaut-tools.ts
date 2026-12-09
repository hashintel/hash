/**
 * The Petrinaut browser tools every Brunch agent mounts in a document-bound
 * conversation: the canonical catalogue, the filtered net readers and the
 * reviewed experiment draft, each executed through the browser-call rendezvous.
 * The agent's own guidance says when to use them; nothing is mounted here.
 */

import { useInitialData, useTool } from "@flue/runtime";

import {
  isNetChangeToolName,
  type LedgerHistory,
  type SdcpnInitialData,
} from "@hashintel/brunch-agent";

import { createDraftExperimentTool } from "./petrinaut-tools/draft-experiment.ts";
import { createNetChangeTool } from "./petrinaut-tools/net-change.ts";
import {
  asyncCanonicalPetrinautTools,
  netReaderTools,
} from "./petrinaut-tools/petrinaut-construction.ts";

import type { BrowserToolExecutor } from "./conversation/browser-tool-executor.ts";
import type { TurnShape } from "./turn-shape.ts";

/** Petrinaut's canonical tools, each executed through the browser-call rendezvous. */
export { asyncCanonicalPetrinautTools };

type SdcpnToolOptions = {
  readonly executeBrowserTool?: BrowserToolExecutor;
  readonly authorizeDraft?: Parameters<
    typeof createDraftExperimentTool
  >[0]["authorizeDraft"];
  /**
   * In a three-move turn, `net_change` stands in the catalogue where the
   * first net-change tool stood, in place of every net-change tool.
   */
  readonly netChange?: {
    readonly turnShape: TurnShape;
    readonly readHistory: () => Promise<LedgerHistory>;
  };
};

/**
 * The canonical catalogue, with `net_change` in place of the net-change
 * tools when the turn has three moves.
 */
const canonicalTools = (
  execute: BrowserToolExecutor,
  netChange: SdcpnToolOptions["netChange"],
) => {
  const tools = asyncCanonicalPetrinautTools(execute);
  if (netChange?.turnShape !== "three-move") return tools;
  const first = tools.findIndex(({ name }) => isNetChangeToolName(name));
  if (first === -1) throw new Error("The catalogue has no net-change tool.");
  const kept = tools.filter(({ name }) => !isNetChangeToolName(name));
  return [
    ...kept.slice(0, first),
    createNetChangeTool({ execute, readHistory: netChange.readHistory }),
    ...kept.slice(first),
  ];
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
      }),
    );
    for (const tool of canonicalTools(
      options.executeBrowserTool,
      options.netChange,
    ))
      useTool(tool);
    for (const tool of netReaderTools(options.executeBrowserTool))
      useTool(tool);
  }
};
