import * as v from "valibot";
import { expect, test } from "vitest";

import { brunchSignals } from "../../constants";
import { generatedArcId } from "../../hosts/petrinaut/net-element-ids";
import { ledgerAppendSchema } from "./append";
import { prepareAppend, type LedgerHistoryMessage } from "./commits";
import { receiptUnexplainedChanges } from "./net-change-coverage";
import {
  turnEndUnexplainedChanges,
  unexplainedChangesMessage,
} from "./turn-end-check";

const netWith = (places: { id: string; name?: string }[]) => ({
  places: places.map(({ id, name }) => ({
    id,
    name: name ?? id,
    colorId: null,
    dynamicsEnabled: false,
  })),
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});
const netRead = (revision: string, definition: object) => ({
  type: "dynamic-tool",
  toolName: "getLatestNetDefinition",
  toolCallId: `read-${revision}`,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { title: "Net", definition },
    metadata: { documentRevision: { before: revision } },
  },
});
const netChange = (
  toolCallId: string,
  toolName: string,
  before: string,
  after: string,
  readBack: object,
) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { applied: true, title: toolName },
    metadata: { documentRevision: { before, after }, readBack },
  },
});
const user = (id: string, text: string): LedgerHistoryMessage => ({
  id,
  role: "user",
  purpose: "user",
  parts: [{ type: "text", text }],
});
const assistant = (
  id: string,
  parts: readonly unknown[],
): LedgerHistoryMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  parts,
});
const entity = [
  "entity/create",
  { name: "Queue", kind: "location", origin: "stated", status: "confirmed" },
];

/** A commit as history records it once `ledger_commit` has run over the history before it. */
const recordedCommit = (
  messages: readonly LedgerHistoryMessage[],
  toolCallId: string,
  written: readonly unknown[] = [entity],
) => {
  const entries = v.parse(ledgerAppendSchema, { entries: written }).entries;
  const pending = {
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId,
    state: "input-available",
    input: { entries: written, endTurn: true },
  };
  const last = messages.at(-1);
  if (last === undefined) throw new Error("No message to commit in.");
  const output = prepareAppend({
    history: {
      messages: [
        ...messages.slice(0, -1),
        { ...last, parts: [...last.parts, pending] },
      ],
    },
    toolCallId,
    entries,
  });
  return { ...pending, state: "output-available", output };
};

const opening = [user("user-1", "Customers queue at a desk.")];
const changes = [
  netRead("r1", netWith([])),
  netChange("queue", "addPlace", "r1", "r2", netWith([{ id: "queue" }])),
  netChange(
    "desk",
    "addPlace",
    "r2",
    "r3",
    netWith([{ id: "queue" }, { id: "desk" }]),
  ),
];

test("a turn that changed the net and made no commit gives its changes", () => {
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", changes)],
    }),
  ).toEqual([
    { kind: "place", id: "queue", name: "queue", change: "added" },
    { kind: "place", id: "desk", name: "desk", change: "added" },
  ]);
});

test("a turn whose closing commit's receipt listed every change gives nothing", () => {
  const before = [...opening, assistant("assistant-1", changes)];
  const commit = recordedCommit(before, "ledger-1");
  expect(commit.output).toMatchObject({
    unexplainedChanges: [{ id: "queue" }, { id: "desk" }],
  });
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", [...changes, commit])],
    }),
  ).toBeUndefined();
});

test("a turn that changed the net after its commit gives only the later changes", () => {
  const before = [...opening, assistant("assistant-1", changes)];
  const commit = recordedCommit(before, "ledger-1");
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...changes,
          commit,
          netChange(
            "rename",
            "updatePlace",
            "r3",
            "r4",
            netWith([{ id: "queue", name: "Waiting" }, { id: "desk" }]),
          ),
          netChange(
            "exit",
            "addPlace",
            "r4",
            "r5",
            netWith([
              { id: "queue", name: "Waiting" },
              { id: "desk" },
              { id: "exit" },
            ]),
          ),
        ]),
      ],
    }),
  ).toEqual([
    { kind: "place", id: "queue", name: "Waiting", change: "updated" },
    { kind: "place", id: "exit", name: "exit", change: "added" },
  ]);
});

/** The end-of-turn signal as history stores it: after the whole response. */
const storedSignal = (id: string, history: readonly LedgerHistoryMessage[]) => {
  const list = turnEndUnexplainedChanges({ messages: history });
  if (list === undefined) throw new Error("Nothing to report.");
  const signal = unexplainedChangesMessage(list);
  return {
    id,
    role: "system",
    purpose: "dispatch",
    signal: { tagName: signal.tagName },
    parts: [{ type: "text", text: signal.body }],
  } satisfies LedgerHistoryMessage;
};

const afterReport = [
  netChange(
    "exit",
    "addPlace",
    "r3",
    "r4",
    netWith([{ id: "queue" }, { id: "desk" }, { id: "exit" }]),
  ),
];

test("a turn that holds the report and changed nothing since gives nothing", () => {
  const reported = [...opening, assistant("assistant-1", changes)];
  const signal = storedSignal("signal-1", reported);
  expect(signal.signal.tagName).toBe(brunchSignals.unexplainedChanges);
  expect(
    turnEndUnexplainedChanges({ messages: [...reported, signal] }),
  ).toBeUndefined();
});

test("a change after the report is reported again, alone", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", changes),
  ]);
  // The runtime adds the later steps to the same response and keeps the report after it.
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...changes, ...afterReport]),
        signal,
      ],
    }),
  ).toEqual([{ kind: "place", id: "exit", name: "exit", change: "added" }]);
});

test("a second report covers what the first did not, so a third has nothing to give", () => {
  const first = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", changes),
  ]);
  const grown = [
    ...opening,
    assistant("assistant-1", [...changes, ...afterReport]),
    first,
  ];
  const second = storedSignal("signal-2", grown);
  expect(
    turnEndUnexplainedChanges({ messages: [...grown, second] }),
  ).toBeUndefined();
});

test("an element the report listed, changed again after it, is not reported again", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", changes),
  ]);
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...changes,
          netChange(
            "rename",
            "updatePlace",
            "r3",
            "r4",
            netWith([{ id: "queue", name: "Waiting" }, { id: "desk" }]),
          ),
        ]),
        signal,
      ],
    }),
  ).toBeUndefined();
});

test("a commit after the report whose receipt lists the later change leaves nothing to report", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", changes),
  ]);
  const commit = recordedCommit(
    [...opening, assistant("assistant-1", [...changes, ...afterReport])],
    "ledger-1",
  );
  expect(commit.output).toMatchObject({
    unexplainedChanges: [{ id: "queue" }, { id: "desk" }, { id: "exit" }],
  });
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...changes, ...afterReport, commit]),
        signal,
      ],
    }),
  ).toBeUndefined();
});

test("a type element a receipt counted under its type is not given again; one added after the commit is", () => {
  const withOrder = (elementNames: string[]) => ({
    ...netWith([]),
    types: [
      {
        id: "order",
        name: "Order",
        elements: elementNames.map((name) => ({
          id: name,
          name,
          type: "real",
        })),
      },
    ],
  });
  const typed = [
    netRead("r1", netWith([])),
    netChange("add-order", "addType", "r1", "r2", withOrder(["size"])),
  ];
  const before = [...opening, assistant("assistant-1", typed)];
  const commit = recordedCommit(before, "ledger-1");
  expect(commit.output).toMatchObject({
    unexplainedChanges: [
      {
        kind: "type",
        id: "order",
        change: "added",
        typeElements: 1,
        typeElementIds: ["size"],
      },
    ],
  });
  const committed = [...opening, assistant("assistant-1", [...typed, commit])];
  expect(turnEndUnexplainedChanges({ messages: committed })).toBeUndefined();
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...typed,
          commit,
          netChange(
            "add-weight",
            "addTypeElement",
            "r2",
            "r3",
            withOrder(["size", "weight"]),
          ),
        ]),
      ],
    }),
  ).toEqual([
    {
      kind: "type",
      id: "order",
      name: "Order",
      typeElements: 1,
      typeElementIds: ["weight"],
    },
  ]);
});

const servePlaces = netWith([{ id: "queue" }, { id: "desk" }]).places;
const withServeArcs = (placeIds: string[]) => ({
  ...netWith([]),
  places: servePlaces,
  transitions: [
    {
      id: "serve",
      name: "Serve",
      inputArcs: placeIds.map((placeId) => ({
        endpoint: { kind: "place", placeId },
        weight: 1,
        type: "standard",
      })),
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "return true;",
      transitionKernelCode: "",
    },
  ],
});
const arcIdFrom = (placeId: string) =>
  generatedArcId({ transitionId: "serve", arcDirection: "input", placeId });
const arcFromQueue = [
  netRead("r1", withServeArcs([])),
  netChange("arc-queue", "addArc", "r1", "r2", withServeArcs(["queue"])),
];
const arcFromDesk = netChange(
  "arc-desk",
  "addArc",
  "r2",
  "r3",
  withServeArcs(["queue", "desk"]),
);

test("the report names the arcs it counts under their transition", () => {
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", arcFromQueue)],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("queue")],
    },
  ]);
});

test("an arc added under a transition the report counted an arc under is reported, alone", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", arcFromQueue),
  ]);
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...arcFromQueue, arcFromDesk]),
        signal,
      ],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("desk")],
    },
  ]);
});

test("an arc the report counted, changed again after it, is not reported again", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", arcFromQueue),
  ]);
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...arcFromQueue,
          netChange("arc-queue-removed", "removeArc", "r2", "r3", {
            ...withServeArcs([]),
          }),
        ]),
        signal,
      ],
    }),
  ).toBeUndefined();
});

test("an arc added under a transition after the report's one arc there was named is reported, though the count is unchanged", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", arcFromQueue),
  ]);
  expect(signal.parts[0]?.text).toContain(arcIdFrom("queue"));
  const commit = recordedCommit(
    [...opening, assistant("assistant-1", arcFromQueue)],
    "ledger-1",
    [
      entity,
      [
        "reflection/create",
        {
          text: "Customers are served from the queue.",
          netElements: [{ id: arcIdFrom("queue") }],
          entities: ["$0"],
        },
      ],
    ],
  );
  expect(commit.output).toMatchObject({ status: "recorded" });
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...arcFromQueue, commit, arcFromDesk]),
        signal,
      ],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("desk")],
    },
  ]);
});

const withDeskFileArcs = (placeIds: string[]) => ({
  ...netWith([]),
  components: [
    {
      id: "desk",
      name: "Desk",
      places: netWith([{ id: "tray" }, { id: "bin" }]).places,
      transitions: [
        {
          id: "file",
          name: "File",
          inputArcs: placeIds.map((placeId) => ({
            endpoint: { kind: "place", placeId },
            weight: 1,
            type: "standard",
          })),
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "return true;",
          transitionKernelCode: "",
        },
      ],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
  ],
});
const fileArcIdFrom = (placeId: string) =>
  generatedArcId({ transitionId: "file", arcDirection: "input", placeId });

test("an arc added under a transition inside a component, after the report counted another there, is reported under the transition", () => {
  const arcFromTray = [
    netRead("r1", withDeskFileArcs([])),
    netChange("arc-tray", "addArc", "r1", "r2", withDeskFileArcs(["tray"])),
  ];
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", arcFromTray),
  ]);
  const settled = [...opening, assistant("assistant-1", arcFromTray), signal];
  expect(turnEndUnexplainedChanges({ messages: settled })).toBeUndefined();
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...arcFromTray,
          netChange(
            "arc-bin",
            "addArc",
            "r2",
            "r3",
            withDeskFileArcs(["tray", "bin"]),
          ),
        ]),
        signal,
      ],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "file",
      name: "File",
      arcs: 1,
      arcIds: [fileArcIdFrom("bin")],
    },
  ]);
});

test("an arc a receipt saw and counted is not reported again; one added after the receipt is", () => {
  const commit = recordedCommit(
    [...opening, assistant("assistant-1", arcFromQueue)],
    "ledger-1",
  );
  expect(commit.output).toMatchObject({
    unexplainedChanges: [
      {
        kind: "transition",
        id: "serve",
        arcs: 1,
        arcIds: [arcIdFrom("queue")],
      },
    ],
  });
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...arcFromQueue, commit]),
      ],
    }),
  ).toBeUndefined();
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...arcFromQueue, commit, arcFromDesk]),
      ],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("desk")],
    },
  ]);
});

const withOrderElements = (elementNames: string[]) => ({
  ...netWith([]),
  types: [
    {
      id: "order",
      name: "Order",
      elements: elementNames.map((name) => ({ id: name, name, type: "real" })),
    },
  ],
});

test("a type element added under a type the report counted an element under is reported, alone", () => {
  const sized = [
    netRead("r1", withOrderElements([])),
    netChange(
      "add-size",
      "addTypeElement",
      "r1",
      "r2",
      withOrderElements(["size"]),
    ),
  ];
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", sized),
  ]);
  const settled = [...opening, assistant("assistant-1", sized), signal];
  expect(turnEndUnexplainedChanges({ messages: settled })).toBeUndefined();
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...sized,
          netChange(
            "add-weight",
            "addTypeElement",
            "r2",
            "r3",
            withOrderElements(["size", "weight"]),
          ),
        ]),
        signal,
      ],
    }),
  ).toEqual([
    {
      kind: "type",
      id: "order",
      name: "Order",
      typeElements: 1,
      typeElementIds: ["weight"],
    },
  ]);
});

test("a transition the report listed only for its arcs, changed itself after it, is reported", () => {
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", arcFromQueue),
  ]);
  const served = withServeArcs(["queue"]);
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...arcFromQueue,
          netChange("rename-serve", "updateTransition", "r2", "r3", {
            ...served,
            transitions: served.transitions.map((transition) => ({
              ...transition,
              name: "Attend",
            })),
          }),
        ]),
        signal,
      ],
    }),
  ).toEqual([
    { kind: "transition", id: "serve", name: "Attend", change: "updated" },
  ]);
});

test("a type the report listed only for its elements, changed itself after it, is reported", () => {
  const sized = [
    netRead("r1", withOrderElements([])),
    netChange(
      "add-size",
      "addTypeElement",
      "r1",
      "r2",
      withOrderElements(["size"]),
    ),
  ];
  const signal = storedSignal("signal-1", [
    ...opening,
    assistant("assistant-1", sized),
  ]);
  const ordered = withOrderElements(["size"]);
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [
          ...sized,
          netChange("rename-order", "updateType", "r2", "r3", {
            ...ordered,
            types: ordered.types.map((type) => ({ ...type, name: "Purchase" })),
          }),
        ]),
        signal,
      ],
    }),
  ).toEqual([
    { kind: "type", id: "order", name: "Purchase", change: "updated" },
  ]);
});

/** A commit made at the start of the turn, holding a reflection that names the given elements. */
const reflectionFirst = (netElements: { id: string }[]) =>
  recordedCommit([...opening, assistant("assistant-1", [])], "ledger-1", [
    entity,
    [
      "reflection/create",
      {
        text: "Customers wait in the queue to be served.",
        netElements,
        entities: ["$0"],
      },
    ],
  ]);

test("a turn whose commit holds a reflection naming the element it changed gives nothing", () => {
  const commit = reflectionFirst([{ id: "queue" }]);
  expect(commit.output).toMatchObject({ status: "recorded" });
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [commit, ...changes.slice(0, 2)]),
      ],
    }),
  ).toBeUndefined();
});

test("a turn whose reflection names a transition gives nothing for the arcs it changed under it", () => {
  const commit = reflectionFirst([{ id: "serve" }]);
  expect(commit.output).toMatchObject({ status: "recorded" });
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [commit, ...arcFromQueue, arcFromDesk]),
      ],
    }),
  ).toBeUndefined();
});

test("a turn that changed two elements, one named by a reflection, gives only the other", () => {
  const commit = reflectionFirst([{ id: "queue" }]);
  expect(commit.output).toMatchObject({ status: "recorded" });
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", [commit, ...changes])],
    }),
  ).toEqual([{ kind: "place", id: "desk", name: "desk", change: "added" }]);
});

/** A call of the same step as the commit, still running when the commit ran. */
const pending = (part: ReturnType<typeof netChange>) => ({
  type: part.type,
  toolName: part.toolName,
  toolCallId: part.toolCallId,
  state: "input-available",
  input: part.input,
});

/**
 * A commit run beside a change still pending, as history records it once that
 * change has settled into the part before it, with the list its receipt held.
 */
const commitBesidePending = (
  before: readonly unknown[],
  running: ReturnType<typeof netChange>,
  unexplainedChanges: readonly object[],
) => {
  const commit = recordedCommit(
    [...opening, assistant("assistant-1", before)],
    "ledger-1",
  );
  return [
    ...before,
    running,
    { ...commit, output: { ...commit.output, unexplainedChanges } },
  ];
};

test("a commit's receipt lists the arcs settled before it by ID, and none still pending beside it", () => {
  expect(
    receiptUnexplainedChanges({
      history: {
        messages: [
          ...opening,
          assistant("assistant-1", [
            ...arcFromQueue,
            pending(arcFromDesk),
            {
              type: "dynamic-tool",
              toolName: "ledger_commit",
              toolCallId: "ledger-1",
              state: "input-available",
              input: { entries: [entity] },
            },
          ]),
        ],
      },
      toolCallId: "ledger-1",
      reflections: [],
      turnId: "user-1",
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("queue")],
    },
  ]);
});

test("an arc added by a call that ran beside a commit is reported, though the receipt counted another arc under its transition", () => {
  const parts = commitBesidePending(arcFromQueue, arcFromDesk, [
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("queue")],
    },
  ]);
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", parts)],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("desk")],
    },
  ]);
});

test("an element a receipt holds, changed again by a call that ran beside the commit, is not reported again", () => {
  const renamed = netChange(
    "rename",
    "updatePlace",
    "r3",
    "r4",
    netWith([{ id: "queue", name: "Waiting" }, { id: "desk" }]),
  );
  const placeParts = commitBesidePending(changes, renamed, [
    { kind: "place", id: "queue", name: "queue", change: "added" },
    { kind: "place", id: "desk", name: "desk", change: "added" },
  ]);
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", placeParts)],
    }),
  ).toBeUndefined();
  const arcParts = commitBesidePending(
    arcFromQueue,
    netChange("arc-queue-removed", "removeArc", "r2", "r3", withServeArcs([])),
    [
      {
        kind: "transition",
        id: "serve",
        name: "Serve",
        arcs: 1,
        arcIds: [arcIdFrom("queue")],
      },
    ],
  );
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", arcParts)],
    }),
  ).toBeUndefined();
});

test("a receipt that counts an arc under a transition without its ID covers no arc", () => {
  const commit = recordedCommit(
    [...opening, assistant("assistant-1", arcFromQueue)],
    "ledger-1",
  );
  const counted = {
    ...commit,
    output: {
      ...commit.output,
      unexplainedChanges: [{ kind: "transition", id: "serve", arcs: 1 }],
    },
  };
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [...arcFromQueue, counted]),
      ],
    }),
  ).toEqual([
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 1,
      arcIds: [arcIdFrom("queue")],
    },
  ]);
});

test("a type element added by a call that ran beside a commit is reported, though the receipt counted another element under its type", () => {
  const sized = [
    netRead("r1", withOrderElements([])),
    netChange(
      "add-size",
      "addTypeElement",
      "r1",
      "r2",
      withOrderElements(["size"]),
    ),
  ];
  const parts = commitBesidePending(
    sized,
    netChange(
      "add-weight",
      "addTypeElement",
      "r2",
      "r3",
      withOrderElements(["size", "weight"]),
    ),
    [
      {
        kind: "type",
        id: "order",
        name: "Order",
        typeElements: 1,
        typeElementIds: ["size"],
      },
    ],
  );
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", parts)],
    }),
  ).toEqual([
    {
      kind: "type",
      id: "order",
      name: "Order",
      typeElements: 1,
      typeElementIds: ["weight"],
    },
  ]);
});

/** The queue place beside an Order type holding the same ID. */
const withQueueType = {
  ...netWith([{ id: "queue" }]),
  types: [
    {
      id: "queue",
      name: "Order",
      iconSlug: "circle",
      displayColor: "#000",
      elements: [],
    },
  ],
};
const placeAndType = [
  netRead("r1", netWith([])),
  netChange("queue", "addPlace", "r1", "r2", netWith([{ id: "queue" }])),
  netChange("queue-type", "addType", "r2", "r3", withQueueType),
];

test("a turn whose reflection names an ID a place and a type share gives nothing for either", () => {
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", placeAndType)],
    }),
  ).toEqual([
    { kind: "place", id: "queue", name: "queue", change: "added" },
    { kind: "type", id: "queue", name: "Order", change: "added" },
  ]);
  const commit = reflectionFirst([{ id: "queue" }]);
  expect(commit.output).toMatchObject({ status: "recorded" });
  expect(
    turnEndUnexplainedChanges({
      messages: [
        ...opening,
        assistant("assistant-1", [commit, ...placeAndType]),
      ],
    }),
  ).toBeUndefined();
});

test("a turn whose reflection names an element it removed gives nothing, though no net holds the element", () => {
  const removal = [
    netRead("r1", netWith([{ id: "queue" }])),
    netChange("drop-queue", "removePlace", "r1", "r2", netWith([])),
  ];
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", removal)],
    }),
  ).toEqual([{ kind: "place", id: "queue", name: "queue", change: "removed" }]);
  const commit = reflectionFirst([{ id: "queue" }]);
  expect(
    turnEndUnexplainedChanges({
      messages: [...opening, assistant("assistant-1", [commit, ...removal])],
    }),
  ).toBeUndefined();
});
