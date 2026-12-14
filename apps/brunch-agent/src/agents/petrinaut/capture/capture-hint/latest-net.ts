import {
  browserToolFacts,
  type NetStructure,
  readRecordedCall,
} from "@hashintel/brunch-agent";

import { netResultView } from "../../../../shared/conversation/net-view.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

/**
 * A recorded tool output that has the shape of a settled browser result.
 * Its output and metadata are not checked to be JSON: history comes from
 * JSON, and the hint measures the net it takes from them before reading it.
 */
const envelopeOf = (
  value: unknown,
): { readonly output: unknown; readonly metadata: unknown } | undefined =>
  typeof value === "object" &&
  value !== null &&
  "brunchBrowserResult" in value &&
  value.brunchBrowserResult === true &&
  "output" in value &&
  value.output !== undefined
    ? {
        output: value.output,
        metadata: "metadata" in value ? value.metadata : undefined,
      }
    : undefined;

/**
 * The net as the latest browser result that shows it: a net read, or a
 * change that carries the net read back. Read from the end of the history,
 * it stops at that result, so it touches only the results after it, and
 * none of their outputs beyond their shape.
 */
export const latestNetIn = (
  history: FlueConversationSnapshot,
): NetStructure | undefined => {
  const { messages } = history;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message?.role !== "assistant" || message.purpose !== "assistant")
      continue;
    for (let at = message.parts.length - 1; at >= 0; at--) {
      const part = message.parts[at];
      if (part?.type !== "dynamic-tool" || part.state !== "output-available")
        continue;
      const { toolName } = readRecordedCall(part.toolName, part.input);
      if (!browserToolFacts(toolName).runsOnNet) continue;
      const envelope = envelopeOf(part.output);
      if (envelope === undefined) continue;
      const view = netResultView(toolName, envelope.metadata);
      if (view === undefined) continue;
      if (view.kind === "change") return view.readBack;
      const { output } = envelope;
      return typeof output === "object" &&
        output !== null &&
        "definition" in output
        ? (output.definition as NetStructure)
        : undefined;
    }
  }
  return undefined;
};
