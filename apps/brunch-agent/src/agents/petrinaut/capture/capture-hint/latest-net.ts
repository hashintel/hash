import {
  browserToolFacts,
  type NetStructure,
  netReaderToolNames,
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

/** The net the history last showed, and whether its code is known. */
export interface LatestNet {
  readonly net: NetStructure;
  /**
   * `false` when only an outline, which leaves out code and expressions,
   * shows the net as it is now.
   */
  readonly complete: boolean;
}

const definitionIn = (output: unknown): NetStructure | undefined =>
  typeof output === "object" && output !== null && "definition" in output
    ? (output.definition as NetStructure)
    : undefined;

/**
 * The net as the latest browser result that shows it: a net read, or a
 * change that carries the net read back. An outline read shows the same net
 * without its code, so the walk passes over outlines to the latest result
 * that shows the code, and takes that when every outline after it read the
 * same revision. Otherwise the net is the latest outline, not complete. Read
 * from the end of the history, it stops at the first result that shows the
 * code, so it touches only the results after it, and none of their outputs
 * beyond their shape and the outlines' definitions.
 */
export const latestNetIn = (
  history: FlueConversationSnapshot,
): LatestNet | undefined => {
  const { messages } = history;
  let outline: NetStructure | undefined;
  const outlineRevisions = new Set<string | undefined>();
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
      if (toolName === netReaderToolNames.outline) {
        outline ??= definitionIn(envelope.output);
        outlineRevisions.add(view.revision);
        continue;
      }
      const net =
        view.kind === "change" ? view.readBack : definitionIn(envelope.output);
      const current =
        outlineRevisions.size === 0 ||
        (view.revision !== undefined &&
          outlineRevisions.size === 1 &&
          outlineRevisions.has(view.revision));
      if (current)
        return net === undefined ? undefined : { net, complete: true };
      return outline === undefined
        ? undefined
        : { net: outline, complete: false };
    }
  }
  return outline === undefined ? undefined : { net: outline, complete: false };
};
