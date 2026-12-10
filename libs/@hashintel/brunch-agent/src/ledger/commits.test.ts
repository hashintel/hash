import * as v from "valibot";
import { expect, test } from "vitest";

import { ledgerAppendSchema } from "./append";
import { foldCommits, prepareAppend } from "./commits";

test("a reflection recorded on a `subnet` is folded as one on a component, with the rest of its commit", () => {
  const { state, rejected } = foldCommits({
    messages: [
      {
        id: "user-1",
        role: "user",
        parts: [{ type: "text", text: "Every desk works the same way." }],
      },
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "ledger_commit",
            toolCallId: "ledger-1",
            state: "output-available",
            input: {
              entries: [
                [
                  "entity/create",
                  {
                    name: "Desk",
                    kind: "location",
                    origin: "stated",
                    status: "confirmed",
                  },
                ],
                [
                  "reflection/create",
                  {
                    text: "One net stands for every desk.",
                    netElements: [
                      { kind: "subnet", id: "desk" },
                      { kind: "place", id: "queue" },
                    ],
                    entities: ["$0"],
                  },
                ],
              ],
            },
            output: {
              status: "recorded",
              commitId: "ledger-1",
              revision: 1,
              ids: ["e1", "r1"],
            },
          },
        ],
      },
    ],
  });

  expect(rejected).toEqual([]);
  expect(state.entities.map(({ address }) => address)).toEqual(["e1"]);
  expect(state.reflections).toMatchObject([
    {
      address: "r1",
      netElements: [
        { kind: "component", id: "desk" },
        { kind: "place", id: "queue" },
      ],
    },
  ]);
});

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
  { name: "Queue", kind: "location", origin: "stated", status: "confirmed" },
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
                netElements: [{ kind: "place", id: "queue" }],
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
          netElements: [{ kind: "place", id: "queue" }],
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

test("a receipt has no field when its turn's changes are all named", () => {
  const entries = [
    [
      "reflection/create",
      {
        text: "One queue.",
        netElements: [{ kind: "place", id: "queue" }],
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
