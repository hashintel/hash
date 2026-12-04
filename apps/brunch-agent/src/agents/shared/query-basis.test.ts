import { expect, test } from "vitest";

import { fusionKey } from "@hashintel/petrinaut-core";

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
      id: "Queue",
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
          input: { id: "Queue" },
          output: {
            brunchBrowserResult: true,
            output: { title: "Added place Queue", applied: true },
            metadata: {
              documentRevision: { before: "revision-1", after: "revision-2" },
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
const [commit, add, read] = assistant?.parts ?? [];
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
        netElements: [{ kind: "place", id: "Queue" }],
        claims: ["c1"],
      },
    ],
  ],
  ["r1"],
);

test("query_basis reports no recorded basis for an element no reflection names", () => {
  expect(
    queryBasis({ snapshot, browser, query: { kind: "place", id: "Queue" } }),
  ).toMatchObject({
    disposition: "basis-absent",
    target: { id: "Queue" },
    basis: undefined,
    changes: [
      {
        toolCallId: "add-queue",
        petrinautRevisionId: "revision-2",
        ledgerRevision: 1,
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
      { ...assistant, parts: [commit, add, queueReflection, read] },
      { ...user, id: "user-2" },
      { ...assistant, id: "assistant-2", parts: [laterTurn] },
    ],
  } as FlueConversationSnapshot;

  const result = queryBasis({
    snapshot: history,
    browser,
    query: { kind: "place", id: "Queue" },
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
        netElements: [{ kind: "place", id: "Queue" }],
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
        kind: "location",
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
      { ...assistant, parts: [commit, add, queueReflection, read] },
      { ...user, id: "user-2" },
      { ...assistant, id: "assistant-2", parts: [correction] },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "place", id: "Queue" },
    }).basis?.superseded,
  ).toEqual({ c1: "c2" });
});

test("query_basis matches a reflection that names an arc by Petrinaut's generated arc ID", () => {
  const [queue] = definition.places;
  const withArc = {
    ...definition,
    places: [queue, { ...queue, id: "Served" }],
    transitions: [
      {
        id: "Serve",
        inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Served", weight: 1 }],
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
          netElements: [{ kind: "arc", id: "$A_place:Queue___Serve" }],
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
        transitionId: "Serve",
        arcDirection: "input",
        placeId: "Queue",
      },
    }),
  ).toMatchObject({
    disposition: "basis-declared",
    target: { id: "$A_place:Queue___Serve" },
    basis: { reflections: [{ id: "r1" }] },
  });
});

test("query_basis finds an element inside a component and the call that added it there", () => {
  const [queue] = definition.places;
  const intoComponent = {
    ...add,
    toolCallId: "add-triage",
    input: { id: "Triage", targetComponentId: "Intake" },
  };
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
              id: "Intake",
              places: [{ ...queue, id: "Triage" }],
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
      { ...assistant, parts: [commit, intoComponent, readWithComponent] },
    ],
  } as FlueConversationSnapshot;

  expect(
    queryBasis({
      snapshot: history,
      browser,
      query: { kind: "place", id: "Triage" },
    }),
  ).toMatchObject({
    disposition: "basis-absent",
    target: { id: "Triage" },
    changes: [{ toolCallId: "add-triage", petrinautRevisionId: "revision-2" }],
  });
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
    messages: [user, { ...assistant, parts: [commit, add, readWithOldKeys] }],
  } as FlueConversationSnapshot;
  const find = (query: Parameters<typeof queryBasis>[0]["query"]) =>
    queryBasis({ snapshot: history, browser, query });

  expect(find({ kind: "component", id: "intake" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "intake" },
  });
  expect(find({ kind: "place", id: "triage" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "triage" },
  });
  expect(find({ kind: "componentInstance", id: "desk-1" })).toMatchObject({
    disposition: "basis-absent",
    target: { id: "desk-1" },
  });
});

test("query_basis reads the calls and reflections recorded before a component was called a component", () => {
  const editor = { editor_id: "process-editor" };
  const applied = (
    toolCallId: string,
    toolName: string,
    input: Record<string, unknown>,
    revision: number,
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
      },
    },
  });
  const net = {
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  };
  const recorded = [
    // The tools that define a component, named after the subnet.
    applied(
      "define-desk",
      "petrinaut_create_subnet",
      { id: "Desk", ...net },
      3,
    ),
    applied(
      "annotate-desk",
      "petrinaut_update_subnet",
      { subnetId: "Desk", update: { description: "One desk." } },
      4,
    ),
    // The tools for an instance, under the names the component tools have today.
    applied(
      "place-desk",
      "petrinaut_create_component",
      {
        id: "Desk1",
        subnetId: "Desk",
        parameterValues: {},
        x: 0,
        y: 0,
      },
      5,
    ),
    applied(
      "describe-instance",
      "petrinaut_update_component",
      {
        instanceId: "Desk1",
        update: { description: "The first desk." },
        targetSubnetId: null,
      },
      6,
    ),
    // An input neither tool takes.
    applied(
      "unreadable",
      "petrinaut_update_component",
      { instanceId: "Desk1", moved: true },
      7,
    ),
    // Today's tool for a component, under its own name.
    applied(
      "describe-desk",
      "petrinaut_update_component",
      { componentId: "Desk", update: { description: "The front desk." } },
      8,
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
          netElements: [{ kind: "subnet", id: "Desk" }],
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
              id: "Desk1",
              component: { id: "Desk" },
              parameterValues: {},
              x: 0,
              y: 0,
            },
          ],
          components: [{ id: "Desk", ...net }],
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
        parts: [commit, add, deskReflection, ...recorded, readWithDesk],
      },
    ],
  } as FlueConversationSnapshot;
  const find = (query: Parameters<typeof queryBasis>[0]["query"]) =>
    queryBasis({ snapshot: history, browser, query });

  expect(find({ kind: "component", id: "Desk" })).toMatchObject({
    disposition: "basis-declared",
    target: { id: "Desk" },
    basis: { reflections: [{ id: "r1" }] },
    changes: [
      { toolCallId: "define-desk", operation: "petrinaut_create_component" },
      { toolCallId: "annotate-desk", operation: "petrinaut_update_component" },
      { toolCallId: "describe-desk", operation: "petrinaut_update_component" },
    ],
  });
  expect(find({ kind: "componentInstance", id: "Desk1" })).toMatchObject({
    disposition: "basis-absent",
    changes: [
      {
        toolCallId: "place-desk",
        operation: "petrinaut_create_component_instance",
      },
      {
        toolCallId: "describe-instance",
        operation: "petrinaut_update_component_instance",
      },
    ],
  });
});

test("query_basis finds a fusion by its generated key, and never mistakes it for an arc", () => {
  const port = (componentInstanceId: string) => ({
    kind: "componentPort" as const,
    componentInstanceId,
    portPlaceId: "In",
  });
  const belt = {
    members: [{ kind: "place" as const, placeId: "Queue" }, port("M1")],
  };
  const spare = { members: [port("M2"), port("M3")] };
  const readWithFusions = {
    ...read,
    output: {
      brunchBrowserResult: true,
      output: {
        title: "Queue",
        definition: {
          ...definition,
          fusions: [belt, spare],
        },
      },
      metadata: { documentRevision: { before: "revision-2" } },
    },
  };
  const history = {
    ...snapshot,
    messages: [user, { ...assistant, parts: [commit, add, readWithFusions] }],
  } as FlueConversationSnapshot;
  const find = (query: { kind: "fusion" | "arc"; id: string }) =>
    queryBasis({ snapshot: history, browser, query });

  for (const fusion of [belt, spare]) {
    const id = fusionKey(fusion);
    expect(find({ kind: "fusion", id })).toMatchObject({
      disposition: "basis-absent",
      target: { id },
    });
    expect(find({ kind: "arc", id })).toMatchObject({
      disposition: "not-found",
    });
  }
  // A member's ID is not the fusion's.
  expect(find({ kind: "fusion", id: "Queue" })).toMatchObject({
    disposition: "not-found",
  });
});

test("query_basis answers from the read-back of a change made after the latest read", () => {
  const [queue] = definition.places;
  const dryer = { ...queue, id: "Dryer" };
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
        input: { id: "Dryer" },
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
      query: { kind: "place", id: "Dryer" },
    }),
  ).toMatchObject({
    disposition: "basis-absent",
    target: { id: "Dryer" },
    readToolCallId: "add-dryer",
    changes: [{ toolCallId: "add-dryer", petrinautRevisionId: "revision-3" }],
  });
});
