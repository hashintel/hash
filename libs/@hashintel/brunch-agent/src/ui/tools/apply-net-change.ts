import {
  type NetChange,
  type NetChangeBrowserOutput,
  type NetChangeInput,
  type NetChangeOutcome,
} from "../../petrinaut/net-change";
import {
  executePetrinautAiMutation,
  executeSetNetTitle,
} from "../chat/ai-assistant-panel";

import type { SDCPN } from "@hashintel/petrinaut-core";
import type {
  PluginDocument,
  PluginEdits,
} from "@hashintel/petrinaut/ui/plugin";

type AiToolCall = Parameters<
  typeof executePetrinautAiMutation
>[0]["aiToolCall"];

/** One change through the plugin's refusal-aware edits, as its own tool would run it. */
const applyChange = (
  [toolName, input]: NetChange,
  {
    getDefinition,
    edit,
    document,
  }: {
    readonly getDefinition: () => SDCPN;
    readonly edit: PluginEdits;
    readonly document: Pick<PluginDocument, "title" | "setTitle">;
  },
): NetChangeOutcome => {
  if (toolName === "setNetTitle") {
    const output = executeSetNetTitle({ input, document });
    return output.applied
      ? { status: "applied", title: output.title }
      : { status: "refused", reason: output.reason };
  }
  const output = executePetrinautAiMutation({
    aiToolCall: { toolName, input } as AiToolCall,
    getDefinition,
    edit,
  });
  if (output.applied) return { status: "applied", title: output.title };
  return "blocked" in output
    ? { status: "refused", reason: output.reason }
    : { status: "unchanged", reason: output.reason };
};

const errorReason = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Apply a `net_change` call's changes to the bound document in order, each
 * as its own document change. The first change that throws or that the
 * editor refuses stops the call: the changes before it stay, and the ones
 * after it are not attempted. A change Petrinaut reports as leaving the
 * document unchanged does not stop it. Returns each change's outcome, so a
 * call that stopped part-way settles as a normal result with the net as it
 * stands.
 */
export const applyNetChange = ({
  input,
  getDefinition,
  edit,
  document,
}: {
  readonly input: NetChangeInput;
  readonly getDefinition: () => SDCPN;
  readonly edit: PluginEdits;
  readonly document: Pick<PluginDocument, "title" | "setTitle">;
}): NetChangeBrowserOutput => {
  const outcomes: NetChangeOutcome[] = [];
  let stopped = false;
  for (const change of input.changes) {
    if (stopped) {
      outcomes.push({ status: "not-attempted" });
      continue;
    }
    let outcome: NetChangeOutcome;
    try {
      outcome = applyChange(change, { getDefinition, edit, document });
    } catch (error) {
      outcome = { status: "failed", reason: errorReason(error) };
    }
    stopped = outcome.status === "failed" || outcome.status === "refused";
    outcomes.push(outcome);
  }
  return { changes: outcomes };
};
