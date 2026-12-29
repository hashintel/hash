import * as v from "valibot";
import { expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { generatedArcId } from "../../hosts/petrinaut/net-element-ids";
import { ledgerAppendSchema } from "./append";
import { foldCommits, prepareAppend, uncheckedChangesNote } from "./commits";

import type { LedgerHistoryMessage } from "./commits";

const netWith = (
  places: string[],
  transitions: { id: string; inputs: string[] }[] = [],
) => ({
  places: places.map((id) => ({
    id,
    name: id,
    colorId: null,
    dynamicsEnabled: false,
  })),
  transitions: transitions.map(({ id, inputs }) => ({
    id,
    name: id,
    inputArcs: inputs.map((placeId) => ({
      endpoint: { kind: "place", placeId },
      weight: 1,
      type: "standard",
    })),
    outputArcs: [],
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: "",
  })),
  types: [],
  parameters: [],
  differentialEquations: [],
});
const netRead = (toolCallId: string, revision: string, definition: object) => ({
  type: "dynamic-tool",
  toolName: "getLatestNetDefinition",
  toolCallId,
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
/** Entries as `ledger_commit` receives them, parsed by its input schema. */
const entriesOf = (entries: unknown) =>
  v.parse(ledgerAppendSchema, { entries }).entries;
const queueEntity = [
  "entity/create",
  { name: "Queue", kind: "resource", origin: "stated", status: "confirmed" },
];
const pendingCommit = (toolCallId: string, entries: readonly unknown[]) => ({
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId,
  state: "input-available",
  input: { entries },
});
const userTurn = (id: string, text: string) => ({
  id,
  role: "user" as const,
  parts: [{ type: "text", text }],
});
const assistantTurn = (id: string, parts: readonly unknown[]) => ({
  id,
  role: "assistant" as const,
  parts,
});

test("a receipt lists the elements its turn changed that no reflection names, arcs as a count under their transition", () => {
  const output = prepareAppend({
    history: {
      messages: [
        userTurn("user-1", "Customers queue, then get served."),
        assistantTurn("assistant-1", [
          netRead("read", "r1", netWith([])),
          netChange(
            "queue",
            "addPlace",
            "r1",
            "r2",
            netWith(["queue", "desk"]),
          ),
          netChange(
            "serve",
            "addTransition",
            "r2",
            "r3",
            netWith(
              ["queue", "desk"],
              [{ id: "serve", inputs: ["queue", "desk"] }],
            ),
          ),
          pendingCommit("ledger-1", [
            queueEntity,
            [
              "reflection/create",
              {
                text: "Customers wait in one queue.",
                netElements: [{ id: "queue" }],
                entities: ["$0"],
              },
            ],
          ]),
        ]),
      ],
    },
    toolCallId: "ledger-1",
    entries: entriesOf([
      queueEntity,
      [
        "reflection/create",
        {
          text: "Customers wait in one queue.",
          netElements: [{ id: "queue" }],
          entities: ["$0"],
        },
      ],
    ]),
  });
  expect(output).toMatchObject({
    status: "recorded",
    unexplainedChanges: [
      { kind: "place", id: "desk", name: "desk", change: "added" },
      {
        kind: "transition",
        id: "serve",
        name: "serve",
        change: "added",
        arcs: 2,
      },
    ],
  });
});

test("a receipt lists no change of an earlier turn, and no field when nothing is left unexplained", () => {
  const history = {
    messages: [
      userTurn("user-1", "Customers queue."),
      assistantTurn("assistant-1", [
        netRead("read", "r1", netWith([])),
        netChange("queue", "addPlace", "r1", "r2", netWith(["queue"])),
      ]),
      userTurn("user-2", "It is a location."),
      assistantTurn("assistant-2", [pendingCommit("ledger-1", [queueEntity])]),
    ],
  };
  const output = prepareAppend({
    history,
    toolCallId: "ledger-1",
    entries: entriesOf([queueEntity]),
  });
  expect(output.status).toBe("recorded");
  expect(output).not.toHaveProperty("unexplainedChanges");
});

test("a receipt gives the arcs settled before it by ID, and none still pending beside it", () => {
  const withArcsFrom = (inputs: string[]) =>
    netWith(["queue", "desk"], [{ id: "serve", inputs }]);
  const output = prepareAppend({
    history: {
      messages: [
        userTurn("user-1", "Serving takes from the queue and the desk."),
        assistantTurn("assistant-1", [
          netRead("read", "r1", withArcsFrom([])),
          netChange("arc-queue", "addArc", "r1", "r2", withArcsFrom(["queue"])),
          {
            type: "dynamic-tool",
            toolName: "addArc",
            toolCallId: "arc-desk",
            state: "input-available",
            input: {},
          },
          pendingCommit("ledger-1", [queueEntity]),
        ]),
      ],
    },
    toolCallId: "ledger-1",
    entries: entriesOf([queueEntity]),
  });
  expect(output).toMatchObject({
    unexplainedChanges: [
      {
        kind: "transition",
        id: "serve",
        arcs: 1,
        arcIds: [
          generatedArcId({
            transitionId: "serve",
            arcDirection: "input",
            placeId: "queue",
          }),
        ],
      },
    ],
  });
});

test("a receipt has no field when its turn's changes are all named", () => {
  const entries = [
    [
      "reflection/create",
      {
        text: "One queue.",
        netElements: [{ id: "queue" }],
      },
    ],
  ];
  const output = prepareAppend({
    history: {
      messages: [
        userTurn("user-1", "Customers queue."),
        assistantTurn("assistant-1", [
          netRead("read", "r1", netWith([])),
          netChange("queue", "addPlace", "r1", "r2", netWith(["queue"])),
          pendingCommit("ledger-1", entries),
        ]),
      ],
    },
    toolCallId: "ledger-1",
    entries: entriesOf(entries),
  });
  expect(output.status).toBe("recorded");
  expect(output).not.toHaveProperty("unexplainedChanges");
});

test("a receipt has no field when a reflection names the constraint its turn added", () => {
  const id = toPetrinautId("wait-limit");
  const entries = [
    [
      "reflection/create",
      { text: "Holds the user's limit.", netElements: [{ id }] },
    ],
  ];
  const output = prepareAppend({
    history: {
      messages: [
        userTurn("user-1", "Never more than ten in the queue."),
        assistantTurn("assistant-1", [
          netRead("read", "r1", netWith(["queue"])),
          netChange("limit", "petrinaut_create_constraint", "r1", "r2", {
            ...netWith(["queue"]),
            constraints: [{ id, name: "WaitLimit", expression: "queue <= 10" }],
          }),
          pendingCommit("ledger-1", entries),
        ]),
      ],
    },
    toolCallId: "ledger-1",
    entries: entriesOf(entries),
  });
  expect(output.status).toBe("recorded");
  expect(output).not.toHaveProperty("unexplainedChanges");
});

test("the fold reads a recorded receipt with and without the unexplained changes", () => {
  const recorded = (toolCallId: string, ids: string[], extra: object = {}) => ({
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId,
    state: "output-available",
    input: { entries: [queueEntity] },
    output: {
      status: "recorded",
      commitId: toolCallId,
      revision: 1,
      ids,
      ...extra,
    },
  });
  const { commits, rejected } = foldCommits({
    messages: [
      userTurn("user-1", "Customers queue."),
      assistantTurn("assistant-1", [
        recorded("ledger-1", ["e1"], {
          unexplainedChanges: [
            { kind: "place", id: "desk", change: "added" },
            { kind: "transition", id: "serve", arcs: 2 },
            { operation: "addPlace", toolCallId: "unknown" },
          ],
        }),
        recorded("ledger-2", ["e2"]),
      ]),
    ],
  });
  expect(rejected).toEqual([]);
  expect(commits.map(({ commitId }) => commitId)).toEqual([
    "ledger-1",
    "ledger-2",
  ]);
});

const receiptHistory = (output: object) => ({
  messages: [
    userTurn("user-1", "Customers queue."),
    assistantTurn("assistant-1", [
      {
        type: "dynamic-tool",
        toolName: "ledger_commit",
        toolCallId: "ledger-1",
        state: "output-available",
        input: { entries: [queueEntity] },
        output,
      },
    ]),
  ],
});

test("the fold keeps a recorded commit whose receipt carries an unexplained-changes list of another shape", () => {
  const { state, commits, rejected } = foldCommits(
    receiptHistory({
      status: "recorded",
      commitId: "ledger-1",
      revision: 1,
      ids: ["e1"],
      unexplainedChanges: [
        { kind: "inhibitor-arc", id: "block", change: "added" },
        { kind: "transition", id: "serve", arcs: "two" },
      ],
    }),
  );
  expect(rejected).toEqual([]);
  expect(commits.map(({ commitId }) => commitId)).toEqual(["ledger-1"]);
  expect(
    state.entities.map(({ address, name }) => ({ address, name })),
  ).toEqual([{ address: "e1", name: "Queue" }]);
});

test("the fold keeps a recorded commit whose receipt carries a field it does not know", () => {
  const { state, rejected } = foldCommits(
    receiptHistory({
      status: "recorded",
      commitId: "ledger-1",
      revision: 1,
      ids: ["e1"],
      laterReport: { anything: true },
    }),
  );
  expect(rejected).toEqual([]);
  expect(state.entities.map(({ address }) => address)).toEqual(["e1"]);
});

test("the fold skips a recorded commit whose receipt has no IDs", () => {
  const { state, commits, rejected } = foldCommits(
    receiptHistory({ status: "recorded", commitId: "ledger-1", revision: 1 }),
  );
  expect(commits).toEqual([]);
  expect(rejected).toEqual([]);
  expect(state.entities).toEqual([]);
});

test("a receipt lists an edit that moved no revision, such as to a description, when no reflection names its element", () => {
  const describe = {
    type: "dynamic-tool",
    toolName: "updatePlace",
    toolCallId: "describe",
    state: "output-available",
    input: { placeId: "queue", update: { description: "Where cases wait." } },
    output: {
      brunchBrowserResult: true,
      output: {
        title: "Updated place queue",
        target: { kind: "selection", item: { type: "place", id: "queue" } },
        applied: true,
      },
      metadata: { documentRevision: { before: "r1" } },
    },
  };
  const receipt = (entries: readonly unknown[]) =>
    prepareAppend({
      history: {
        messages: [
          userTurn("user-1", "Say what the queue is."),
          assistantTurn("assistant-1", [
            netRead("read", "r1", netWith(["queue"])),
            describe,
            pendingCommit("ledger-1", entries),
          ]),
        ],
      },
      toolCallId: "ledger-1",
      entries: entriesOf(entries),
    });
  expect(receipt([queueEntity])).toMatchObject({
    status: "recorded",
    unexplainedChanges: [
      { kind: "place", id: "queue", name: "queue", change: "updated" },
    ],
  });
  const named = [
    [
      "reflection/create",
      {
        text: "The queue holds the cases waiting.",
        netElements: [{ id: "queue" }],
      },
    ],
  ];
  expect(receipt(named)).not.toHaveProperty("unexplainedChanges");
});

test("a receipt reports a conclusion that lost its support once, and not again on a commit that changes nothing about it", () => {
  const claim = (text: string, edges: object = {}) => [
    "claim/create",
    {
      text,
      entities: ["e1"],
      origin: "stated",
      status: "confirmed",
      ...edges,
    },
  ];
  const messages: LedgerHistoryMessage[] = [];
  const notesOn = (entry: unknown[]) => {
    const turn = messages.length;
    const toolCallId = `ledger-${turn}`;
    const call = pendingCommit(toolCallId, [entry]);
    messages.push(userTurn(`user-${turn}`, "Go on."));
    const output = prepareAppend({
      history: {
        messages: [...messages, assistantTurn(`assistant-${turn}`, [call])],
      },
      toolCallId,
      entries: entriesOf([entry]),
    });
    if (output.status === "refused") throw new Error(output.message);
    messages.push(
      assistantTurn(`assistant-${turn}`, [
        { ...call, state: "output-available", output },
      ]),
    );
    return output.notes ?? [];
  };
  const entries = [
    queueEntity,
    claim("45/hr"),
    claim("12 agents", { derivedFrom: ["c1"] }),
    claim("52/hr", { contradicts: ["c1"] }),
    claim("45 external + 7 transfers = 52", { reconciles: ["c1", "c3"] }),
    claim("transfers are disabled", { contradicts: ["c4"] }),
    claim("the desk opens at 8"),
    claim("only since May", { refines: ["c5"] }),
  ];
  const [, , , contradicted, reconciled, contested, ...later] =
    entries.map(notesOn);
  expect(contradicted).toEqual([
    "c2 is now stale: it was derived from c1, which is in a conflict.",
  ]);
  expect(reconciled).toEqual([]);
  expect(contested).toEqual([
    "c2 is now stale: it was derived from c1, which is in a conflict; see c4.",
  ]);
  expect(later).toEqual([[], []]);
});

/**
 * A turn that read a net with no definition and then changed it: deriving the
 * turn's net changes from this history throws.
 */
const underivableHistory = {
  messages: [
    userTurn("user-1", "Customers queue."),
    assistantTurn("assistant-1", [
      netRead("read", "r1", {}),
      netChange("queue", "addPlace", "r1", "r2", netWith(["queue"])),
      pendingCommit("ledger-1", [queueEntity]),
    ]),
  ],
};

test("a commit is recorded with a note, and the failure reported, when its turn's net changes cannot be derived", () => {
  const failures: unknown[] = [];
  const output = prepareAppend({
    history: underivableHistory,
    toolCallId: "ledger-1",
    entries: entriesOf([queueEntity]),
    reportUnexplainedChangesFailure: (error) => {
      failures.push(error);
    },
  });
  expect(output).toMatchObject({
    status: "recorded",
    ids: ["e1"],
    notes: [uncheckedChangesNote],
  });
  expect(output).not.toHaveProperty("unexplainedChanges");
  expect(failures).toEqual([expect.any(TypeError)]);
});

test("a commit is recorded with the same receipt when nothing is given to report the failure to", () => {
  const output = prepareAppend({
    history: underivableHistory,
    toolCallId: "ledger-1",
    entries: entriesOf([queueEntity]),
  });
  expect(output).toMatchObject({
    status: "recorded",
    ids: ["e1"],
    notes: [uncheckedChangesNote],
  });
  expect(output).not.toHaveProperty("unexplainedChanges");
});

test("a commit whose turn's net changes can be derived carries no such note and reports nothing", () => {
  const failures: unknown[] = [];
  const output = prepareAppend({
    history: {
      messages: [
        userTurn("user-1", "Customers queue."),
        assistantTurn("assistant-1", [
          netRead("read", "r1", netWith([])),
          netChange("queue", "addPlace", "r1", "r2", netWith(["queue"])),
          pendingCommit("ledger-1", [queueEntity]),
        ]),
      ],
    },
    toolCallId: "ledger-1",
    entries: entriesOf([queueEntity]),
    reportUnexplainedChangesFailure: (error) => {
      failures.push(error);
    },
  });
  expect(output.status).toBe("recorded");
  expect(output).not.toHaveProperty("notes");
  expect(failures).toEqual([]);
});

test("the fold holds the records of a commit recorded when its turn's net changes could not be derived", () => {
  const output = prepareAppend({
    history: underivableHistory,
    toolCallId: "ledger-1",
    entries: entriesOf([queueEntity]),
  });
  const [userMessage, assistantMessage] = underivableHistory.messages;
  const { state, commits, rejected } = foldCommits({
    messages: [
      userMessage!,
      {
        ...assistantMessage!,
        parts: [
          ...assistantMessage!.parts.slice(0, -1),
          {
            type: "dynamic-tool",
            toolName: "ledger_commit",
            toolCallId: "ledger-1",
            state: "output-available",
            input: { entries: [queueEntity] },
            output,
          },
        ],
      },
    ],
  });
  expect(rejected).toEqual([]);
  expect(commits.map(({ commitId }) => commitId)).toEqual(["ledger-1"]);
  expect(
    state.entities.map(({ address, name }) => ({ address, name })),
  ).toEqual([{ address: "e1", name: "Queue" }]);
});

test("a receipt lists neither change when a reflection names an ID a place and a type share", () => {
  const withQueueType = {
    ...netWith(["queue"]),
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
  const entries = [
    [
      "reflection/create",
      { text: "The queue and its orders.", netElements: [{ id: "queue" }] },
    ],
  ];
  const output = prepareAppend({
    history: {
      messages: [
        userTurn("user-1", "Customers queue with orders."),
        assistantTurn("assistant-1", [
          netRead("read", "r1", netWith([])),
          netChange("queue", "addPlace", "r1", "r2", netWith(["queue"])),
          netChange("queue-type", "addType", "r2", "r3", withQueueType),
          pendingCommit("ledger-1", entries),
        ]),
      ],
    },
    toolCallId: "ledger-1",
    entries: entriesOf(entries),
  });
  expect(output.status).toBe("recorded");
  expect(output).not.toHaveProperty("unexplainedChanges");
});

/** A net of types, each with the attributes given, and places. */
const typedNet = (types: Record<string, string[]>, places: string[] = []) => ({
  ...netWith(places),
  types: Object.entries(types).map(([id, attributes]) => ({
    id,
    name: id,
    iconSlug: "circle",
    displayColor: "#000",
    elements: attributes.map((attribute) => ({
      id: attribute,
      name: attribute,
      type: "real",
    })),
  })),
});
const bare = typedNet({ order: [], package: [] });
const orderSized = typedNet({ order: ["size"], package: [] });
const bothSized = typedNet({ order: ["size"], package: ["size"] });
const packageSized = typedNet({ order: [], package: ["size"] });
const [storedOrder, storedPackage, storedSize] = [
  toPetrinautId("order"),
  toPetrinautId("package"),
  toPetrinautId("size"),
] as const;

const listedType = (id: string, attribute = "size") => ({
  kind: "type",
  id,
  name: id,
  typeElements: 1,
  typeElementIds: [attribute],
});
const sizePlace = { kind: "place", id: "size", name: "size", change: "added" };

/** Each net follows the one before by one change; the last turn's receipt lists what its reflection leaves unexplained. */
test.each([
  {
    name: "Order's names no change to Package's in a turn of its own",
    earlier: [bare, orderSized],
    turn: [bothSized],
    address: { id: "size", typeId: "order" },
    listed: [listedType("package")],
  },
  {
    name: "Package's names the change to Package's in a turn of its own",
    earlier: [bare, orderSized],
    turn: [bothSized],
    address: { id: "size", typeId: "package" },
    listed: undefined,
  },
  {
    name: "Order's names only Order's when one turn changes both",
    earlier: [bare],
    turn: [orderSized, bothSized],
    address: { id: "size", typeId: "order" },
    listed: [listedType("package")],
  },
  {
    name: "an address without a type names both",
    earlier: [bare],
    turn: [orderSized, bothSized],
    address: { id: "size" },
    listed: undefined,
  },
  {
    name: "the type's own address names its attribute",
    earlier: [bare],
    turn: [orderSized, bothSized],
    address: { id: "order" },
    listed: [listedType("package")],
  },
  {
    name: "Order's names no place of the same ID",
    earlier: [bare],
    turn: [orderSized, typedNet({ order: ["size"], package: [] }, ["size"])],
    address: { id: "size", typeId: "order" },
    listed: [sizePlace],
  },
  {
    name: "an address without a type names a place of the same ID too",
    earlier: [bare],
    turn: [orderSized, typedNet({ order: ["size"], package: [] }, ["size"])],
    address: { id: "size" },
    listed: undefined,
  },
  {
    name: "invented IDs name the attribute Petrinaut stored under UUIDs",
    earlier: [typedNet({ [storedOrder]: [], [storedPackage]: [] })],
    turn: [
      typedNet({ [storedOrder]: [storedSize], [storedPackage]: [storedSize] }),
    ],
    address: { id: "size", typeId: "order" },
    listed: [listedType(storedPackage, storedSize)],
  },
  {
    name: "Order's names the removal of Order's",
    earlier: [bothSized],
    turn: [packageSized],
    address: { id: "size", typeId: "order" },
    listed: undefined,
  },
  {
    name: "Package's does not name the removal of Order's",
    earlier: [bothSized],
    turn: [packageSized],
    address: { id: "size", typeId: "package" },
    listed: [listedType("order")],
  },
])(
  "where two types hold an attribute of one ID, $name",
  ({ earlier, turn, address, listed }) => {
    const entries = [
      ["reflection/create", { text: "Sized.", netElements: [address] }],
    ];
    const nets = [...earlier, ...turn];
    const calls = nets.map((net, index) =>
      index === 0
        ? netRead("read", "r0", net)
        : netChange(
            `change-${index}`,
            "addTypeElement",
            `r${index - 1}`,
            `r${index}`,
            net,
          ),
    );
    const output = prepareAppend({
      history: {
        messages: [
          userTurn("user-1", "Orders."),
          assistantTurn("assistant-1", calls.slice(0, earlier.length)),
          userTurn("user-2", "Sizes."),
          assistantTurn("assistant-2", [
            ...calls.slice(earlier.length),
            pendingCommit("ledger-1", entries),
          ]),
        ],
      },
      toolCallId: "ledger-1",
      entries: entriesOf(entries),
    });
    if (output.status === "refused") throw new Error(output.message);
    expect(output.unexplainedChanges).toEqual(listed);
  },
);
