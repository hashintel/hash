import { describe, expect, test } from "vitest";

import { brunchTools, generatedArcId } from "@hashintel/brunch-agent";

import { createBrunchContextProjection } from "./context-projection";
import { createShortElementIdTracker } from "./conversation/short-element-ids";

import type { ContextProjectionEntry } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";
const done = "804f9b2c-0000-4000-8000-000000000003";
const notAnElement = "9999aaaa-0000-4000-8000-000000000009";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
});
const transition = (id: string, input: string) => ({
  id,
  name: "Serve",
  inputArcs: [{ endpoint: { kind: "place", placeId: input }, weight: 1 }],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
});
const netWith = (places: object[], transitions: object[] = []) => ({
  places,
  transitions,
  types: [],
  parameters: [],
  differentialEquations: [],
});

const toolResult = (
  toolCallId: string,
  toolName: string,
  recorded: unknown,
  isError = false,
): ContextProjectionEntry => ({
  id: `result-${toolCallId}`,
  message: {
    role: "toolResult",
    toolCallId,
    toolName,
    isError,
    content: [
      {
        type: "text",
        text:
          typeof recorded === "string" ? recorded : JSON.stringify(recorded),
      },
    ],
  },
});

const modelCall = (toolCallId: string, input: object): ContextProjectionEntry =>
  ({
    id: `call-${toolCallId}`,
    message: {
      role: "assistant",
      content: [
        { type: "toolCall", id: toolCallId, name: "addArc", arguments: input },
      ],
    },
  }) as unknown as ContextProjectionEntry;

const read = (toolCallId: string, net: object) =>
  toolResult(toolCallId, "readNetStructure", {
    brunchBrowserResult: true,
    output: { title: "Net", definition: net },
    metadata: { documentRevision: { before: `before-${toolCallId}` } },
  });

const change = (
  toolCallId: string,
  output: object,
  readBack: object,
  resolvedElementIds?: Record<string, string>,
) =>
  toolResult(toolCallId, "addArc", {
    brunchBrowserResult: true,
    output,
    metadata: {
      documentRevision: { before: "r1", after: `after-${toolCallId}` },
      readBack,
    },
    ...(resolvedElementIds === undefined ? {} : { resolvedElementIds }),
  });

const arcId = generatedArcId({
  transitionId: serve,
  arcDirection: "input",
  placeId: queue,
});

const conversation = (): ContextProjectionEntry[] => [
  { id: "user", message: { role: "user", content: "We queue and serve." } },
  read("read-1", netWith([place(queue, "Queue")], [transition(serve, queue)])),
  modelCall("change-1", {
    transitionId: "622c",
    arcDirection: "input",
    placeId: "804f",
    weight: 1,
  }),
  change(
    "change-1",
    {
      applied: true,
      title: "Added input arc",
      target: { kind: "selection", item: { type: "arc", id: arcId } },
    },
    netWith(
      [place(queue, "Queue"), place(done, "Done")],
      [transition(serve, queue)],
    ),
    { "622c": serve, "804f": queue },
  ),
  toolResult("doc-1", "readPetrinautDoc", {
    brunchBrowserResult: true,
    output: `See ${notAnElement}.`,
  }),
];

const projectWith = () => {
  const tracker = createShortElementIdTracker();
  return createBrunchContextProjection({
    shortElementIds: (entries) => tracker.observe("instance", entries),
  });
};

const textOf = (entry: ContextProjectionEntry | undefined): string =>
  entry?.message.role === "toolResult"
    ? entry.message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("")
    : JSON.stringify(entry?.message);

describe("the short element ID display pass", () => {
  test("shows every stored element ID in a read, a change result, its read-back and a generated arc ID as its short ID", () => {
    const projected = projectWith()(conversation());
    const readText = textOf(projected[1]);
    expect(readText).toContain('"id":"804f"');
    expect(readText).toContain('"id":"622c"');
    expect(readText).toContain('"placeId":"804f"');
    const changeText = textOf(projected[3]);
    expect(changeText).toContain(`"id":"$A_place:804f___622c"`);
    expect(changeText).toContain('"id":"804f9"');
    for (const id of [queue, serve, done]) {
      expect(readText).not.toContain(id);
      expect(changeText).not.toContain(id);
    }
    expect(changeText).not.toContain("resolvedElementIds");
  });

  test("leaves a UUID that is not an element ID, and the model's own calls", () => {
    const projected = projectWith()(conversation());
    expect(textOf(projected[4])).toContain(notAnElement);
    expect(projected[2]).toEqual(conversation()[2]);
  });

  test("keeps every earlier entry's text byte-identical as the conversation grows", () => {
    const project = projectWith();
    const first = conversation();
    const before = project(first);
    const grown = [
      ...first,
      read(
        "read-2",
        netWith(
          [
            place(queue, "Queue"),
            place(done, "Done"),
            place("804f9b77-0000-4000-8000-000000000004", "Later"),
          ],
          [transition(serve, queue)],
        ),
      ),
      toolResult("error-1", "addPlace", `Place ${queue} already exists.`, true),
    ];
    const after = project(grown);
    // The read-back moves from the change to nothing once a later read shows
    // the net; that is the read-back logic, not this pass.
    for (const index of [0, 1, 2, 4])
      expect(textOf(after[index])).toBe(textOf(before[index]));
    expect(textOf(after[5])).toContain('"id":"804f9b"');
    expect(textOf(after[6])).toBe("Place 804f already exists.");
  });

  test("shows an ID first assigned by a later result as stored in an earlier entry, so the earlier entry never changes", () => {
    const project = projectWith();
    const entries = [
      toolResult("error-1", "addArc", `Place ${done} was not found.`, true),
      read("read-1", netWith([place(done, "Done")])),
    ];
    const projected = project(entries);
    expect(textOf(projected[0])).toBe(`Place ${done} was not found.`);
    expect(textOf(projected[1])).toContain('"id":"804f"');
  });

  test("leaves the projection as it was without short element IDs", () => {
    const entries = conversation();
    const plain = createBrunchContextProjection()(entries);
    expect(textOf(plain[1])).toContain(queue);
    expect(plain.map(textOf)).toEqual(
      createBrunchContextProjection({})(entries).map(textOf),
    );
  });
});

describe("a net read whose stored IDs are not UUIDs", () => {
  // A net read comes from the browser, so its IDs can be anything.
  const forgedTransition = "serve-not-a-uuid";

  test("shows such an ID whole, and an arc ID with one such side shows the other short", () => {
    const projected = projectWith()([
      read(
        "read-1",
        netWith([place(queue, "Queue")], [transition(forgedTransition, queue)]),
      ),
      toolResult("arc-1", "readPetrinautDoc", {
        brunchBrowserResult: true,
        output: generatedArcId({
          transitionId: forgedTransition,
          arcDirection: "input",
          placeId: queue,
        }),
      }),
    ]);
    const readText = textOf(projected[0]);
    expect(readText).toContain(`"id":"${forgedTransition}"`);
    expect(readText).toContain('"id":"804f"');
    expect(readText).not.toContain(queue);
    expect(textOf(projected[1])).toContain(
      `$A_place:804f___${forgedTransition}`,
    );
  });

  test("seeds from history and projects within a generous bound when 4,000 IDs share a 4,000-character prefix, showing them whole", () => {
    // Many times what the work takes, so a loaded machine is unlikely to fail
    // it: this takes well under a second, and a search that is not bounded by
    // the UUID's length takes over ten seconds on the assignment alone.
    const generousBoundMs = 5_000;
    const forged = Array.from(
      { length: 4_000 },
      (_, index) => `${"a".repeat(4 + index)}b`,
    );
    const forgedNet = netWith([
      place(queue, "Queue"),
      ...forged.map((id) => place(id, "Forged")),
    ]);
    const snapshot = {
      messages: [
        {
          id: "a1",
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolCallId: "read-1",
              toolName: "readNetStructure",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: { title: "Net", definition: forgedNet },
              },
            },
          ],
        },
      ],
    } as unknown as FlueConversationSnapshot;
    const tracker = createShortElementIdTracker();
    const project = createBrunchContextProjection({
      shortElementIds: (entries) => tracker.observe("instance", entries),
    });

    const started = performance.now();
    tracker.seed("instance", snapshot);
    const projected = project([read("read-1", forgedNet)]);
    const elapsedMs = performance.now() - started;

    const assigned = tracker.observe("instance", [read("read-1", forgedNet)]);
    expect(forged.filter((id) => assigned.shortOf(id) !== undefined)).toEqual(
      [],
    );
    const shown = JSON.parse(textOf(projected[0])) as {
      definition: { places: { id: string }[] };
    };
    expect(shown.definition.places.map(({ id }) => id)).toEqual([
      "804f",
      ...forged,
    ]);
    expect(elapsedMs).toBeLessThan(generousBoundMs);
  }, 60_000);
});

describe("a commit receipt", () => {
  test("reaches the model without what its short element IDs resolved to", () => {
    const receipt = {
      status: "recorded",
      commitId: "commit-1",
      revision: 1,
      ids: ["r1"],
      resolvedElementIds: { "804f": queue },
    };
    const entries = [toolResult("commit-1", brunchTools.ledgerCommit, receipt)];
    const { resolvedElementIds: _hidden, ...shown } = receipt;
    for (const project of [projectWith(), createBrunchContextProjection()])
      expect(textOf(project(entries)[0])).toBe(JSON.stringify(shown));
  });
});

describe("the projection's short element ID tracker", () => {
  test("seeded from canonical history keeps history's order after compaction drops the earliest results", () => {
    // History read `done` before `queue`, so `done` holds "804f". A request
    // after compaction holds only the later read, which lists `queue` first.
    const snapshot = {
      messages: [
        {
          id: "a1",
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolCallId: "read-1",
              toolName: "readNetStructure",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: { definition: netWith([place(done, "Done")]) },
              },
            },
          ],
        },
      ],
    } as unknown as FlueConversationSnapshot;
    const compacted = [
      read("read-2", netWith([place(queue, "Queue"), place(done, "Done")])),
    ];

    const fromEntries = createShortElementIdTracker();
    expect(fromEntries.observe("instance", compacted).shortOf(done)).toBe(
      "804f9",
    );

    const seeded = createShortElementIdTracker();
    seeded.seed("instance", snapshot);
    const assigned = seeded.observe("instance", compacted);
    expect(assigned.shortOf(done)).toBe("804f");
    expect(assigned.shortOf(queue)).toBe("804f5");
  });

  test("re-seeded at a later delivery counts a turn's last batch that a compaction dropped before any request showed it", () => {
    const later = "804f9b77-0000-4000-8000-000000000004";
    const readPart = (toolCallId: string, net: object) => ({
      type: "dynamic-tool",
      toolCallId,
      toolName: "readNetStructure",
      state: "output-available",
      input: {},
      output: {
        brunchBrowserResult: true,
        output: { title: "Net", definition: net },
      },
    });
    const historyOf = (...parts: object[]) =>
      ({
        messages: parts.map((part, index) => ({
          id: `a${index}`,
          role: "assistant",
          purpose: "assistant",
          parts: [part],
        })),
      }) as unknown as FlueConversationSnapshot;
    const summary = {
      id: "compaction",
      message: {
        role: "signal",
        type: "context_summary",
        tagName: "compaction",
        content: "Summary.",
      },
    } as ContextProjectionEntry;
    const secondTurn = [
      summary,
      { id: "user-2", message: { role: "user", content: "Go on." } },
      read("read-3", netWith([place(later, "Later")])),
    ] as ContextProjectionEntry[];
    // Turn 1 shows `queue`, then ends on a read of `done` that no request
    // shows; turn 2 starts with a compaction that drops both.
    const history = historyOf(
      readPart("read-1", netWith([place(queue, "Queue")])),
      readPart("read-2", netWith([place(done, "Done")])),
    );

    const seededOnce = createShortElementIdTracker();
    seededOnce.seed("instance", historyOf());
    seededOnce.observe("instance", [
      read("read-1", netWith([place(queue, "Queue")])),
    ]);
    expect(seededOnce.observe("instance", secondTurn).shortOf(later)).toBe(
      "804f9",
    );

    const reseeded = createShortElementIdTracker();
    reseeded.seed("instance", historyOf());
    reseeded.observe("instance", [
      read("read-1", netWith([place(queue, "Queue")])),
    ]);
    reseeded.seed("instance", history);
    const assigned = reseeded.observe("instance", secondTurn);
    expect(assigned.shortOf(done)).toBe("804f9");
    expect(assigned.shortOf(later)).toBe("804f9b");
  });

  test("with no seed, shows no short IDs for a request that begins with a compaction's summary, until a delivery seeds it", () => {
    const tracker = createShortElementIdTracker();
    const project = createBrunchContextProjection({
      shortElementIds: (entries) => tracker.observe("instance", entries),
    });
    const compacted = [
      {
        id: "compaction",
        message: {
          role: "signal",
          type: "context_summary",
          tagName: "compaction",
          content: "Summary.",
        },
      } as ContextProjectionEntry,
      read("read-2", netWith([place(queue, "Queue")])),
    ];
    expect(textOf(project(compacted)[1])).toContain(queue);
    // A later request of the resumed turn holds no summary-free view either.
    expect(
      tracker.observe("instance", compacted.slice(1)).shortOf(queue),
    ).toBeUndefined();
    tracker.seed("instance", {
      messages: [],
    } as unknown as FlueConversationSnapshot);
    expect(textOf(project(compacted)[1])).toContain('"id":"804f"');
  });
});
