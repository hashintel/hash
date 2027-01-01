import * as v from "valibot";
import { expect, test } from "vitest";

import {
  generatedArcId,
  ledgerAppendSchema,
  prepareAppend,
} from "@hashintel/brunch-agent";

import { buildRunPacket } from "./build-run-packet.ts";
import {
  netChangeAccountsOf,
  type RunHistoryMessage,
} from "./net-change-account.ts";
import { renderRunPacket } from "./render-run-packet.ts";

const place = (id: string, extra: object = {}) => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  ...extra,
});
const net = (
  places: object[],
  transitions: object[] = [],
): Record<string, unknown> => ({
  places,
  transitions,
  types: [],
  parameters: [],
  differentialEquations: [],
});
const serve = {
  id: "serve",
  name: "serve",
  inputArcs: [
    {
      endpoint: { kind: "place", placeId: "queue" },
      weight: 1,
      type: "standard",
    },
  ],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "return true;",
  transitionKernelCode: "",
};
const read = (revision: string, definition: object) => ({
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
const change = (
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
/** An applied edit to a description alone: it moves no revision. */
const describe = (toolCallId: string, placeId: string, before: string) => ({
  type: "dynamic-tool",
  toolName: "updatePlace",
  toolCallId,
  state: "output-available",
  input: { placeId, update: { description: "Where cases wait." } },
  output: {
    brunchBrowserResult: true,
    output: {
      title: "updatePlace",
      target: { kind: "selection", item: { type: "place", id: placeId } },
      applied: true,
    },
    metadata: { documentRevision: { before } },
  },
});
const user = (id: string, submissionId: string): RunHistoryMessage => ({
  id,
  role: "user",
  purpose: "user",
  submissionId,
  parts: [{ type: "text", text: id }],
});
const assistant = (
  id: string,
  submissionId: string,
  parts: readonly unknown[],
): RunHistoryMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  submissionId,
  parts,
});

const reflectionOf = (ids: { id: string; typeId?: string }[]) => [
  "reflection/create",
  { text: "Why.", netElements: ids },
];
const entityEntry = [
  "entity/create",
  { name: "Queue", kind: "resource", origin: "stated", status: "confirmed" },
];

/** A commit as history records it once `ledger_commit` has run over the history before it. */
const committed = (
  messages: readonly RunHistoryMessage[],
  toolCallId: string,
  entries: unknown[],
) => {
  const parsed = v.parse(ledgerAppendSchema, { entries }).entries;
  const pending = {
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId,
    state: "input-available",
    input: { entries },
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
    entries: parsed,
  });
  return { ...pending, state: "output-available", output };
};

/** Appends a commit to the last message, computing its receipt over what came before. */
const withCommit = (
  messages: RunHistoryMessage[],
  toolCallId: string,
  entries: unknown[],
): RunHistoryMessage[] => {
  const last = messages.at(-1);
  if (last === undefined) throw new Error("No message to commit in.");
  return [
    ...messages.slice(0, -1),
    {
      ...last,
      parts: [...last.parts, committed(messages, toolCallId, entries)],
    },
  ];
};

const one = net([place("queue")]);
const two = net([place("queue")], [serve]);
const three = net([place("queue"), place("desk")], [serve]);
const renamed = net(
  [place("queue"), place("desk", { name: "Front desk" })],
  [serve],
);
const four = net(
  [place("queue"), place("desk", { name: "Front desk" }), place("exit")],
  [serve],
);

// 1: queue, serve and its arc, all named (the arc through serve).
let messages: RunHistoryMessage[] = [
  user("user-1", "sub-1"),
  assistant("assistant-1", "sub-1", [
    read("r0", net([])),
    change("add-queue", "addPlace", "r0", "r1", one),
    change("add-serve", "addTransition", "r1", "r2", two),
  ]),
];
messages = withCommit(messages, "commit-1", [
  reflectionOf([{ id: "queue" }, { id: "serve" }]),
]);
// 2: desk, changed twice, listed in the receipt and named in exchange 4.
messages = [
  ...messages,
  user("user-2", "sub-2"),
  assistant("assistant-2", "sub-2", [
    change("add-desk", "addPlace", "r2", "r3", three),
    change("rename-desk", "updatePlace", "r3", "r4", renamed),
  ]),
];
messages = withCommit(messages, "commit-2", [entityEntry]);
const withLobby = net(
  [
    place("queue"),
    place("desk", { name: "Front desk" }),
    place("exit"),
    place("lobby"),
  ],
  [serve],
);
/** An end-of-turn signal as recorded runs store it: after the whole response. */
const storedSignal = (
  id: string,
  submissionId: string,
  unexplainedChanges: readonly object[],
): RunHistoryMessage => ({
  id,
  role: "system",
  purpose: "dispatch",
  submissionId,
  signal: { tagName: "brunch.unexplained-changes" },
  parts: [
    {
      type: "text",
      text: JSON.stringify({
        note: "Host check at the end of this turn: these net elements were changed in this turn and no reflection names them, so the Ledger lists them as unexplained. This is a report and requires nothing. If a reason for a change is worth recording, record it with ledger_commit; otherwise end the turn without repeating your reply.",
        unexplainedChanges,
      }),
    },
  ],
});
// 3: exit, listed by the end-of-turn signal; then lobby, added after it and listed by a second.
messages = [
  ...messages,
  user("user-3", "sub-3"),
  assistant("assistant-3", "sub-3", [
    change("add-exit", "addPlace", "r4", "r4b", four),
    change("add-lobby", "addPlace", "r4b", "r5", withLobby),
  ]),
  storedSignal("signal-3", "sub-3", [
    { kind: "place", id: "exit", name: "exit", change: "added" },
  ]),
  storedSignal("signal-3b", "sub-3", [
    { kind: "place", id: "lobby", name: "lobby", change: "added" },
  ]),
];
// 4: desk named; then a description-only edit to queue after the commit, which nothing names or lists.
messages = [
  ...messages,
  user("user-4", "sub-4"),
  assistant("assistant-4", "sub-4", [read("r5", withLobby)]),
];
messages = withCommit(messages, "commit-4", [reflectionOf([{ id: "desk" }])]);
messages = messages.map((message) =>
  message.id === "assistant-4"
    ? {
        ...message,
        parts: [...message.parts, describe("describe-queue", "queue", "r5")],
      }
    : message,
);
const history = { messages };

const zero = {
  elementsChanged: 0,
  withoutRevision: 0,
  unestablished: 0,
  namedByOwnId: 0,
  namedThroughParent: 0,
  namedLater: 0,
  listedInReceipt: 0,
  listedAtTurnEnd: 0,
  turnEndSignals: 0,
  neither: 0,
};

test("an exchange whose changes a reflection names counts them by own id and through a parent", () => {
  expect(netChangeAccountsOf(history).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 3,
    namedByOwnId: 2,
    namedThroughParent: 1,
  });
});

test("an element changed twice counts once, listed in its receipt and named later", () => {
  expect(netChangeAccountsOf(history).get("sub-2")).toEqual({
    ...zero,
    elementsChanged: 1,
    namedLater: 1,
    listedInReceipt: 1,
  });
});

test("an exchange where the end-of-turn signal fired twice counts both signals and what they listed", () => {
  expect(netChangeAccountsOf(history).get("sub-3")).toEqual({
    ...zero,
    elementsChanged: 2,
    listedAtTurnEnd: 2,
    turnEndSignals: 2,
  });
});

test("a description-only edit counts as a change without a revision, and as neither named nor listed when nothing does", () => {
  expect(netChangeAccountsOf(history).get("sub-4")).toEqual({
    ...zero,
    elementsChanged: 1,
    withoutRevision: 1,
    neither: 1,
  });
});

const arcFrom = (placeId: string) => ({
  endpoint: { kind: "place", placeId },
  weight: 1,
  type: "standard",
});
const withArcs = (placeIds: string[]) =>
  net(
    [place("queue"), place("desk")],
    [{ ...serve, inputArcs: placeIds.map(arcFrom) }],
  );
const opened = user("user-1", "sub-1");
const firstArc = [
  read("r0", withArcs([])),
  change("arc-queue", "addArc", "r0", "r1", withArcs(["queue"])),
];
const secondArc = change(
  "arc-desk",
  "addArc",
  "r1",
  "r2",
  withArcs(["queue", "desk"]),
);
/** The end-of-turn signal for the first arc, as recorded runs store it. */
const firstArcSignal = () =>
  storedSignal("signal-1", "sub-1", [
    {
      kind: "transition",
      id: "serve",
      name: "serve",
      arcs: 1,
      arcIds: [
        generatedArcId({
          transitionId: "serve",
          arcDirection: "input",
          placeId: "queue",
        }),
      ],
    },
  ]);

test("an arc added after an end-of-turn signal counted another arc under its transition counts as neither named nor listed", () => {
  const arcHistory = {
    messages: [
      opened,
      assistant("assistant-1", "sub-1", [...firstArc, secondArc]),
      firstArcSignal(),
    ],
  };
  expect(netChangeAccountsOf(arcHistory).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    listedAtTurnEnd: 1,
    turnEndSignals: 1,
    neither: 1,
  });
});

test("an arc added under a transition after the signal's one arc there was named counts as neither, though the count is unchanged", () => {
  const commit = committed(
    [opened, assistant("assistant-1", "sub-1", firstArc)],
    "commit-1",
    [
      reflectionOf([
        {
          id: generatedArcId({
            transitionId: "serve",
            arcDirection: "input",
            placeId: "queue",
          }),
        },
      ]),
    ],
  );
  const arcHistory = {
    messages: [
      opened,
      assistant("assistant-1", "sub-1", [...firstArc, commit, secondArc]),
      firstArcSignal(),
    ],
  };
  expect(netChangeAccountsOf(arcHistory).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    namedByOwnId: 1,
    turnEndSignals: 1,
    neither: 1,
  });
});

test("a transition changed itself after a signal listed it only for its arcs counts as neither named nor listed", () => {
  const served = withArcs(["queue"]);
  const renameServe = change("rename-serve", "updateTransition", "r1", "r2", {
    ...served,
    transitions: [{ ...serve, name: "attend" }],
  });
  const renameHistory = {
    messages: [
      opened,
      assistant("assistant-1", "sub-1", [...firstArc, renameServe]),
      firstArcSignal(),
    ],
  };
  expect(netChangeAccountsOf(renameHistory).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    listedAtTurnEnd: 1,
    turnEndSignals: 1,
    neither: 1,
  });
});

test("an arc added by a call that ran beside a commit counts as neither, though the receipt counted another arc under its transition", () => {
  const commit = committed(
    [opened, assistant("assistant-1", "sub-1", firstArc)],
    "commit-1",
    [entityEntry],
  );
  // The receipt as the commit computed it with the second arc still pending.
  const receipt = {
    ...commit,
    output: {
      ...commit.output,
      unexplainedChanges: [
        {
          kind: "transition",
          id: "serve",
          name: "serve",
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
    },
  };
  const arcHistory = {
    messages: [
      opened,
      assistant("assistant-1", "sub-1", [...firstArc, secondArc, receipt]),
    ],
  };
  expect(netChangeAccountsOf(arcHistory).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    listedInReceipt: 1,
    neither: 1,
  });
});

const withSizedTypes = (sizeType: string) => ({
  ...net([]),
  types: ["order", "package"].map((id) => ({
    id,
    name: id,
    elements: [{ id: "size", name: "size", type: sizeType }],
  })),
});

test("a constraint an old receipt or signal listed by its call alone counts as listed", () => {
  const withConstraints = (...ids: string[]) => ({
    ...one,
    constraints: ids.map((id) => ({ id, name: id })),
  });
  const opening = user("user-1", "sub-1");
  const listedInReceipt = [
    read("r0", one),
    change("add-first", "addConstraint", "r0", "r1", withConstraints("first")),
  ];
  const commit = committed(
    [opening, assistant("assistant-1", "sub-1", listedInReceipt)],
    "commit-1",
    [entityEntry],
  );
  const accounts = netChangeAccountsOf({
    messages: [
      opening,
      assistant("assistant-1", "sub-1", [
        ...listedInReceipt,
        {
          ...commit,
          output: {
            ...commit.output,
            unexplainedChanges: [
              { operation: "addConstraint", toolCallId: "add-first" },
            ],
          },
        },
        change(
          "add-second",
          "addConstraint",
          "r1",
          "r2",
          withConstraints("first", "second"),
        ),
      ]),
      storedSignal("signal-1", "sub-1", [
        { operation: "addConstraint", toolCallId: "add-second" },
      ]),
    ],
  });
  expect(accounts.get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    listedInReceipt: 1,
    listedAtTurnEnd: 1,
    turnEndSignals: 1,
  });
});

test("type elements with one ID in two types count as two elements, each named or not by its own type", () => {
  const resized = [
    opened,
    assistant("assistant-1", "sub-1", [
      read("r0", withSizedTypes("real")),
      change("resize", "updateTypeElement", "r0", "r1", withSizedTypes("int")),
    ]),
  ];
  const typeHistory = {
    messages: withCommit(resized, "commit-1", [
      reflectionOf([{ id: "order" }]),
    ]),
  };
  expect(netChangeAccountsOf(typeHistory).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    namedThroughParent: 1,
    listedInReceipt: 1,
  });
});

test("a type element named with its type counts by own id, and one with the same ID named by its type alone counts through a parent", () => {
  const resized = [
    opened,
    assistant("assistant-1", "sub-1", [
      read("r0", withSizedTypes("real")),
      change("resize", "updateTypeElement", "r0", "r1", withSizedTypes("int")),
    ]),
  ];
  const typeHistory = {
    messages: withCommit(resized, "commit-1", [
      reflectionOf([{ id: "size", typeId: "order" }, { id: "package" }]),
    ]),
  };
  expect(netChangeAccountsOf(typeHistory).get("sub-1")).toEqual({
    ...zero,
    elementsChanged: 2,
    namedByOwnId: 1,
    namedThroughParent: 1,
  });
});

const packetInput = {
  label: "run-test",
  metadata: null,
  submissions: ["sub-1", "sub-2", "sub-3", "sub-4", "sub-5"].map(
    (submissionId, index) => ({
      submissionId,
      acceptedAt: index * 10_000,
      settledAt: index * 10_000 + 5_000,
    }),
  ),
  events: [],
  chronology: new Map(),
  skipped: { batches: 0, events: 0, chronologyLines: 0 },
  finalLedger: null,
  finalNet: null,
};

test("the packet gives each exchange its account and the run its totals", () => {
  const packet = buildRunPacket({ ...packetInput, history });
  expect(packet.exchanges.map((exchange) => exchange.netChangeAccount)).toEqual(
    [
      expect.objectContaining({ elementsChanged: 3 }),
      expect.objectContaining({ elementsChanged: 1, listedInReceipt: 1 }),
      expect.objectContaining({ turnEndSignals: 2 }),
      expect.objectContaining({ neither: 1 }),
      // An exchange history holds no turn of changed nothing.
      zero,
    ],
  );
  expect(packet.summary.netChangeTotals).toEqual({
    elementsChanged: 7,
    withoutRevision: 1,
    unestablished: 0,
    namedByOwnId: 2,
    namedThroughParent: 1,
    namedLater: 1,
    listedInReceipt: 1,
    listedAtTurnEnd: 2,
    turnEndSignals: 2,
    neither: 1,
  });
});

test("without a snapshot the accounts and totals are null", () => {
  const packet = buildRunPacket(packetInput);
  expect(
    packet.exchanges.every((exchange) => exchange.netChangeAccount === null),
  ).toBe(true);
  expect(packet.summary.netChangeTotals).toBeNull();
  expect(renderRunPacket(packet)).toContain(
    "- Net changes accounted for: unknown without a snapshot",
  );
});

test("the Markdown gives the named share and a table by exchange, and calls out what nothing accounts for", () => {
  const markdown = renderRunPacket(buildRunPacket({ ...packetInput, history }));
  expect(markdown).toContain(
    "- Net changes accounted for: 3 of 7 elements named in their exchange (43%: 2 by own id, 1 through a parent), 1 named later; 1 listed in a receipt, 2 at turn end (2 signals); **1 neither named nor listed**",
  );
  expect(markdown).toContain("## Net changes by exchange");
  expect(markdown).toContain(
    "| 2 | 0 | 1 | 0 | 0 | 0 | 1 | 1 | – | 0 | 0 |\n| 3 | 0 | 2 | 0 | 0 | 0 | 0 | 0 | 2 | 2 | 0 |\n| 4 | 0 | 1 | 1 | 0 | 0 | 0 | 0 | – | 0 | **1** |",
  );
});
