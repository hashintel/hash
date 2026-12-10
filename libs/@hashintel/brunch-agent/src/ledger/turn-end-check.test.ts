import * as v from "valibot";
import { expect, test } from "vitest";

import { brunchSignals } from "../constants";
import { ledgerAppendSchema } from "./append";
import { prepareAppend, type LedgerHistoryMessage } from "./commits";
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
) => {
  const entries = v.parse(ledgerAppendSchema, { entries: [entity] }).entries;
  const pending = {
    type: "dynamic-tool",
    toolName: "ledger_commit",
    toolCallId,
    state: "input-available",
    input: { entries: [entity], endTurn: true },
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
    unexplainedChanges: expect.arrayContaining([
      expect.objectContaining({ id: "exit" }),
    ]),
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
          elementId: name,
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
      { kind: "type", id: "order", change: "added", typeElements: 1 },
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
  ).toEqual([{ kind: "type", id: "order", name: "Order", typeElements: 1 }]);
});
