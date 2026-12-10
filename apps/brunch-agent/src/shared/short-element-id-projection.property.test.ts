/**
 * The short IDs the context projection shows against the short IDs an
 * assignment rebuilt from canonical history from scratch gives, after every
 * model request of generated conversations: responses of sibling net reads
 * and changes, turns that end on a tool batch, compactions and restarts.
 *
 * The simulated store follows Flue's: a response's results enter the path as
 * one batch in call order, whatever order they settled in; a request's
 * entries are the path after the latest compaction's cut, behind its
 * summary; every delivery runs the agent-start hook, which seeds the tracker
 * from history; a turn resumed after a restart runs none.
 */
import assert from "node:assert/strict";

import { fc } from "@fast-check/vitest";
import { describe, expect, test } from "vitest";

import { noShortElementIds } from "@hashintel/brunch-agent";

import { createBrunchContextProjection } from "./context-projection";
import {
  createShortElementIdTracker,
  shortElementIdsIn,
} from "./conversation/short-element-ids";

import type { ContextProjectionEntry } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";
import type { ShortElementIds } from "@hashintel/brunch-agent";

const instance = "instance";

/**
 * Stored IDs from a small prefix space, so that short IDs collide at four,
 * five and six characters; the last group keeps each ID distinct.
 */
const storedIdArbitrary = (index: number) =>
  fc
    .tuple(
      fc.constantFrom("804f", "622c"),
      fc.constantFrom("0", "1"),
      fc.constantFrom("a", "b"),
    )
    .map(
      ([head, fifth, sixth]) =>
        `${head}${fifth}${sixth}00-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
    );

const poolArbitrary = fc
  .integer({ min: 3, max: 8 })
  .chain((size) =>
    fc.tuple(
      ...Array.from({ length: size }, (_, index) => storedIdArbitrary(index)),
    ),
  );

interface NetResultStep {
  readonly kind: "read" | "change";
  /** Indices into the pool, in the net's order; a later net may lack one. */
  readonly members: readonly number[];
  /** Collections the recorded net lacks, which the assignment reads as empty. */
  readonly lacks: readonly LackedCollection[];
}

const lackedCollections = [
  "transitions",
  "types",
  "parameters",
  "differentialEquations",
] as const;
type LackedCollection = (typeof lackedCollections)[number];

type Step =
  | { readonly type: "deliver"; readonly compactAt: number | null }
  | {
      readonly type: "respond";
      readonly results: readonly NetResultStep[];
      readonly endsTurn: boolean;
      readonly compactAt: number | null;
    }
  | { readonly type: "restart"; readonly compactAt: number | null };

const stepsArbitrary = (poolSize: number): fc.Arbitrary<Step[]> => {
  const compactAt = fc.option(fc.double({ min: 0, max: 1, noNaN: true }), {
    freq: 3,
  });
  const result = fc.record({
    kind: fc.constantFrom("read" as const, "change" as const),
    members: fc.shuffledSubarray(
      Array.from({ length: poolSize }, (_, index) => index),
      { minLength: 1 },
    ),
    lacks: fc.subarray([...lackedCollections]),
  });
  return fc.array(
    fc.oneof(
      fc.record({ type: fc.constant("deliver" as const), compactAt }),
      {
        arbitrary: fc.record({
          type: fc.constant("respond" as const),
          results: fc.array(result, { minLength: 1, maxLength: 3 }),
          endsTurn: fc.boolean(),
          compactAt,
        }),
        weight: 3,
      },
      fc.record({ type: fc.constant("restart" as const), compactAt }),
    ),
    { minLength: 1, maxLength: 24 },
  );
};

const netOf = (ids: readonly string[], lacks: readonly LackedCollection[]) => {
  const net: Record<string, unknown> = {
    places: ids.map((id, index) => ({
      id,
      name: `Place ${index}`,
      colorId: null,
      dynamicsEnabled: false,
    })),
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  };
  for (const key of lacks) delete net[key];
  return net;
};

const envelopeOf = (
  toolCallId: string,
  kind: NetResultStep["kind"],
  ids: readonly string[],
  lacks: readonly LackedCollection[],
) =>
  kind === "read"
    ? {
        brunchBrowserResult: true,
        output: { title: "Net", definition: netOf(ids, lacks) },
        metadata: { documentRevision: { before: `before-${toolCallId}` } },
      }
    : {
        brunchBrowserResult: true,
        output: { applied: true, title: "Added place" },
        metadata: {
          documentRevision: {
            before: `before-${toolCallId}`,
            after: `after-${toolCallId}`,
          },
          readBack: netOf(ids, lacks),
        },
      };

interface SettledCall {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly envelope: object;
}

type PathItem =
  | { readonly kind: "user"; readonly id: string }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly calls: readonly SettledCall[];
    };

/**
 * The tools each agent reads and changes the net with: the Petrinaut agent's
 * canonical tools and readers, and the HASH agent's own over the same calls.
 */
const agentTools = [
  { agent: "Petrinaut", read: "readNetStructure", change: "addPlace" },
  {
    agent: "HASH",
    read: "petrinaut_get_net",
    change: "petrinaut_create_place",
  },
] as const;

/** Canonical history as `history()` returns it: the whole active path. */
const snapshotOf = (path: readonly PathItem[]): FlueConversationSnapshot =>
  ({
    messages: path.map((item) =>
      item.kind === "user"
        ? {
            id: item.id,
            role: "user",
            purpose: "user",
            parts: [{ type: "text", text: "Go on." }],
          }
        : {
            id: item.id,
            role: "assistant",
            purpose: "assistant",
            parts: item.calls.map(({ toolCallId, toolName, envelope }) => ({
              type: "dynamic-tool",
              toolCallId,
              toolName,
              state: "output-available",
              input: {},
              output: envelope,
            })),
          },
    ),
  }) as unknown as FlueConversationSnapshot;

/** A request's entries: the compaction's summary, then the path from its cut. */
const entriesOf = (
  path: readonly PathItem[],
  firstKept: number | undefined,
): ContextProjectionEntry[] => [
  ...(firstKept === undefined
    ? []
    : [
        {
          id: "compaction",
          message: {
            role: "signal",
            type: "context_summary",
            tagName: "compaction",
            content: "Summary.",
          },
        } as ContextProjectionEntry,
      ]),
  ...path.slice(firstKept ?? 0).flatMap((item): ContextProjectionEntry[] =>
    item.kind === "user"
      ? [{ id: item.id, message: { role: "user", content: "Go on." } }]
      : [
          {
            id: item.id,
            message: {
              role: "assistant",
              content: item.calls.map(({ toolCallId, toolName }) => ({
                type: "toolCall",
                id: toolCallId,
                name: toolName,
                arguments: {},
              })),
            },
          } as unknown as ContextProjectionEntry,
          ...item.calls.map(
            ({ toolCallId, toolName, envelope }): ContextProjectionEntry => ({
              id: `result-${toolCallId}`,
              message: {
                role: "toolResult",
                toolCallId,
                toolName,
                isError: false,
                content: [{ type: "text", text: JSON.stringify(envelope) }],
              },
            }),
          ),
        ],
  ),
];

const textOf = ({ message }: ContextProjectionEntry): string | undefined =>
  message.role === "toolResult"
    ? message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")
    : undefined;

/**
 * A result's text without the net read back after a change, which the
 * read-back logic moves to the latest change: only the shown IDs are compared.
 */
const withoutReadBack = (text: string): string => {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  return "netAfterChanges" in parsed ? JSON.stringify(parsed.output) : text;
};

const shownIdPattern = /"id":"([^"]+)"/gu;

describe.each(agentTools)(
  "the short IDs the $agent agent's projection shows",
  (tools) => {
    const toolNameOf = (kind: NetResultStep["kind"]) =>
      kind === "read" ? tools.read : tools.change;

    test("are the short IDs history gives, or none at all, and an entry's text never changes once shown", () => {
      let runsWithCollision = 0;
      let blindRequests = 0;
      let resumedRequestsWithAllShown = 0;

      fc.assert(
        fc.property(
          poolArbitrary.chain((pool) =>
            fc.tuple(fc.constant(pool), stepsArbitrary(pool.length)),
          ),
          ([pool, steps]) => {
            const path: PathItem[] = [];
            let firstKept: number | undefined;
            let turnOpen = false;
            let calls = 0;
            let tracker = createShortElementIdTracker();
            /** Whether this process's tracker was seeded by a delivery. */
            let seeded = false;
            /** Whether this process's first request found a compaction with no seed. */
            let blind = false;
            let requested = false;
            const shownText = new Map<string, string>();
            const shownShort = new Map<string, string>();
            const seen = { collision: false };

            const compact = (at: number | null) => {
              if (at === null) return;
              // Flue cuts only at a user or assistant entry, never between an
              // assistant and its results.
              const cuts = path.flatMap((_, index) =>
                index >= (firstKept ?? 0) ? [index] : [],
              );
              const cut =
                cuts[Math.min(cuts.length - 1, Math.floor(at * cuts.length))];
              if (cut !== undefined) firstKept = cut;
            };

            const request = () => {
              const history = shortElementIdsIn(snapshotOf(path));
              if (
                pool.some(
                  (storedId) => (history.shortOf(storedId)?.length ?? 0) > 4,
                )
              )
                seen.collision = true;

              if (!seeded && !requested && firstKept !== undefined)
                blind = true;
              requested = true;

              let assigned: ShortElementIds | undefined;
              const projection = createBrunchContextProjection({
                shortElementIds: (entries) => {
                  assigned = tracker.observe(instance, entries);
                  return assigned;
                },
              });
              const entries = entriesOf(path, firstKept);
              const projected = projection(entries);

              if (blind) {
                // The whole request shows stored IDs, as the projection does
                // with no short IDs at all.
                blindRequests += 1;
                assert.equal(assigned, noShortElementIds);
                assert.deepEqual(
                  projected,
                  createBrunchContextProjection()(entries),
                );
                return;
              }
              if (!seeded) resumedRequestsWithAllShown += 1;

              for (const storedId of pool)
                assert.equal(
                  assigned?.shortOf(storedId),
                  history.shortOf(storedId),
                );

              const resultIndex = new Map(
                entries.flatMap(({ message }, index) =>
                  message.role === "toolResult"
                    ? [[message.toolCallId, index] as const]
                    : [],
                ),
              );
              for (const [index, entry] of projected.entries()) {
                const shown = textOf(entry);
                const raw = entries[index] && textOf(entries[index]);
                if (shown === undefined || raw === undefined) continue;
                for (const [, written] of shown.matchAll(shownIdPattern)) {
                  if (written === undefined) continue;
                  const storedId = history.storedOf(written);
                  if (storedId !== undefined) {
                    // A short ID: history's, for an element this entry holds.
                    assert(raw.includes(storedId));
                    const earlier = shownShort.get(storedId);
                    if (earlier !== undefined) assert.equal(written, earlier);
                    shownShort.set(storedId, written);
                  } else if (pool.includes(written)) {
                    // A stored ID: only where history first counts it later.
                    const source = history.sourceOf(written);
                    const at =
                      source === undefined
                        ? undefined
                        : resultIndex.get(source);
                    assert(at !== undefined && at > index);
                  }
                }
                const comparable = withoutReadBack(shown);
                const before = shownText.get(entry.id);
                if (before !== undefined) assert.equal(comparable, before);
                shownText.set(entry.id, comparable);
              }
            };

            for (const step of steps) {
              switch (step.type) {
                case "deliver":
                  path.push({ kind: "user", id: `user-${path.length}` });
                  turnOpen = true;
                  // The agent-start hook, before the model reads the delivery.
                  tracker.seed(instance, snapshotOf(path));
                  seeded = true;
                  blind = false;
                  compact(step.compactAt);
                  request();
                  break;
                case "respond":
                  if (!turnOpen) break;
                  const callsBefore = calls;
                  calls += step.results.length;
                  path.push({
                    kind: "assistant",
                    id: `assistant-${path.length}`,
                    // Committed in call order: Flue's batch order.
                    calls: step.results.map(
                      ({ kind, members, lacks }, offset) => {
                        const toolCallId = `call-${callsBefore + offset + 1}`;
                        return {
                          toolCallId,
                          toolName: toolNameOf(kind),
                          envelope: envelopeOf(
                            toolCallId,
                            kind,
                            members.flatMap((member) => pool[member] ?? []),
                            lacks,
                          ),
                        };
                      },
                    ),
                  });
                  if (step.endsTurn) {
                    turnOpen = false;
                    break;
                  }
                  compact(step.compactAt);
                  request();
                  break;
                case "restart":
                  tracker = createShortElementIdTracker();
                  seeded = false;
                  blind = false;
                  requested = false;
                  if (!turnOpen) break;
                  // The resumed turn's next model request, with no agent start.
                  compact(step.compactAt);
                  request();
                  break;
              }
            }
            if (seen.collision) runsWithCollision += 1;
          },
        ),
        { numRuns: 400 },
      );

      expect(runsWithCollision).toBeGreaterThan(0);
      expect(blindRequests).toBeGreaterThan(0);
      expect(resumedRequestsWithAllShown).toBeGreaterThan(0);
      // eslint-disable-next-line no-console
      console.info(
        `short ID property (${tools.agent}): ${runsWithCollision} of 400 runs held a collision; ${blindRequests} requests showed no short IDs; ${resumedRequestsWithAllShown} resumed requests showed them from entries alone`,
      );
    });
  },
);
