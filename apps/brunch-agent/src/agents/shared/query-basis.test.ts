import { describe, expect, test } from "vitest";

import {
  basisDeclaredAlsoThroughParentReason,
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
  generatedArcId,
} from "@hashintel/brunch-agent";
import {
  sharedId,
  sharedIdNet,
} from "@hashintel/brunch-agent/testing/shared-id-net";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import { queryBasis } from "./query-basis.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const browser = {
  binding: {
    conversationId: "conversation",
    documentId: "document",
    incarnationId: "incarnation",
  },
};
const definition = {
  places: [
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
const emptyNet = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
/** A read of the net at a revision, as history records it. */
const readAt = (toolCallId: string, revision: string, net: object) => ({
  type: "dynamic-tool",
  toolName: "getLatestNetDefinition",
  toolCallId,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { title: "Queue", definition: net },
    metadata: { documentRevision: { before: revision } },
  },
});
const snapshot = {
  v: 1,
  conversationId: "conversation",
  offset: "1",
  settlements: [],
  messages: [
    {
      id: "user-1",
      role: "user",
      purpose: "user",
      display: "visible",
      parts: [{ type: "text", text: "Cases wait in a queue.", state: "done" }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      parts: [
        readAt("read-empty", "revision-1", emptyNet),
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
                  kind: "resource",
                  origin: "stated",
                  status: "confirmed",
                },
              ],
              [
                "claim/create",
                {
                  text: "Cases wait in a queue.",
                  entities: ["$0"],
                  origin: "stated",
                  status: "confirmed",
                },
              ],
            ],
          },
          output: {
            status: "recorded",
            commitId: "ledger-1",
            revision: 1,
            ids: ["e1", "c1"],
          },
        },
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "add-queue",
          state: "output-available",
          input: { id: "queue", name: "Queue" },
          output: {
            brunchBrowserResult: true,
            output: { title: "Added place Queue", applied: true },
            metadata: {
              documentRevision: { before: "revision-1", after: "revision-2" },
              readBack: definition,
            },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "getLatestNetDefinition",
          toolCallId: "read-queue",
          state: "output-available",
          input: {},
          output: {
            brunchBrowserResult: true,
            output: { title: "Queue", definition },
            metadata: { documentRevision: { before: "revision-2" } },
          },
        },
      ],
    },
  ],
} as FlueConversationSnapshot;

const [user, assistant] = snapshot.messages;
const [emptyRead, commit, add, read] = assistant?.parts ?? [];
const committed = (
  toolCallId: string,
  revision: number,
  entries: unknown[],
  ids: string[],
) => ({
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId,
  state: "output-available",
  input: { entries },
  output: { status: "recorded", commitId: toolCallId, revision, ids },
});
const queueReflection = committed(
  "ledger-2",
  2,
  [
    [
      "reflection/create",
      {
        text: "The Queue place holds waiting cases.",
        netElements: [{ id: "queue" }],
        claims: ["c1"],
      },
    ],
  ],
  ["r1"],
);

test("query_basis reports the recorded change and its turn for an element no reflection names", () => {
  expect(
    queryBasis({ snapshot, browser, query: { kind: "place", name: "Queue" } }),
  ).toMatchObject({
    disposition: "basis-recorded",
    target: { id: "queue" },
    basis: undefined,
    changes: [
      {
        toolCallId: "add-queue",
        operation: "addPlace",
        petrinautRevisionId: "revision-2",
        ledgerRevision: 1,
        change: "added",
        turn: { id: "user-1", excerpt: "Cases wait in a queue." },
      },
    ],
  });
});

test("query_basis returns the reflection naming an element, what it rests on, and its turns", () => {
  const laterTurn = committed(
    "ledger-3",
    3,
    [
      [
        "claim/create",
        {
          text: "The queue is first come, first served.",
          entities: ["e1"],
          origin: "stated",
          status: "confirmed",
        },
      ],
    ],
    ["c2"],
  );
  const history = {
    ...snapshot,
    messages: [
      user,
      { ...assistant, parts: [emptyRead, commit, add, queueReflection, read] },
      { ...user, id: "user-2" },
      { ...assistant, id: "assistant-2", parts: [laterTurn] },
    ],
  } as FlueConversationSnapshot;

  const result = queryBasis({
    snapshot: history,
    browser,
    query: { kind: "place", name: "Queue" },
  });
  expect(result).toMatchObject({
    disposition: "basis-declared",
    changes: [{ toolCallId: "add-queue", ledgerRevision: 1 }],
  });
  // A later claim about the same entity is not part of the basis.
  expect(result.basis).toEqual({
    reflections: [
      {
        id: "r1",
        text: "The Queue place holds waiting cases.",
        netElements: [{ id: "queue" }],
        claims: ["c1"],
        turn: "user-1",
      },
    ],
    obligations: [],
    claims: [
      {
        id: "c1",
        text: "Cases wait in a queue.",
        entities: ["e1"],
        origin: "stated",
        status: "confirmed",
        turn: "user-1",
      },
    ],
    entities: [
      {
        id: "e1",
        name: "The queue",
        kind: "resource",
        origin: "stated",
        status: "confirmed",
        turn: "user-1",
      },
    ],
    superseded: {},
    turns: [{ id: "user-1", excerpt: "Cases wait in a queue." }],
  });
});

test("query_basis marks a claim the basis rests on that a later claim replaced", () => {
  const correction = committed(
    "ledger-3",
    3,
    [
      [
        "claim/create",
        {
          text: "Cases wait in two queues.",
          entities: ["e1"],
          origin: "stated",
          status: "confirmed",
          supersedes: ["c1"],
        },
      ],
    ],
    ["c2"],
  );
  const history = {
    ...snapshot,
    messages: [
      user,
      { ...assistant, parts: [emptyRead, commit, add, queueReflection, read] },
      { ...user, id: "user-2" },
      { ...assistant, id: "assistant-2", parts: [correction] },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "place", name: "Queue" },
    }).basis?.superseded,
  ).toEqual({ c1: ["c2"] });
});

/** An applied change with its read-back, as history records it. */
const appliedChange = (
  toolCallId: string,
  toolName: string,
  revisions: { before: string; after: string },
  readBack: object,
) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { applied: true },
    metadata: { documentRevision: revisions, readBack },
  },
});
const turnOpening = (id: string, text: string) => ({
  ...user,
  id,
  parts: [{ type: "text", text, state: "done" }],
});
const [queuePlace] = definition.places;
const renamedQueue = {
  ...definition,
  places: [{ ...queuePlace, name: "Waiting cases" }],
};
/** Queue added and named in turn 1; a turn with no change; queue renamed in turn 3, with whatever turn 3 recorded. */
const queueChangedLater = (turnThree: unknown[]) =>
  ({
    ...snapshot,
    messages: [
      user,
      { ...assistant, parts: [emptyRead, commit, add, queueReflection, read] },
      turnOpening("user-2", "What happens next?"),
      { ...assistant, id: "assistant-2", parts: [] },
      turnOpening("user-3", "Call it waiting cases instead."),
      {
        ...assistant,
        id: "assistant-3",
        parts: [
          appliedChange(
            "rename-queue",
            "updatePlace",
            { before: "revision-2", after: "revision-3" },
            renamedQueue,
          ),
          ...turnThree,
        ],
      },
    ],
  }) as FlueConversationSnapshot;

test("query_basis reports an element's later changes that carry no recorded reasoning, with their turns", () => {
  expect(
    queryBasis({
      snapshot: queueChangedLater([]),
      browser,
      query: { kind: "place", id: "queue" },
    }),
  ).toMatchObject({
    disposition: "basis-declared",
    basis: { reflections: [{ id: "r1" }] },
    changesWithoutReasoning: [
      {
        toolCallId: "rename-queue",
        operation: "updatePlace",
        petrinautRevisionId: "revision-3",
        change: "updated",
        turn: { id: "user-3", excerpt: "Call it waiting cases instead." },
      },
    ],
  });
});

test("query_basis reports no change without reasoning when a reflection of the change's turn names the element", () => {
  const renamed = committed(
    "ledger-3",
    3,
    [
      [
        "reflection/create",
        {
          text: "The queue holds waiting cases, as the person calls them.",
          netElements: [{ id: "queue" }],
          claims: ["c1"],
        },
      ],
    ],
    ["r2"],
  );
  const result = queryBasis({
    snapshot: queueChangedLater([renamed]),
    browser,
    query: { kind: "place", id: "queue" },
  });
  expect(result.disposition).toBe("basis-declared");
  expect(result).not.toHaveProperty("changesWithoutReasoning");
});

test("query_basis reports no change without reasoning for an arc changed later whose transition a reflection of that turn names", () => {
  const withArc = (weight: number) => ({
    ...definition,
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs: [
          {
            endpoint: { kind: "place", placeId: "queue" },
            weight,
            type: "standard",
          },
        ],
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
      },
    ],
  });
  const namingServe = (toolCallId: string, revision: number) =>
    committed(
      toolCallId,
      revision,
      [
        [
          "reflection/create",
          {
            text: "Serving takes from the queue.",
            netElements: [{ id: "serve" }],
            claims: ["c1"],
          },
        ],
      ],
      [`r${revision - 1}`],
    );
  const history = (turnThree: unknown[]) =>
    ({
      ...snapshot,
      messages: [
        user,
        {
          ...assistant,
          parts: [
            emptyRead,
            commit,
            appliedChange(
              "add-serve",
              "addTransition",
              { before: "revision-1", after: "revision-2" },
              withArc(1),
            ),
            namingServe("ledger-2", 2),
          ],
        },
        turnOpening("user-3", "Serve two at a time."),
        {
          ...assistant,
          id: "assistant-3",
          parts: [
            appliedChange(
              "weigh-arc",
              "updateTransition",
              { before: "revision-2", after: "revision-3" },
              withArc(2),
            ),
            ...turnThree,
          ],
        },
      ],
    }) as FlueConversationSnapshot;
  const arc = {
    kind: "arc",
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  } as const;

  const named = queryBasis({
    snapshot: history([namingServe("ledger-3", 3)]),
    browser,
    query: arc,
  });
  expect(named).toMatchObject({
    disposition: "basis-declared",
    namedThrough: { kind: "transition", id: "serve" },
  });
  expect(named).not.toHaveProperty("changesWithoutReasoning");
  // Without the later reflection, the same change carries no reasoning.
  expect(
    queryBasis({ snapshot: history([]), browser, query: arc }),
  ).toMatchObject({
    changesWithoutReasoning: [
      { toolCallId: "weigh-arc", turn: { id: "user-3" } },
    ],
  });
});

test("query_basis shows a later reflection naming an arc's transition beside an earlier one naming the arc itself", () => {
  const withArc = (weight: number) => ({
    ...definition,
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs: [
          {
            endpoint: { kind: "place", placeId: "queue" },
            weight,
            type: "standard",
          },
        ],
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
      },
    ],
  });
  const arcId = generatedArcId({
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  });
  const naming = (
    toolCallId: string,
    revision: number,
    text: string,
    id: string,
  ) =>
    committed(
      toolCallId,
      revision,
      [["reflection/create", { text, netElements: [{ id }], claims: ["c1"] }]],
      [`r${revision - 1}`],
    );
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          emptyRead,
          commit,
          appliedChange(
            "add-serve",
            "addTransition",
            { before: "revision-1", after: "revision-2" },
            withArc(1),
          ),
          naming("ledger-2", 2, "Serving takes one waiting case.", arcId),
        ],
      },
      turnOpening("user-3", "Serve two at a time."),
      {
        ...assistant,
        id: "assistant-3",
        parts: [
          appliedChange(
            "weigh-arc",
            "updateTransition",
            { before: "revision-2", after: "revision-3" },
            withArc(2),
          ),
          naming("ledger-3", 3, "Serving now takes two at a time.", "serve"),
        ],
      },
    ],
  } as FlueConversationSnapshot;

  const result = queryBasis({
    snapshot: history,
    browser,
    query: {
      kind: "arc",
      transitionId: "serve",
      arcDirection: "input",
      placeId: "queue",
    },
  });
  expect(result).toMatchObject({
    disposition: "basis-declared",
    reason: basisDeclaredAlsoThroughParentReason,
    namedThrough: { kind: "transition", id: "serve", name: "Serve" },
  });
  expect(result.basis?.reflections.map(({ id }) => id)).toEqual(["r1", "r2"]);
  expect(result).not.toHaveProperty("changesWithoutReasoning");
});

test("query_basis leaves out a reflection naming an arc's transition from before the arc's changes when one names the arc itself", () => {
  const withServe = (inputArcs: unknown[]) => ({
    ...definition,
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs,
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
      },
    ],
  });
  const arcId = generatedArcId({
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  });
  const naming = (
    toolCallId: string,
    revision: number,
    text: string,
    id: string,
  ) =>
    committed(
      toolCallId,
      revision,
      [["reflection/create", { text, netElements: [{ id }], claims: ["c1"] }]],
      [`r${revision - 1}`],
    );
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          emptyRead,
          commit,
          appliedChange(
            "add-serve",
            "addTransition",
            { before: "revision-1", after: "revision-2" },
            withServe([]),
          ),
          naming("ledger-2", 2, "Serving moves cases on.", "serve"),
        ],
      },
      turnOpening("user-3", "Serving takes from the queue."),
      {
        ...assistant,
        id: "assistant-3",
        parts: [
          appliedChange(
            "add-arc",
            "updateTransition",
            { before: "revision-2", after: "revision-3" },
            withServe([
              {
                endpoint: { kind: "place", placeId: "queue" },
                weight: 1,
                type: "standard",
              },
            ]),
          ),
          naming("ledger-3", 3, "Serving takes one waiting case.", arcId),
        ],
      },
    ],
  } as FlueConversationSnapshot;

  const result = queryBasis({
    snapshot: history,
    browser,
    query: {
      kind: "arc",
      transitionId: "serve",
      arcDirection: "input",
      placeId: "queue",
    },
  });
  expect(result).toMatchObject({
    disposition: "basis-declared",
    reason: basisQueryReasons["basis-declared"],
  });
  expect(result.basis?.reflections.map(({ id }) => id)).toEqual(["r2"]);
  expect(result).not.toHaveProperty("namedThrough");
  expect(result).not.toHaveProperty("changesWithoutReasoning");
});

test("query_basis shows for an arc in a component only the parent reflections that explain its changes, falling back to the nearest named parent when none does", () => {
  const intake = (inputArcs: unknown[]) => ({
    ...emptyNet,
    components: [
      {
        id: "intake",
        name: "Intake",
        places: definition.places,
        transitions: [
          {
            id: "serve",
            name: "Serve",
            inputArcs,
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
          },
        ],
        types: [],
        parameters: [],
        differentialEquations: [],
      },
    ],
  });
  const naming = (
    toolCallId: string,
    revision: number,
    text: string,
    id: string,
  ) =>
    committed(
      toolCallId,
      revision,
      [["reflection/create", { text, netElements: [{ id }] }]],
      [`r${revision - 1}`],
    );
  const history = (turnThree: unknown[]) =>
    ({
      ...snapshot,
      messages: [
        user,
        {
          ...assistant,
          parts: [
            emptyRead,
            commit,
            appliedChange(
              "add-intake",
              "petrinaut_create_component",
              { before: "revision-1", after: "revision-2" },
              intake([]),
            ),
            naming("ledger-2", 2, "Intake takes cases in.", "intake"),
          ],
        },
        turnOpening("user-3", "Serving takes from the queue."),
        {
          ...assistant,
          id: "assistant-3",
          parts: [
            appliedChange(
              "add-arc",
              "updateTransition",
              { before: "revision-2", after: "revision-3" },
              intake([
                {
                  endpoint: { kind: "place", placeId: "queue" },
                  weight: 1,
                  type: "standard",
                },
              ]),
            ),
            ...turnThree,
          ],
        },
      ],
    }) as FlueConversationSnapshot;
  const arc = {
    kind: "arc",
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  } as const;

  const explained = queryBasis({
    snapshot: history([
      naming("ledger-3", 3, "Serving takes one waiting case.", "serve"),
    ]),
    browser,
    query: arc,
  });
  expect(explained).toMatchObject({
    disposition: "basis-declared",
    namedThrough: { kind: "transition", id: "serve", name: "Serve" },
  });
  expect(explained.basis?.reflections.map(({ id }) => id)).toEqual(["r2"]);
  expect(explained.basis?.turns.map(({ id }) => id)).not.toContain("user-1");
  expect(explained).not.toHaveProperty("changesWithoutReasoning");

  // With no reflection explaining the arc's change, the nearest named parent's
  // reflections answer, and the change is listed as carrying no reasoning.
  const unexplained = queryBasis({
    snapshot: history([]),
    browser,
    query: arc,
  });
  expect(unexplained).toMatchObject({
    disposition: "basis-declared",
    namedThrough: { kind: "component", id: "intake", name: "Intake" },
    changesWithoutReasoning: [
      { toolCallId: "add-arc", turn: { id: "user-3" } },
    ],
  });
  expect(unexplained.basis?.reflections.map(({ id }) => id)).toEqual(["r1"]);
});

test("query_basis reports no change without reasoning for an element never changed after its reflection", () => {
  const result = queryBasis({
    snapshot: {
      ...snapshot,
      messages: [
        user,
        {
          ...assistant,
          parts: [emptyRead, commit, add, queueReflection, read],
        },
      ],
    } as FlueConversationSnapshot,
    browser,
    query: { kind: "place", name: "Queue" },
  });
  expect(result.disposition).toBe("basis-declared");
  expect(result).not.toHaveProperty("changesWithoutReasoning");
});

test("query_basis matches a reflection that names an arc by Petrinaut's generated arc ID", () => {
  const [queue] = definition.places;
  const withArc = {
    ...definition,
    places: [queue, { ...queue, id: "served", name: "Served" }],
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "served", weight: 1 }],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
    ],
  };
  const readArc = {
    ...read,
    output: {
      brunchBrowserResult: true,
      output: { title: "Queue", definition: withArc },
      metadata: { documentRevision: { before: "revision-2" } },
    },
  };
  const arcReflection = committed(
    "ledger-2",
    2,
    [
      [
        "reflection/create",
        {
          text: "Serving takes the oldest waiting case.",
          netElements: [{ id: "$A_place:queue___serve" }],
          claims: ["c1"],
        },
      ],
    ],
    ["r1"],
  );
  const history = {
    ...snapshot,
    messages: [user, { ...assistant, parts: [commit, arcReflection, readArc] }],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: {
        kind: "arc",
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queue",
      },
    }),
  ).toMatchObject({
    disposition: "basis-declared",
    target: { id: "$A_place:queue___serve" },
    basis: { reflections: [{ id: "r1" }] },
  });
});

test("query_basis answers for an arc or a type element from a reflection that names only its parent, and says which element it names", () => {
  const [queue] = definition.places;
  const net = {
    ...definition,
    places: [queue],
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
    ],
    types: [
      {
        id: "order",
        name: "Order",
        iconSlug: "circle",
        displayColor: "#000",
        elements: [{ id: "size", name: "size", type: "real" }],
      },
    ],
  };
  const parentReflection = committed(
    "ledger-2",
    2,
    [
      [
        "reflection/create",
        {
          text: "Serving takes from the queue; orders carry a size.",
          netElements: [{ id: "serve" }, { id: "order" }],
          claims: ["c1"],
        },
      ],
    ],
    ["r1"],
  );
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          commit,
          parentReflection,
          readAt("read-net", "revision-2", net),
        ],
      },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: {
        kind: "arc",
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queue",
      },
    }),
  ).toMatchObject({
    disposition: "basis-declared",
    namedThrough: { kind: "transition", id: "serve", name: "Serve" },
    basis: { reflections: [{ id: "r1" }] },
  });
  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "typeElement", name: "size" },
    }),
  ).toMatchObject({
    disposition: "basis-declared",
    namedThrough: { kind: "type", id: "order", name: "Order" },
    basis: { reflections: [{ id: "r1" }] },
  });
  // A reflection naming the element itself is its own basis.
  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "transition", name: "Serve" },
    }),
  ).not.toHaveProperty("namedThrough");
});

test("query_basis finds an element inside a component and the call that added it there", () => {
  const [queue] = definition.places;
  const intake = (places: unknown[]) => ({
    id: "intake",
    name: "Intake",
    places,
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  });
  const intoComponent = {
    ...add,
    toolCallId: "add-triage",
    input: { id: "triage", name: "Triage", targetComponentId: "intake" },
    output: {
      brunchBrowserResult: true,
      output: { title: "Added place Triage", applied: true },
      metadata: {
        documentRevision: { before: "revision-1", after: "revision-2" },
        readBack: {
          ...definition,
          components: [intake([{ ...queue, id: "triage", name: "Triage" }])],
        },
      },
    },
  };
  const beforeTriage = readAt("read-intake", "revision-1", {
    ...definition,
    components: [intake([])],
  });
  const readWithComponent = {
    ...read,
    output: {
      brunchBrowserResult: true,
      output: {
        title: "Queue",
        definition: {
          ...definition,
          components: [
            {
              id: "intake",
              name: "Intake",
              places: [{ ...queue, id: "triage", name: "Triage" }],
              transitions: [],
              types: [],
              parameters: [],
              differentialEquations: [],
            },
          ],
        },
      },
      metadata: { documentRevision: { before: "revision-2" } },
    },
  };
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [beforeTriage, commit, intoComponent, readWithComponent],
      },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "place", name: "Triage" },
    }),
  ).toMatchObject({
    disposition: "basis-recorded",
    target: { id: "triage" },
    changes: [
      {
        toolCallId: "add-triage",
        petrinautRevisionId: "revision-2",
        change: "added",
      },
    ],
  });
});

test("query_basis finds a visualizer of the root net or of a component, and the call that added it", () => {
  const code = "return <Visualizer.Svg />;";
  const withDesk = {
    ...definition,
    components: [
      {
        id: "intake",
        name: "Intake",
        places: [],
        transitions: [],
        types: [],
        parameters: [],
        differentialEquations: [],
        visualizers: [{ id: "desk", name: "Desk", code }],
      },
    ],
  };
  const withLanes = {
    ...withDesk,
    visualizers: [{ id: "lanes", name: "Lanes", code }],
  };
  const addedVisualizer = {
    ...add,
    toolName: "addNetVisualizer",
    toolCallId: "add-lanes",
    input: { id: "lanes", name: "Lanes", code },
    output: {
      brunchBrowserResult: true,
      output: { title: "Added visualizer Lanes", applied: true },
      metadata: {
        documentRevision: { before: "revision-1", after: "revision-2" },
        readBack: withLanes,
      },
    },
  };
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          readAt("read-desk", "revision-1", withDesk),
          commit,
          addedVisualizer,
          readAt("read-lanes", "revision-2", withLanes),
        ],
      },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "visualizer", name: "Lanes" },
    }),
  ).toMatchObject({
    disposition: "basis-recorded",
    target: { id: "lanes" },
    changes: [
      {
        toolCallId: "add-lanes",
        petrinautRevisionId: "revision-2",
        change: "added",
      },
    ],
  });
  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "visualizer", name: "Desk" },
    }),
  ).toMatchObject({ disposition: "basis-absent", target: { id: "desk" } });
});

test("query_basis finds a component and what is inside it in a view recorded with `subnets` and `subnetId`", () => {
  const [queue] = definition.places;
  const instanceOf = (id: string, name: string, componentId: string) => ({
    id,
    name,
    subnetId: componentId,
    parameterValues: {},
    x: 0,
    y: 0,
  });
  const readWithOldKeys = {
    ...read,
    output: {
      brunchBrowserResult: true,
      output: {
        title: "Queue",
        definition: {
          ...definition,
          componentInstances: [instanceOf("intake-1", "Intake1", "intake")],
          subnets: [
            {
              id: "intake",
              name: "Intake",
              places: [{ ...queue, id: "triage", name: "Triage" }],
              transitions: [],
              types: [],
              parameters: [],
              differentialEquations: [],
              componentInstances: [instanceOf("desk-1", "Desk1", "desk")],
            },
          ],
        },
      },
      metadata: { documentRevision: { before: "revision-2" } },
    },
  };
  const history = {
    ...snapshot,
    messages: [
      user,
      { ...assistant, parts: [emptyRead, commit, add, readWithOldKeys] },
    ],
  } as FlueConversationSnapshot;
  const find = (query: Parameters<typeof queryBasis>[0]["query"]) =>
    queryBasis({ snapshot: history, browser, query });

  expect(find({ kind: "component", name: "Intake" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "intake" },
  });
  expect(find({ kind: "place", name: "Triage" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "triage" },
  });
  expect(find({ kind: "componentInstance", name: "Desk1" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "desk-1" },
  });
});

test("query_basis reads the calls and reflections recorded before a component was called a component", () => {
  const editor = { editor_id: "process-editor" };
  const deskId = toPetrinautId("desk");
  const net = {
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  };
  /** The net each call leaves, as its read-back records it. */
  const netAfter = (componentName: string, instanceName?: string) => ({
    ...definition,
    ...(instanceName === undefined
      ? {}
      : {
          componentInstances: [
            {
              id: toPetrinautId("desk-1"),
              name: instanceName,
              component: { id: deskId },
              parameterValues: {},
            },
          ],
        }),
    components: [{ id: deskId, name: componentName, ...net }],
  });
  const applied = (
    toolCallId: string,
    toolName: string,
    input: Record<string, unknown>,
    revision: number,
    readBack: object,
  ) => ({
    type: "dynamic-tool",
    toolName,
    toolCallId,
    state: "output-available",
    input: { ...editor, ...input },
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: {
        documentRevision: {
          before: `revision-${revision - 1}`,
          after: `revision-${revision}`,
        },
        readBack,
      },
    },
  });
  const recorded = [
    // The tools that define a component, named after the subnet.
    applied(
      "define-desk",
      "petrinaut_create_subnet",
      { id: "desk", name: "Desk draft", ...net },
      3,
      netAfter("Desk draft"),
    ),
    applied(
      "rename-desk",
      "petrinaut_update_subnet",
      { subnetId: "desk", update: { name: "Counter" } },
      4,
      netAfter("Counter"),
    ),
    // The tools for an instance, under the names the component tools have today.
    applied(
      "place-desk",
      "petrinaut_create_component",
      {
        id: "desk-1",
        name: "DraftDesk1",
        subnetId: "desk",
        parameterValues: {},
        x: 0,
        y: 0,
      },
      5,
      netAfter("Counter", "DraftDesk1"),
    ),
    applied(
      "move-desk",
      "petrinaut_update_component",
      { instanceId: "desk-1", update: { name: "Desk1" }, targetSubnetId: null },
      6,
      netAfter("Counter", "Desk1"),
    ),
    // An input neither tool takes.
    applied(
      "unreadable",
      "petrinaut_update_component",
      { instanceId: "desk-1", moved: true },
      7,
      netAfter("Counter", "Desk1"),
    ),
    // Today's tool for a component, under its own name.
    applied(
      "describe-desk",
      "petrinaut_update_component",
      { componentId: "desk", update: { name: "Desk" } },
      8,
      netAfter("Desk", "Desk1"),
    ),
  ];
  const deskReflection = committed(
    "ledger-2",
    2,
    [
      [
        "reflection/create",
        {
          text: "One net stands for every desk.",
          // Recorded while an address also carried the element's kind.
          netElements: [{ kind: "subnet", id: "desk" }],
          claims: ["c1"],
        },
      ],
    ],
    ["r1"],
  );
  const readWithDesk = {
    ...read,
    output: {
      brunchBrowserResult: true,
      output: {
        title: "Queue",
        definition: {
          ...definition,
          componentInstances: [
            {
              id: toPetrinautId("desk-1"),
              name: "Desk1",
              component: { id: deskId },
              parameterValues: {},
              x: 0,
              y: 0,
            },
          ],
          components: [{ id: deskId, name: "Desk", ...net }],
        },
      },
      metadata: { documentRevision: { before: "revision-8" } },
    },
  };
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          emptyRead,
          commit,
          add,
          deskReflection,
          ...recorded,
          readWithDesk,
        ],
      },
    ],
  } as FlueConversationSnapshot;
  const find = (query: Parameters<typeof queryBasis>[0]["query"]) =>
    queryBasis({ snapshot: history, browser, query });

  expect(find({ kind: "component", name: "Desk" })).toMatchObject({
    disposition: "basis-declared",
    target: { id: deskId },
    basis: { reflections: [{ id: "r1" }] },
    changes: [
      { toolCallId: "define-desk", operation: "petrinaut_create_component" },
      { toolCallId: "rename-desk", operation: "petrinaut_update_component" },
      { toolCallId: "describe-desk", operation: "petrinaut_update_component" },
    ],
  });
  expect(find({ kind: "componentInstance", name: "Desk1" })).toMatchObject({
    disposition: "basis-recorded",
    changes: [
      {
        toolCallId: "place-desk",
        operation: "petrinaut_create_component_instance",
      },
      {
        toolCallId: "move-desk",
        operation: "petrinaut_update_component_instance",
      },
    ],
  });
});

test("query_basis finds a fusion by the place that leads it or by its ID, and never mistakes it for an arc", () => {
  const readWithFusions = {
    ...read,
    output: {
      brunchBrowserResult: true,
      output: {
        title: "Queue",
        definition: {
          ...definition,
          fusions: [
            { id: "belt", members: [{ kind: "place", placeId: "queue" }] },
            { id: "spare", members: [] },
          ],
        },
      },
      metadata: { documentRevision: { before: "revision-2" } },
    },
  };
  const history = {
    ...snapshot,
    messages: [
      user,
      { ...assistant, parts: [emptyRead, commit, add, readWithFusions] },
    ],
  } as FlueConversationSnapshot;
  const find = (query: { kind: "fusion"; name?: string; id?: string }) =>
    queryBasis({ snapshot: history, browser, query });

  expect(find({ kind: "fusion", name: "Queue" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "belt" },
  });
  expect(find({ kind: "fusion", id: "spare" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "spare" },
  });
});

test("query_basis answers from the read-back of a change made after the latest read", () => {
  const [queue] = definition.places;
  const dryer = { ...queue, id: "dryer", name: "Dryer" };
  const build = {
    id: "assistant-build",
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "addPlace",
        toolCallId: "add-dryer",
        state: "output-available",
        input: { id: "dryer", name: "Dryer" },
        output: {
          brunchBrowserResult: true,
          output: { title: "Added place Dryer", applied: true },
          metadata: {
            documentRevision: { before: "revision-2", after: "revision-3" },
            readBack: { ...definition, places: [queue, dryer] },
          },
        },
      },
    ],
  };
  const history = {
    ...snapshot,
    messages: [...snapshot.messages, build],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "place", name: "Dryer" },
    }),
  ).toMatchObject({
    disposition: "basis-recorded",
    target: { id: "dryer" },
    readToolCallId: "add-dryer",
    changes: [
      {
        toolCallId: "add-dryer",
        petrinautRevisionId: "revision-3",
        change: "added",
      },
    ],
  });
});

test("query_basis finds an arc's removal by its place's removal among the arc's recorded changes", () => {
  const [queue] = definition.places;
  const withServe = (places: unknown[], arcFrom: string[]) => ({
    ...definition,
    places,
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs: arcFrom.map((placeId) => ({
          endpoint: { kind: "place", placeId },
          weight: 1,
          type: "standard",
        })),
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
      },
    ],
  });
  const applied = (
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
      output: { applied: true },
      metadata: { documentRevision: { before, after }, readBack },
    },
  });
  const rebuilt = withServe([queue], ["queue"]);
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          readAt("read-served", "revision-1", rebuilt),
          applied("drop-queue", "removePlace", "revision-1", "revision-2", {
            ...withServe([], []),
          }),
          applied("re-add-queue", "addPlace", "revision-2", "revision-3", {
            ...withServe([queue], []),
          }),
          applied("re-add-arc", "addArc", "revision-3", "revision-4", rebuilt),
          readAt("read-rebuilt", "revision-4", rebuilt),
        ],
      },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: {
        kind: "arc",
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queue",
      },
    }),
  ).toMatchObject({
    disposition: "basis-recorded",
    changes: [
      { toolCallId: "drop-queue", operation: "removePlace", change: "removed" },
      { toolCallId: "re-add-arc", operation: "addArc", change: "added" },
    ],
  });
});

test.each([
  { recorded: "by ID alone", address: { id: sharedId } },
  // Recorded before addresses lost their kind: the fold drops the kind.
  { recorded: "with a kind", address: { kind: "place", id: sharedId } },
])(
  "query_basis returns a reflection on an ID a place and a transition share for either, recorded $recorded",
  ({ address }) => {
    const readShared = {
      ...read,
      output: {
        brunchBrowserResult: true,
        output: { title: "Queue", definition: sharedIdNet },
        metadata: { documentRevision: { before: "revision-2" } },
      },
    };
    const sharedReflection = committed(
      "ledger-2",
      2,
      [
        [
          "reflection/create",
          {
            text: "Cases wait in the queue until they are admitted.",
            netElements: [address],
            claims: ["c1"],
          },
        ],
      ],
      ["r1"],
    );
    const history = {
      ...snapshot,
      messages: [
        user,
        { ...assistant, parts: [commit, sharedReflection, readShared] },
      ],
    } as FlueConversationSnapshot;

    for (const kind of ["place", "transition"] as const) {
      expect(
        queryBasis({
          snapshot: history,
          browser,
          query: { kind, id: sharedId },
        }),
        kind,
      ).toMatchObject({
        disposition: "basis-declared",
        target: { id: toPetrinautId(sharedId) },
        basis: { reflections: [{ id: "r1", netElements: [{ id: sharedId }] }] },
      });
    }
    expect(
      queryBasis({
        snapshot: history,
        browser,
        query: { kind: "transition", name: "Serve" },
      }),
    ).toMatchObject({ disposition: "basis-absent" });
  },
);

test("query_basis explains both changes when a reflection names an ID a place and a type share", () => {
  const orderType = {
    id: "queue",
    name: "Order",
    iconSlug: "circle",
    displayColor: "#000",
    elements: [],
  };
  const withType = { ...definition, types: [orderType] };
  const addType = {
    type: "dynamic-tool",
    toolName: "addType",
    toolCallId: "add-type",
    state: "output-available",
    input: {},
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: {
        documentRevision: { before: "revision-2", after: "revision-3" },
        readBack: withType,
      },
    },
  };
  const history = {
    ...snapshot,
    messages: [
      user,
      {
        ...assistant,
        parts: [
          emptyRead,
          commit,
          add,
          read,
          addType,
          queueReflection,
          readAt("read-shared", "revision-3", withType),
        ],
      },
    ],
  } as FlueConversationSnapshot;

  for (const kind of ["place", "type"] as const) {
    const answer = queryBasis({
      snapshot: history,
      browser,
      query: { kind, id: "queue" },
    });
    expect(answer, kind).toMatchObject({
      disposition: "basis-declared",
      basis: { reflections: [{ id: "r1" }] },
      changes: [{ change: "added" }],
    });
    expect(answer, kind).not.toHaveProperty("changesWithoutReasoning");
    // A typeId scopes only a type element: on any other kind it changes nothing.
    expect(
      queryBasis({
        snapshot: history,
        browser,
        query: { kind, id: "queue", typeId: "invoice" },
      }),
      kind,
    ).toEqual(answer);
  }
});

test("query_basis finds a type element by its type where another type holds the same ID or name", () => {
  const color = (id: string, name: string) => ({
    id,
    name,
    iconSlug: "circle",
    displayColor: "#000",
    elements: [{ id: "size", name: "size", type: "real" }],
  });
  const readOf = (types: unknown[]) =>
    ({
      ...snapshot,
      messages: [
        user,
        {
          ...assistant,
          parts: [readAt("read-types", "revision-1", { ...emptyNet, types })],
        },
      ],
    }) as FlueConversationSnapshot;
  const oneType = readOf([color("order", "Order")]);
  const twoTypes = readOf([
    color("order", "Order"),
    color("package", "Package"),
  ]);

  expect(
    queryBasis({
      snapshot: oneType,
      browser,
      query: { kind: "typeElement", id: "size" },
    }),
  ).toMatchObject({
    disposition: "basis-absent",
    target: { id: "size", typeId: "order" },
  });
  for (const query of [
    { kind: "typeElement", id: "size" },
    { kind: "typeElement", name: "size" },
  ] as const) {
    expect(
      queryBasis({ snapshot: twoTypes, browser, query }),
      query.name,
    ).toMatchObject({
      disposition: "not-found",
      reason: basisQueryAmbiguousTypeElementReason,
      target: undefined,
    });
    expect(
      queryBasis({
        snapshot: twoTypes,
        browser,
        query: { ...query, typeId: "package" },
      }),
      query.name,
    ).toMatchObject({
      disposition: "basis-absent",
      target: { id: "size", typeId: "package" },
    });
  }
  // A typeId naming no type holding the element finds nothing.
  expect(
    queryBasis({
      snapshot: twoTypes,
      browser,
      query: { kind: "typeElement", id: "size", typeId: "invoice" },
    }),
  ).toMatchObject({
    disposition: "not-found",
    reason: basisQueryReasons["not-found"],
  });
  // Two elements of the one named type match: naming the type would not help.
  const orderWithPriority = readOf([
    {
      ...color("order", "Order"),
      elements: [
        { id: "size", name: "size", type: "real" },
        { id: "priority", name: "priority", type: "real" },
      ],
    },
  ]);
  expect(
    queryBasis({
      snapshot: orderWithPriority,
      browser,
      query: {
        kind: "typeElement",
        id: "priority",
        name: "size",
        typeId: "order",
      },
    }),
  ).toMatchObject({
    disposition: "not-found",
    reason: basisQueryReasons["not-found"],
    target: undefined,
  });
  // The same holds where the query names no type: both matches are in one.
  expect(
    queryBasis({
      snapshot: orderWithPriority,
      browser,
      query: { kind: "typeElement", id: "priority", name: "size" },
    }),
  ).toMatchObject({
    disposition: "not-found",
    reason: basisQueryReasons["not-found"],
    target: undefined,
  });
});

describe("a reflection on the size of Order, where Package has a size too", () => {
  const sized = (id: string, held: boolean) => ({
    id,
    name: id,
    iconSlug: "circle",
    displayColor: "#000",
    elements: held
      ? [{ id: toPetrinautId("size"), name: "size", type: "real" }]
      : [],
  });
  const [order, pack] = [toPetrinautId("order"), toPetrinautId("package")];
  const netOf = (orderSized: boolean, packageSized: boolean) => ({
    ...emptyNet,
    parameters: [
      {
        id: toPetrinautId("size"),
        name: "size",
        title: "Size",
        type: "real",
        defaultValue: "1",
      },
    ],
    types: [sized(order, orderSized), sized(pack, packageSized)],
  });
  const applied = (
    toolCallId: string,
    before: string,
    after: string,
    readBack: object,
  ) => ({
    type: "dynamic-tool",
    toolName: "addTypeElement",
    toolCallId,
    state: "output-available",
    input: {},
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: { documentRevision: { before, after }, readBack },
    },
  });
  const reflectionOn = (address: object) =>
    committed(
      "ledger-size",
      1,
      [["reflection/create", { text: "Why sized.", netElements: [address] }]],
      ["r1"],
    );
  /** The reflections `query_basis` gives for the size of each type and for the parameter, with each disposition. */
  const answers = (parts: unknown[]) => {
    const history = {
      ...snapshot,
      messages: [user, { ...assistant, parts }],
    } as FlueConversationSnapshot;
    const answer = (query: Parameters<typeof queryBasis>[0]["query"]) => {
      const { disposition, basis } = queryBasis({
        snapshot: history,
        browser,
        query,
      });
      return [disposition, basis?.reflections.length ?? 0];
    };
    return {
      order: answer({ kind: "typeElement", id: "size", typeId: "order" }),
      package: answer({ kind: "typeElement", id: "size", typeId: "package" }),
      parameter: answer({ kind: "parameter", id: "size" }),
    };
  };
  const existing = readAt("read-sizes", "revision-1", netOf(true, true));
  const changedOnes = [
    readAt("read-bare", "revision-1", netOf(false, false)),
    applied("size-order", "revision-1", "revision-2", netOf(true, false)),
    applied("size-package", "revision-2", "revision-3", netOf(true, true)),
  ];

  test("is the basis of Order's only, whether or not a change to it was recorded", () => {
    for (const typeId of ["order", order]) {
      const named = reflectionOn({ id: "size", typeId });
      expect(answers([existing, named])).toEqual({
        order: ["basis-declared", 1],
        package: ["basis-absent", 0],
        parameter: ["basis-absent", 0],
      });
      expect(answers([...changedOnes, named])).toEqual({
        order: ["basis-declared", 1],
        package: ["basis-recorded", 0],
        parameter: ["basis-absent", 0],
      });
    }
  });

  test("is the basis of every element of that ID when its address has no type", () => {
    const declared = ["basis-declared", 1];
    const all = { order: declared, package: declared, parameter: declared };
    const named = reflectionOn({ id: "size" });
    expect(answers([existing, named])).toEqual(all);
    expect(answers([...changedOnes, named])).toEqual(all);
  });
});

test.each([
  { recorded: false, disposition: "basis-absent" },
  { recorded: true, disposition: "basis-recorded" },
])(
  "query_basis does not answer for a type's element from a reflection on another type's, where two type IDs are forms of one (change recorded: $recorded)",
  ({ recorded, disposition }) => {
    const sized = (id: string, elementName?: string) => ({
      id,
      name: id,
      iconSlug: "circle",
      displayColor: "#000",
      elements:
        elementName === undefined
          ? []
          : [{ id: "size", name: elementName, type: "real" }],
    });
    const netOf = (orderElement?: string) => ({
      ...emptyNet,
      types: [
        sized("order", orderElement),
        sized(toPetrinautId("order"), "height"),
        sized("package", "length"),
      ],
    });
    const parts = [
      ...(recorded
        ? [
            readAt("read-bare", "revision-1", netOf()),
            appliedChange(
              "size-order",
              "addTypeElement",
              { before: "revision-1", after: "revision-2" },
              netOf("width"),
            ),
          ]
        : [readAt("read-sizes", "revision-1", netOf("width"))]),
      committed(
        "ledger-size",
        1,
        [
          [
            "reflection/create",
            {
              text: "Why sized.",
              netElements: [{ id: "size", typeId: "package" }],
            },
          ],
        ],
        ["r1"],
      ),
    ];

    const answer = queryBasis({
      snapshot: {
        ...snapshot,
        messages: [user, { ...assistant, parts }],
      } as FlueConversationSnapshot,
      browser,
      query: { kind: "typeElement", typeId: "order", name: "width" },
    });

    expect(answer).toMatchObject({
      disposition,
      target: { id: "size", typeId: "order" },
      changes: recorded ? [{ toolCallId: "size-order" }] : [],
    });
    expect(answer.basis).toBeUndefined();
  },
);
