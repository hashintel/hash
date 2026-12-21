import { expect, test } from "vitest";

import {
  foldCommits,
  generatedArcId,
  netElementLookupOf,
} from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import {
  sharedId,
  sharedIdNet,
  sharedIdPlace,
  sharedIdTransition,
} from "../../testing/shared-id-net";
import { reflectionsNotInNet } from "./brunch-ledger-open-net";
import {
  canvasSelectionBasis,
  netElementSelectionItems,
  reflectionSelection,
} from "./brunch-ledger-selection";

import type { RecordedNetChange } from "@hashintel/brunch-agent";
import type { SelectionItem } from "@hashintel/petrinaut-core";

const netElements = netElementLookupOf(sharedIdNet);

const asItem = ({ kind, id }: { kind: "place" | "transition"; id: string }) =>
  ({ type: kind, id }) as SelectionItem;

/** A Ledger with one reflection on the shared ID and one on the Serve transition. */
const ledger = foldCommits({
  messages: [
    {
      id: "assistant",
      role: "assistant",
      purpose: "assistant",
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
                  name: "The queue",
                  kind: "location",
                  origin: "stated",
                  status: "confirmed",
                },
              ],
              [
                "reflection/create",
                {
                  text: "Cases wait in the queue until they are admitted.",
                  netElements: [{ id: sharedId }],
                  entities: ["$0"],
                },
              ],
              [
                "reflection/create",
                {
                  text: "Serve takes cases from the queue.",
                  netElements: [{ id: "serve" }, { id: "elsewhere" }],
                  entities: ["$0"],
                },
              ],
            ],
          },
          output: {
            status: "recorded",
            commitId: "ledger-1",
            revision: 1,
            ids: ["e1", "r1", "r2"],
          },
        },
      ],
    },
  ],
}).state;

/** The Ledger behind a selection of the shared-ID net, with no recorded changes. */
const traceOf = (selection: SelectionItem[]) =>
  canvasSelectionBasis({
    ledger,
    selection,
    changes: [],
    turns: [],
    net: sharedIdNet,
  })?.trace;

const reflection = (address: string) => {
  const found = ledger.reflections.find(
    (candidate) => candidate.address === address,
  );
  if (!found) throw new Error(`Missing ${address}`);
  return found;
};

test("an address becomes the selection of every element the net holds under it, by written or stored ID", () => {
  for (const id of [sharedId, toPetrinautId(sharedId)]) {
    expect(netElementSelectionItems(netElements, { id }), id).toEqual([
      asItem(sharedIdPlace),
      asItem(sharedIdTransition),
    ]);
  }
});

test("a metric becomes a selection, as the editor can select one", () => {
  expect(netElementSelectionItems(netElements, { id: "wait" })).toEqual([
    { type: "metric", id: toPetrinautId("wait") },
  ]);
});

test("kinds the editor cannot select, and elements the net lacks, have no selection", () => {
  const withScenario = netElementLookupOf({
    ...sharedIdNet,
    scenarios: [
      {
        id: toPetrinautId("peak"),
        name: "Peak",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
  });
  expect(netElementSelectionItems(withScenario, { id: "peak" })).toEqual([]);
  expect(netElementSelectionItems(netElements, { id: "elsewhere" })).toEqual(
    [],
  );
});

test("clicking a reflection on a shared ID selects both elements holding it, each once", () => {
  expect(
    reflectionSelection(
      {
        ...reflection("r1"),
        netElements: [{ id: sharedId }, { id: toPetrinautId(sharedId) }],
      },
      netElements,
    ),
  ).toEqual([asItem(sharedIdPlace), asItem(sharedIdTransition)]);
  expect(reflectionSelection(reflection("r2"), netElements)).toEqual([
    { type: "transition", id: toPetrinautId("serve") },
  ]);
});

test("selecting either element holding a shared ID traces back to the reflection naming it", () => {
  for (const element of [sharedIdPlace, sharedIdTransition]) {
    const item = asItem(element);
    expect(
      traceOf([item])?.reflections.map(({ address }) => address),
      element.kind,
    ).toEqual(["r1"]);
  }
  expect(
    traceOf([
      { type: "transition", id: toPetrinautId("serve") },
    ])?.reflections.map(({ address }) => address),
  ).toEqual(["r2"]);
  expect(
    canvasSelectionBasis({
      ledger,
      selection: [],
      changes: [],
      turns: [],
      net: sharedIdNet,
    }),
  ).toBeUndefined();
});

test("a reflection is marked as not in the net when any element it names is missing", () => {
  expect([...reflectionsNotInNet(ledger, netElements)]).toEqual(["r2"]);
});

/** One turn: the user's words, then a commit recording one reflection naming `id`. */
const reflectedTurn = (
  turn: string,
  commitId: string,
  revision: number,
  address: string,
  id: string,
) => [
  {
    id: turn,
    role: "user" as const,
    purpose: "user" as const,
    parts: [{ type: "text", text: `Turn ${turn}.` }],
  },
  {
    id: `assistant-${turn}`,
    role: "assistant" as const,
    purpose: "assistant" as const,
    parts: [
      {
        type: "dynamic-tool",
        toolName: "ledger_commit",
        toolCallId: commitId,
        state: "output-available",
        input: {
          entries: [
            [
              "reflection/create",
              { text: `Reflection ${address}.`, netElements: [{ id }] },
            ],
          ],
        },
        output: { status: "recorded", commitId, revision, ids: [address] },
      },
    ],
  },
];

test("a selected arc a reflection names keeps a later reflection naming its transition, which explains its later change", () => {
  const arcId = generatedArcId({
    transitionId: toPetrinautId("serve"),
    arcDirection: "input",
    placeId: toPetrinautId(sharedId),
  });
  const turnLedger = foldCommits({
    messages: [
      ...reflectedTurn("user-1", "ledger-1", 1, "r1", arcId),
      ...reflectedTurn("user-2", "ledger-2", 2, "r2", "serve"),
    ],
  }).state;
  const reweighed: RecordedNetChange = {
    element: { kind: "arc", id: arcId },
    parent: { kind: "transition", id: toPetrinautId("serve"), name: "Serve" },
    change: "updated",
    toolCallId: "weigh",
    operation: "updateArcWeight",
    revision: "r3",
    turn: { id: "user-2", excerpt: "Turn user-2." },
  };
  const basis = canvasSelectionBasis({
    ledger: turnLedger,
    selection: [{ type: "arc", id: arcId }],
    changes: [reweighed],
    turns: ["user-1", "user-2"],
    net: sharedIdNet,
  });
  expect(basis?.trace?.reflections.map(({ address }) => address)).toEqual([
    "r1",
    "r2",
  ]);
  expect(basis?.namedThrough.get("r2")).toMatchObject({
    kind: "transition",
    id: toPetrinautId("serve"),
  });
  expect(basis?.changedIn).toEqual([]);
  expect(basis?.changedAgainIn).toEqual([]);
});

test("a selected arc a reflection names leaves out a reflection naming its transition from before the arc's changes", () => {
  const arcId = generatedArcId({
    transitionId: toPetrinautId("serve"),
    arcDirection: "input",
    placeId: toPetrinautId(sharedId),
  });
  const turnLedger = foldCommits({
    messages: [
      ...reflectedTurn("user-1", "ledger-1", 1, "r1", "serve"),
      ...reflectedTurn("user-2", "ledger-2", 2, "r2", arcId),
    ],
  }).state;
  const added: RecordedNetChange = {
    element: { kind: "arc", id: arcId },
    parent: { kind: "transition", id: toPetrinautId("serve"), name: "Serve" },
    change: "added",
    toolCallId: "add-arc",
    operation: "updateTransition",
    revision: "r3",
    turn: { id: "user-2", excerpt: "Turn user-2." },
  };
  const basis = canvasSelectionBasis({
    ledger: turnLedger,
    selection: [{ type: "arc", id: arcId }],
    changes: [added],
    turns: ["user-1", "user-2"],
    net: sharedIdNet,
  });
  expect(basis?.trace?.reflections.map(({ address }) => address)).toEqual([
    "r2",
  ]);
  expect(basis?.namedThrough.size).toBe(0);
  expect(basis?.changedIn).toEqual([]);
  expect(basis?.changedAgainIn).toEqual([]);
});

test("a selected arc in a component shows only the parent reflections that explain its changes, else the nearest named parent's", () => {
  const arcId = generatedArcId({
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  });
  const serve = {
    kind: "transition",
    id: "serve",
    name: "Serve",
    parent: { kind: "component", id: "intake", name: "Intake" },
  } as const;
  const added: RecordedNetChange = {
    element: { kind: "arc", id: arcId },
    parent: serve,
    change: "added",
    toolCallId: "add-arc",
    operation: "updateTransition",
    revision: "r3",
    turn: { id: "user-3", excerpt: "Turn user-3." },
  };
  const basisAfter = (messages: ReturnType<typeof reflectedTurn>) =>
    canvasSelectionBasis({
      ledger: foldCommits({ messages }).state,
      selection: [{ type: "arc", id: arcId }],
      changes: [added],
      turns: ["user-1", "user-3"],
    });

  const explained = basisAfter([
    ...reflectedTurn("user-1", "ledger-1", 1, "r1", "intake"),
    ...reflectedTurn("user-3", "ledger-3", 2, "r2", "serve"),
  ]);
  expect(explained?.trace?.reflections.map(({ address }) => address)).toEqual([
    "r2",
  ]);
  expect(explained?.trace?.turns.map(({ id }) => id)).not.toContain("user-1");
  expect([...(explained?.namedThrough ?? [])]).toEqual([["r2", serve]]);
  expect(explained?.changedAgainIn).toEqual([]);

  const unexplained = basisAfter(
    reflectedTurn("user-1", "ledger-1", 1, "r1", "intake"),
  );
  expect(unexplained?.trace?.reflections.map(({ address }) => address)).toEqual(
    ["r1"],
  );
  expect([...(unexplained?.namedThrough ?? [])]).toEqual([
    ["r1", serve.parent],
  ]);
  expect(unexplained?.changedIn).toEqual([]);
  expect(unexplained?.changedAgainIn).toEqual([
    { id: "user-3", excerpt: "Turn user-3." },
  ]);
});

test("the basis of a place and a type holding one ID is the reflection naming that ID, which explains the changes to both", () => {
  const storedId = toPetrinautId(sharedId);
  const turnLedger = foldCommits({
    messages: [
      {
        id: "user-1",
        role: "user",
        purpose: "user",
        parts: [{ type: "text", text: "Cases queue with an order." }],
      },
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "ledger_commit",
            toolCallId: "ledger-1",
            state: "output-available",
            input: {
              entries: [
                [
                  "reflection/create",
                  {
                    text: "The queue and its order share a name.",
                    netElements: [{ id: sharedId }],
                  },
                ],
              ],
            },
            output: {
              status: "recorded",
              commitId: "ledger-1",
              revision: 1,
              ids: ["r1"],
            },
          },
        ],
      },
    ],
  }).state;
  const turn = { id: "user-1", excerpt: "Cases queue with an order." };
  const added = (kind: "place" | "type"): RecordedNetChange => ({
    element: { kind, id: storedId },
    change: "added",
    toolCallId: `add-${kind}`,
    operation: kind === "place" ? "addPlace" : "addType",
    revision: "r2",
    turn,
  });
  const basis = canvasSelectionBasis({
    ledger: turnLedger,
    selection: [
      { type: "place", id: storedId },
      { type: "type", id: storedId },
    ],
    changes: [added("place"), added("type")],
    turns: ["user-1"],
  });
  expect(basis?.trace?.reflections.map(({ address }) => address)).toEqual([
    "r1",
  ]);
  expect(basis?.namedThrough.size).toBe(0);
  expect(basis?.changedIn).toEqual([]);
  expect(basis?.changedAgainIn).toEqual([]);
});
