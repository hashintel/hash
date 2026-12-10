/**
 * The conversation's short element IDs, from its recorded net results: each
 * net read's definition and each change's read-back, whether or not the
 * model was shown it. The server resolves the model's references with them
 * from canonical history; the context projection shows them.
 *
 * Both count the same settled tool results in the same order: their position
 * on the conversation's active path. Flue commits a response's results as one
 * batch in the order of its calls, whatever order they settled in, and
 * builds both a request's entries and history by walking that path, so entry
 * order and history's part order are each that position. No request is made
 * while a batch is uncommitted, and history shows a result only once its
 * batch is committed.
 */

import {
  browserToolEnvelopeOf,
  browserToolFacts,
  type NetStructure,
  noShortElementIds,
  parseClientToolResultMetadata,
  type RecordedNetResult,
  type ShortElementIds,
  shortElementIdsOf,
} from "@hashintel/brunch-agent";
import { migrateLegacyComponentKeys } from "@hashintel/petrinaut-core";

import { mayShowNet } from "./net-view.ts";

import type { ContextProjectionEntry } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** One successful tool result, as history or a request's entries record it. */
interface SettledToolResult {
  readonly toolName: string;
  readonly toolCallId: string;
  /** The tool's recorded output, the browser envelope for a browser tool. */
  readonly output: unknown;
}

/** The element collections of a net or component that the document loader reads as empty when missing. */
const netCollections = [
  "places",
  "transitions",
  "types",
  "parameters",
  "differentialEquations",
] as const;

/** `net` with each missing collection empty; `net` itself when none is missing. */
const withCollections = (
  net: Record<string, unknown>,
): Record<string, unknown> =>
  netCollections.every((key) => net[key] !== undefined && net[key] !== null)
    ? net
    : {
        ...net,
        ...Object.fromEntries(
          netCollections.map((key) => [key, net[key] ?? []]),
        ),
      };

/**
 * A recorded net, read as Petrinaut's document loader reads a file: older
 * component keys migrated, and a collection the net or a component lacks
 * read as empty. A value that is not a net at all holds none. The assignment
 * runs on every request and delivery of a conversation, so a recorded result
 * it could not read would fail each of them, not one tool call.
 */
const recordedNetOf = (value: unknown): NetStructure | undefined => {
  const migrated = migrateLegacyComponentKeys(value);
  if (!isRecord(migrated)) return undefined;
  const root = withCollections(migrated);
  const { components } = root;
  if (!Array.isArray(components)) return root as unknown as NetStructure;
  const read = components.map((component: unknown) =>
    isRecord(component) ? withCollections(component) : component,
  );
  return (read.every((component, index) => component === components[index])
    ? root
    : { ...root, components: read }) as unknown as NetStructure;
};

/**
 * The net a settled browser result holds, if any: a read's definition, or a
 * change's read-back. A failed result holds none.
 */
export const netResultOf = ({
  toolName,
  toolCallId,
  output,
}: SettledToolResult): RecordedNetResult | undefined => {
  if (!mayShowNet(toolName)) return undefined;
  const envelope = browserToolEnvelopeOf(output);
  if (!envelope) return undefined;
  const recorded = browserToolFacts(toolName).observesNet
    ? isRecord(envelope.output)
      ? envelope.output.definition
      : undefined
    : parseClientToolResultMetadata(envelope.metadata)?.readBack;
  const net = recordedNetOf(recorded);
  return net === undefined ? undefined : { net, source: toolCallId };
};

/**
 * The net results among settled tool results, kept in the order given. Both
 * sides call it with their results in path order.
 */
const netResultsAmong = (
  settled: Iterable<SettledToolResult>,
): RecordedNetResult[] => {
  const results: RecordedNetResult[] = [];
  for (const each of settled) {
    const result = netResultOf(each);
    if (result) results.push(result);
  }
  return results;
};

/** History's settled tool results, in part order. */
const settledResultsInHistory = (
  snapshot: FlueConversationSnapshot,
): SettledToolResult[] =>
  snapshot.messages.flatMap((message) =>
    message.role === "assistant" && message.purpose === "assistant"
      ? message.parts.flatMap((part) =>
          part.type === "dynamic-tool" && part.state === "output-available"
            ? [
                {
                  toolName: part.toolName,
                  toolCallId: part.toolCallId,
                  output: part.output,
                },
              ]
            : [],
        )
      : [],
  );

/** A request's settled tool results, in entry order, with their recorded output parsed from the text. */
const settledResultsInEntries = (
  entries: readonly ContextProjectionEntry[],
): SettledToolResult[] =>
  entries.flatMap(({ message }) => {
    if (message.role !== "toolResult" || message.isError) return [];
    const text = message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("");
    let output: unknown;
    try {
      output = JSON.parse(text);
    } catch {
      return [];
    }
    return [
      { toolName: message.toolName, toolCallId: message.toolCallId, output },
    ];
  });

/** The conversation's short element IDs, from canonical history. */
export const shortElementIdsIn = (
  snapshot: FlueConversationSnapshot,
): ShortElementIds =>
  shortElementIdsOf(netResultsAmong(settledResultsInHistory(snapshot)));

/**
 * Whether a request's entries begin with a compaction's summary, so that
 * results before the kept entries are missing from them. Flue puts the
 * latest compaction's summary first, as a `context_summary` signal.
 */
const holdsCompactionSummary = (
  entries: readonly ContextProjectionEntry[],
): boolean => {
  const first = entries[0]?.message;
  return first?.role === "signal" && first.type === "context_summary";
};

/**
 * Process-local: one tracker per agent module, for the context projection,
 * which is synchronous and sees the request's entries rather than canonical
 * history. Per conversation instance it holds `shortElementIdsOf` over the
 * net results counted so far in path order: canonical history's results when
 * a delivery seeds it, then each later request's results in entry order. A
 * result counted again adds nothing, since its elements are already
 * assigned. Every result committed after a seed reaches the next request
 * before any later one does, so this is the assignment history gives.
 *
 * A delivery seeds it each time, not only the first: a turn that ends on a
 * tool batch, followed by a compaction, leaves that batch out of every
 * request, and only history holds it.
 *
 * A process holding no seed for an instance can meet one case: a turn
 * resumed after a restart, for which Flue runs no agent-start hook. Then the
 * entries alone decide. With no compaction summary they hold every committed
 * result, so they give history's assignment. With one, the earliest results
 * are gone and a short ID counted from the rest could be one history gave
 * another element, so the request shows no short IDs at all until a
 * delivery seeds the tracker.
 */
export const createShortElementIdTracker = () => {
  const assignments = new Map<string, ShortElementIds | "unknown">();
  return {
    seed: (instanceId: string, snapshot: FlueConversationSnapshot): void => {
      assignments.set(instanceId, shortElementIdsIn(snapshot));
    },
    observe: (
      instanceId: string,
      entries: readonly ContextProjectionEntry[],
    ): ShortElementIds => {
      const held =
        assignments.get(instanceId) ??
        (holdsCompactionSummary(entries) ? "unknown" : noShortElementIds);
      if (held === "unknown") {
        // Known to give up byte stability: the resumed turn's prompt changes
        // once here and once more when a delivery seeds the tracker. Flue
        // runs no agent-start hook when a turn resumes, and the projection
        // is synchronous, so history can't be read before this request.
        assignments.set(instanceId, held);
        return noShortElementIds;
      }
      const assigned = shortElementIdsOf(
        netResultsAmong(settledResultsInEntries(entries)),
        held,
      );
      assignments.set(instanceId, assigned);
      return assigned;
    },
  };
};
