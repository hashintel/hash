/**
 * The conversation's short element IDs, from its recorded net results: each
 * net read's definition and each change's read-back, whether or not the
 * model was shown it. The server resolves the model's references with them
 * from canonical history; the context projection shows them.
 */

import {
  browserToolEnvelopeOf,
  browserToolFacts,
  type NetStructure,
  parseClientToolResultMetadata,
  type RecordedNetResult,
  type ShortElementIds,
  shortElementIdsOf,
} from "@hashintel/brunch-agent";

import { mayShowNet } from "./net-view.ts";

import type { ContextProjectionEntry } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The net a settled browser result holds, if any: a read's definition, or a
 * change's read-back. A failed result holds none.
 */
export const netResultOf = ({
  toolName,
  toolCallId,
  output,
}: {
  readonly toolName: string;
  readonly toolCallId: string;
  /** The tool's recorded output, the browser envelope. */
  readonly output: unknown;
}): RecordedNetResult | undefined => {
  if (!mayShowNet(toolName)) return undefined;
  const envelope = browserToolEnvelopeOf(output);
  if (!envelope) return undefined;
  if (browserToolFacts(toolName).observesNet) {
    const definition = isRecord(envelope.output)
      ? envelope.output.definition
      : undefined;
    return isRecord(definition)
      ? { net: definition as NetStructure, source: toolCallId }
      : undefined;
  }
  const readBack = parseClientToolResultMetadata(envelope.metadata)?.readBack;
  return readBack === undefined
    ? undefined
    : { net: readBack, source: toolCallId };
};

/** Every recorded net result in canonical order. */
const recordedNetResultsOf = (
  snapshot: FlueConversationSnapshot,
): RecordedNetResult[] =>
  snapshot.messages.flatMap((message) =>
    message.role === "assistant" && message.purpose === "assistant"
      ? message.parts.flatMap((part) => {
          if (part.type !== "dynamic-tool" || part.state !== "output-available")
            return [];
          const result = netResultOf({
            toolName: part.toolName,
            toolCallId: part.toolCallId,
            output: part.output,
          });
          return result ? [result] : [];
        })
      : [],
  );

/** The conversation's short element IDs, from canonical history. */
export const shortElementIdsIn = (
  snapshot: FlueConversationSnapshot,
): ShortElementIds => shortElementIdsOf(recordedNetResultsOf(snapshot));

/** The text a tool result entry carries. */
const entryText = (entry: ContextProjectionEntry): string | undefined =>
  entry.message.role === "toolResult"
    ? entry.message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")
    : undefined;

/** The net results a request's entries hold, in order. */
const netResultsInEntries = (
  entries: readonly ContextProjectionEntry[],
): RecordedNetResult[] =>
  entries.flatMap((entry) => {
    const { message } = entry;
    if (message.role !== "toolResult" || message.isError) return [];
    const text = entryText(entry);
    if (text === undefined) return [];
    let output: unknown;
    try {
      output = JSON.parse(text);
    } catch {
      return [];
    }
    const result = netResultOf({
      toolName: message.toolName,
      toolCallId: message.toolCallId,
      output,
    });
    return result ? [result] : [];
  });

/**
 * Process-local: one tracker per agent module, holding one assignment per
 * conversation instance, for the context projection, which sees the request's
 * entries rather than canonical history. Each request's entries extend it in
 * order. After compaction the entries no longer hold the earliest results, so
 * a tracker that started from them alone, after a restart, could assign a
 * colliding prefix in another order than history did; `seed` sets it from
 * canonical history first.
 */
export const createShortElementIdTracker = () => {
  const assignments = new Map<string, ShortElementIds>();
  return {
    /** Whether this process has an assignment for the instance yet. */
    has: (instanceId: string): boolean => assignments.has(instanceId),
    seed: (instanceId: string, snapshot: FlueConversationSnapshot): void => {
      assignments.set(instanceId, shortElementIdsIn(snapshot));
    },
    observe: (
      instanceId: string,
      entries: readonly ContextProjectionEntry[],
    ): ShortElementIds => {
      const assigned = shortElementIdsOf(
        netResultsInEntries(entries),
        assignments.get(instanceId),
      );
      assignments.set(instanceId, assigned);
      return assigned;
    },
  };
};
