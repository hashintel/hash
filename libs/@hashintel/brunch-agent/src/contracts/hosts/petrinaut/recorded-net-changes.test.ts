import { expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { netChangeCoverage } from "../../conversation/ledger/net-change-coverage";
import { generatedArcId } from "./net-element-ids";
import { projectNetDefinition } from "./net-readers";
import {
  netElementParentIn,
  recordedNetChanges,
  recordedNetChangesInputKey,
} from "./recorded-net-changes";

import type { LedgerHistoryMessage } from "../../conversation/ledger/commits";
import type { ReflectionRecord } from "../../conversation/ledger/projection/records";

const place = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  ...extra,
});
const transition = (
  id: string,
  name: string,
  arcs: { inputs?: string[]; outputs?: string[] } = {},
  extra: object = {},
) => ({
  id,
  name,
  inputArcs: (arcs.inputs ?? []).map((placeId) => ({
    endpoint: { kind: "place", placeId },
    weight: 1,
    type: "standard",
  })),
  outputArcs: (arcs.outputs ?? []).map((placeId) => ({
    endpoint: { kind: "place", placeId },
    weight: 1,
  })),
  lambdaType: "predicate",
  lambdaCode: "return true;",
  transitionKernelCode: "",
  ...extra,
});
const net = (items: object = {}) => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  ...items,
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
const read = (
  toolCallId: string,
  revision: string,
  definition: object,
  toolName = "getLatestNetDefinition",
  input: object = {},
) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input,
  output: {
    brunchBrowserResult: true,
    output: { title: "Net", definition },
    metadata: { documentRevision: { before: revision } },
  },
});
const change = (
  toolCallId: string,
  toolName: string,
  input: object,
  revisions: { before: string; after: string },
  readBack: object,
  target?: object,
) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input,
  output: {
    brunchBrowserResult: true,
    output: {
      applied: true,
      title: toolName,
      ...(target === undefined ? {} : { target }),
    },
    metadata: { documentRevision: revisions, readBack },
  },
});

/** An applied change that moved no revision: the result carries its target, if any, and no read-back. */
const unmoved = (
  toolCallId: string,
  toolName: string,
  input: object,
  before: string,
  target?: object,
) => ({
  type: "dynamic-tool",
  toolName,
  toolCallId,
  state: "output-available",
  input,
  output: {
    brunchBrowserResult: true,
    output: {
      title: toolName,
      ...(target === undefined ? {} : { target }),
      applied: true,
    },
    metadata: { documentRevision: { before } },
  },
});

const arcId = (
  transitionId: string,
  arcDirection: "input" | "output",
  placeId: string,
) => generatedArcId({ transitionId, arcDirection, placeId });

test("adds, updates and removes of a place and a transition each give their element", () => {
  const steps = [
    net({ places: [place("queue", "Queue")] }),
    net({ places: [place("queue", "Waiting queue")] }),
    net({
      places: [place("queue", "Waiting queue")],
      transitions: [transition("serve", "Serve")],
    }),
    net({
      places: [place("queue", "Waiting queue")],
      transitions: [transition("serve", "Serve customer")],
    }),
    net({ places: [place("queue", "Waiting queue")] }),
    net(),
  ];
  const tools = [
    "addPlace",
    "updatePlace",
    "addTransition",
    "updateTransition",
    "removeTransition",
    "removePlace",
  ];
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Model the queue."),
      assistant("assistant-1", [
        read("read", "r0", net()),
        ...steps.map((readBack, index) =>
          change(
            `call-${index}`,
            tools[index] ?? "",
            {},
            { before: `r${index}`, after: `r${index + 1}` },
            readBack,
          ),
        ),
      ]),
    ],
  });
  expect(
    changes.map(({ element, change: kind, name, toolCallId, operation }) => [
      toolCallId,
      operation,
      element?.kind,
      element?.id,
      kind,
      name,
    ]),
  ).toEqual([
    ["call-0", "addPlace", "place", "queue", "added", "Queue"],
    ["call-1", "updatePlace", "place", "queue", "updated", "Waiting queue"],
    ["call-2", "addTransition", "transition", "serve", "added", "Serve"],
    [
      "call-3",
      "updateTransition",
      "transition",
      "serve",
      "updated",
      "Serve customer",
    ],
    [
      "call-4",
      "removeTransition",
      "transition",
      "serve",
      "removed",
      "Serve customer",
    ],
    ["call-5", "removePlace", "place", "queue", "removed", "Waiting queue"],
  ]);
  expect(changes.map(({ revision }) => revision)).toEqual([
    "r1",
    "r2",
    "r3",
    "r4",
    "r5",
    "r6",
  ]);
});

test("a transition added with arcs gives the transition and each arc, the arcs under it", () => {
  const before = net({
    places: [place("queue", "Queue"), place("done", "Done")],
  });
  const after = net({
    places: [place("queue", "Queue"), place("done", "Done")],
    transitions: [
      transition("serve", "Serve", { inputs: ["queue"], outputs: ["done"] }),
    ],
  });
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Serve the queue."),
      assistant("assistant-1", [
        read("read", "r1", before),
        change(
          "add",
          "addTransition",
          {},
          { before: "r1", after: "r2" },
          after,
        ),
      ]),
    ],
  });
  expect(changes).toMatchObject([
    { element: { kind: "transition", id: "serve" }, change: "added" },
    {
      element: { kind: "arc", id: arcId("serve", "input", "queue") },
      parent: { kind: "transition", id: "serve", name: "Serve" },
      change: "added",
    },
    {
      element: { kind: "arc", id: arcId("serve", "output", "done") },
      parent: { kind: "transition", id: "serve" },
      change: "added",
    },
  ]);
  expect(changes).toHaveLength(3);
});

test("an arc added to an existing transition gives the arc alone, with its transition as parent", () => {
  const places = [place("queue", "Queue")];
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Connect the queue."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({ places, transitions: [transition("serve", "Serve")] }),
        ),
        change(
          "arc",
          "addArc",
          {},
          { before: "r1", after: "r2" },
          net({
            places,
            transitions: [transition("serve", "Serve", { inputs: ["queue"] })],
          }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    expect.objectContaining({
      element: { kind: "arc", id: arcId("serve", "input", "queue") },
      parent: { kind: "transition", id: "serve", name: "Serve" },
      change: "added",
      operation: "addArc",
    }),
  ]);
});

test("removing a place gives the place and each arc the removal took with it", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Drop the queue."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({
            places: [place("queue", "Queue"), place("done", "Done")],
            transitions: [
              transition("serve", "Serve", {
                inputs: ["queue"],
                outputs: ["done"],
              }),
              transition("leave", "Leave", { inputs: ["queue"] }),
            ],
          }),
        ),
        change(
          "remove",
          "removePlace",
          { placeId: "queue" },
          { before: "r1", after: "r2" },
          net({
            places: [place("done", "Done")],
            transitions: [
              transition("serve", "Serve", { outputs: ["done"] }),
              transition("leave", "Leave"),
            ],
          }),
        ),
      ]),
    ],
  });
  expect(
    changes.map(({ element, change: kind }) => [
      element?.kind,
      element?.id,
      kind,
    ]),
  ).toEqual([
    ["place", "queue", "removed"],
    ["arc", arcId("serve", "input", "queue"), "removed"],
    ["arc", arcId("leave", "input", "queue"), "removed"],
  ]);
});

const component = (places: object[], transitions: object[] = []) => ({
  id: "desk",
  name: "Desk",
  places,
  transitions,
  types: [],
  parameters: [],
  differentialEquations: [],
});

test("a change inside a component gives the component's element, not the component, with the component as its parent", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Every desk has a tray."),
      assistant("assistant-1", [
        read("read", "r1", net({ components: [component([])] })),
        change(
          "tray",
          "addPlace",
          { targetComponentId: "desk" },
          { before: "r1", after: "r2" },
          net({ components: [component([place("tray", "Tray")])] }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    expect.objectContaining({
      element: { kind: "place", id: "tray" },
      parent: { kind: "component", id: "desk", name: "Desk" },
      change: "added",
    }),
  ]);
});

test("an arc inside a component has its transition as parent, and the component as the transition's", () => {
  const places = [place("tray", "Tray")];
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "The desk files from its tray."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({
            components: [component(places, [transition("file", "File")])],
          }),
        ),
        change(
          "arc",
          "addArc",
          { targetComponentId: "desk" },
          { before: "r1", after: "r2" },
          net({
            components: [
              component(places, [
                transition("file", "File", { inputs: ["tray"] }),
              ]),
            ],
          }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    expect.objectContaining({
      element: { kind: "arc", id: arcId("file", "input", "tray") },
      parent: {
        kind: "transition",
        id: "file",
        name: "File",
        parent: { kind: "component", id: "desk", name: "Desk" },
      },
      change: "added",
    }),
  ]);
});

test("a type element gives the type element with its type as parent, not the type", () => {
  const type = (elements: object[]) => ({
    id: "order",
    name: "Order",
    iconSlug: "circle",
    displayColor: "#000",
    elements,
  });
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Orders carry a size."),
      assistant("assistant-1", [
        read("read", "r1", net({ types: [type([])] })),
        change(
          "size",
          "addTypeElement",
          {},
          { before: "r1", after: "r2" },
          net({
            types: [type([{ id: "size", name: "size", type: "real" }])],
          }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    expect.objectContaining({
      element: { kind: "typeElement", id: "size" },
      parent: { kind: "type", id: "order", name: "Order" },
      change: "added",
    }),
  ]);
});

/**
 * One change from `before` to `after`, its result showing `target`, each as
 * kind, ID, parent ID and kind of change.
 */
const single = (
  toolName: string,
  input: object,
  nets: { before: object; after: object },
  target?: object,
) =>
  recordedNetChanges({
    messages: [
      user("user-1", "Change the net."),
      assistant("assistant-1", [
        read("read", "r1", nets.before),
        change(
          "change",
          toolName,
          input,
          { before: "r1", after: "r2" },
          nets.after,
          target,
        ),
      ]),
    ],
  }).map(({ element, parent, change: kind }) => [
    element?.kind,
    element?.id,
    parent?.id,
    kind,
  ]);

/** The IDs the document stores for those the calls below write. */
const stored = {
  order: toPetrinautId("order"),
  size: toPetrinautId("size"),
  weight: toPetrinautId("weight"),
  queue: toPetrinautId("queue"),
  serve: toPetrinautId("serve"),
  rush: toPetrinautId("rush"),
};
const storedOrder = (
  elements: readonly string[],
  elementType: string = "real",
) => ({
  id: stored.order,
  name: "Order",
  iconSlug: "circle",
  displayColor: "#000",
  elements: elements.map((name) => ({
    id: toPetrinautId(name),
    name,
    type: elementType,
  })),
});
const orderSelected = {
  kind: "selection",
  item: { type: "type", id: "order" },
};
const coloredQueue = place(stored.queue, "Queue", { colorId: stored.order });
const rushScenario = (rows: readonly (readonly number[])[]) => ({
  id: stored.rush,
  name: "Rush",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: { type: "per_place", content: { [stored.queue]: rows } },
});

/** Each move call, canonical and HASH's, moving `size` behind `weight`. */
const moveCalls = [
  ["moveTypeElement", { typeId: "order", elementId: "size", toIndex: 1 }],
  [
    "petrinaut_update_type_element",
    {
      editor_id: "process-editor",
      typeId: "order",
      elementId: "size",
      toIndex: 1,
    },
  ],
] as const;

const moved = (
  toolName: string,
  input: object,
  scenarios: { before: object[]; after: object[] },
) =>
  single(
    toolName,
    input,
    {
      before: net({
        places: [coloredQueue],
        types: [storedOrder(["size", "weight"])],
        scenarios: scenarios.before,
      }),
      after: net({
        places: [coloredQueue],
        types: [storedOrder(["weight", "size"])],
        scenarios: scenarios.after,
      }),
    },
    orderSelected,
  );

test.for(moveCalls)(
  "moving a type element with no scenario rows to move with it is an update of the moved element, under its type (%s)",
  ([toolName, input]) => {
    expect(moved(toolName, input, { before: [], after: [] })).toEqual([
      ["typeElement", stored.size, stored.order, "updated"],
    ]);
  },
);

test.for(moveCalls)(
  "moving a type element whose scenario rows move with it is an update of the moved element and of the scenario (%s)",
  ([toolName, input]) => {
    expect(
      moved(toolName, input, {
        before: [rushScenario([[1, 2]])],
        after: [rushScenario([[2, 1]])],
      }),
    ).toEqual([
      ["typeElement", stored.size, stored.order, "updated"],
      ["scenario", stored.rush, undefined, "updated"],
    ]);
  },
);

test.for([
  [
    "addTypeElement",
    {
      typeId: "order",
      element: { id: "weight", name: "weight", type: "real" },
    },
    { before: storedOrder(["size"]), after: storedOrder(["size", "weight"]) },
    [["typeElement", stored.weight, stored.order, "added"]],
  ],
  [
    "updateTypeElement",
    { typeId: "order", elementId: "size", update: { type: "integer" } },
    { before: storedOrder(["size"]), after: storedOrder(["size"], "integer") },
    [["typeElement", stored.size, stored.order, "updated"]],
  ],
  [
    "removeTypeElement",
    { typeId: "order", elementId: "size" },
    { before: storedOrder(["size", "weight"]), after: storedOrder(["weight"]) },
    [["typeElement", stored.size, stored.order, "removed"]],
  ],
] as const)(
  "a %s the comparison shows is recorded once, with nothing for its type",
  ([toolName, input, types, expected]) => {
    expect(
      single(
        toolName,
        input,
        {
          before: net({ types: [types.before] }),
          after: net({ types: [types.after] }),
        },
        orderSelected,
      ),
    ).toEqual(expected);
  },
);

/** Package, a second type whose elements may share IDs with Order's. */
const storedPackage = (
  elements: readonly string[],
  elementType: string = "real",
) => ({
  ...storedOrder(elements, elementType),
  id: toPetrinautId("package"),
  name: "Package",
});

test.for([
  [
    "updateTypeElement",
    { typeId: "order", elementId: "size", update: { type: "integer" } },
    {
      before: [storedOrder(["size"]), storedPackage(["size"])],
      after: [storedOrder(["size"], "integer"), storedPackage(["size"])],
    },
    [["typeElement", stored.size, stored.order, "updated"]],
  ],
  [
    "addTypeElement",
    {
      typeId: "package",
      element: { id: "size", name: "size", type: "real" },
    },
    {
      before: [storedOrder(["size"]), storedPackage([])],
      after: [storedOrder(["size"]), storedPackage(["size"])],
    },
    [["typeElement", stored.size, toPetrinautId("package"), "added"]],
  ],
] as const)(
  "a %s to one of two types holding an element ID is recorded under the type it changed",
  ([toolName, input, types, expected]) => {
    expect(
      single(toolName, input, {
        before: net({ types: types.before }),
        after: net({ types: types.after }),
      }),
    ).toEqual(expected);
  },
);

test("an edit the comparison can't show to the second of two types holding an element ID is recorded under the type its call names", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Describe the package size."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({ types: [storedOrder(["size"]), storedPackage(["size"])] }),
        ),
        unmoved(
          "describe",
          "updateTypeElement",
          {
            typeId: "package",
            elementId: "size",
            update: { description: "How big the package is." },
          },
          "r1",
        ),
      ]),
    ],
  });
  expect(changes).toMatchObject([
    {
      toolCallId: "describe",
      element: { kind: "typeElement", id: stored.size },
      parent: { kind: "type", id: toPetrinautId("package"), name: "Package" },
      change: "updated",
    },
  ]);
});

test("a type element is stored on its own type when another type holds its ID, and a reflection naming the other type does not explain its change", () => {
  const before = net({
    types: [storedOrder(["size"]), storedPackage(["size"])],
  });
  const after = net({
    types: [storedOrder(["size"], "integer"), storedPackage(["size"])],
  });
  expect(
    netElementParentIn(after, {
      kind: "typeElement",
      id: stored.size,
      typeId: stored.order,
    }),
  ).toMatchObject({ kind: "type", id: stored.order });
  expect(
    netElementParentIn(after, {
      kind: "typeElement",
      id: stored.size,
      typeId: toPetrinautId("package"),
    }),
  ).toMatchObject({ kind: "type", id: toPetrinautId("package") });
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Count sizes."),
      assistant("assistant-1", [
        read("read", "r1", before),
        change(
          "change",
          "updateTypeElement",
          { typeId: "order", elementId: "size", update: { type: "integer" } },
          { before: "r1", after: "r2" },
          after,
        ),
      ]),
    ],
  });
  const reflection = (id: string): ReflectionRecord => ({
    address: `reflection-${id}`,
    text: `About ${id}.`,
    netElements: [{ id }],
    turn: "user-1",
  });
  expect(
    netChangeCoverage({
      changes,
      reflections: [reflection("package")],
      turns: ["user-1"],
    }).named,
  ).toEqual([]);
  expect(
    netChangeCoverage({
      changes,
      reflections: [reflection("order")],
      turns: ["user-1"],
    }).named,
  ).toEqual(changes);
});

test("the parents of a net's elements are indexed once per definition object", () => {
  let reads = 0;
  const counted = new Proxy(
    net({
      places: [place(stored.queue, "Queue")],
      transitions: [
        transition(stored.serve, "Serve", { inputs: [stored.queue] }),
      ],
    }),
    {
      get: (target, key, receiver) => {
        reads += 1;
        return Reflect.get(target, key, receiver) as unknown;
      },
    },
  );
  const arc = {
    kind: "arc",
    id: arcId(stored.serve, "input", stored.queue),
  } as const;
  expect(netElementParentIn(counted, arc)).toMatchObject({ id: stored.serve });
  const afterFirst = reads;
  expect(afterFirst).toBeGreaterThan(0);
  expect(netElementParentIn(counted, arc)).toMatchObject({ id: stored.serve });
  expect(netElementParentIn(counted, { kind: "place", id: stored.queue })).toBe(
    undefined,
  );
  expect(reads).toBe(afterFirst);
});

test.for([
  ["structure", "outline"],
  ["outline", "structure"],
] as const)(
  "reads of one revision in %s then %s keep the structure as the net before, so the scenario rows a removal migrates are recorded",
  (levels) => {
    const before = net({
      places: [coloredQueue],
      types: [storedOrder(["size", "weight"])],
      scenarios: [rushScenario([[1, 2]])],
    });
    const readAt = (level: "structure" | "outline") =>
      level === "structure"
        ? read(level, "r1", before, "readNetStructure")
        : read(
            level,
            "r1",
            projectNetDefinition(before, "outline") as object,
            "readNetOutline",
          );
    const changes = recordedNetChanges({
      messages: [
        user("user-1", "Drop the size."),
        assistant("assistant-1", [
          ...levels.map(readAt),
          change(
            "remove",
            "removeTypeElement",
            { typeId: "order", elementId: "size" },
            { before: "r1", after: "r2" },
            net({
              places: [coloredQueue],
              types: [storedOrder(["weight"])],
              scenarios: [rushScenario([[2]])],
            }),
            orderSelected,
          ),
        ]),
      ],
    });
    expect(
      changes.map(({ element, parent, change: kind }) => [
        element?.kind,
        element?.id,
        parent?.id,
        kind,
      ]),
    ).toEqual([
      ["scenario", stored.rush, undefined, "updated"],
      ["typeElement", stored.size, stored.order, "removed"],
    ]);
  },
);

test("a change the comparison shows, made by a call or result naming its element by another ID form, is recorded once", () => {
  const queue = place(stored.queue, "Queue");
  const serve = (name: string, extra: object = {}) =>
    transition(stored.serve, name, { inputs: [stored.queue] }, extra);
  const queueSelected = {
    kind: "selection",
    item: { type: "place", id: "queue" },
  };
  expect(
    single(
      "addPlace",
      {},
      { before: net(), after: net({ places: [queue] }) },
      queueSelected,
    ),
  ).toEqual([["place", stored.queue, undefined, "added"]]);
  expect(
    single(
      "updateTransition",
      { transitionId: "serve", update: { name: "Serve now" } },
      {
        before: net({ places: [queue], transitions: [serve("Serve")] }),
        after: net({ places: [queue], transitions: [serve("Serve now")] }),
      },
      { kind: "selection", item: { type: "transition", id: "serve" } },
    ),
  ).toEqual([["transition", stored.serve, undefined, "updated"]]);
  expect(
    single(
      "removePlace",
      { placeId: "queue" },
      {
        before: net({ places: [queue], transitions: [serve("Serve")] }),
        after: net({
          transitions: [transition(stored.serve, "Serve")],
        }),
      },
    ),
  ).toEqual([
    ["place", stored.queue, undefined, "removed"],
    [
      "arc",
      arcId(stored.serve, "input", stored.queue),
      stored.serve,
      "removed",
    ],
  ]);
  // A rename that rewrites the code that reads the place by name.
  expect(
    single(
      "updatePlace",
      { placeId: "queue", update: { name: "Line" } },
      {
        before: net({
          places: [queue],
          transitions: [serve("Serve", { lambdaCode: "return Queue;" })],
        }),
        after: net({
          places: [place(stored.queue, "Line")],
          transitions: [serve("Serve", { lambdaCode: "return Line;" })],
        }),
      },
      queueSelected,
    ),
  ).toEqual([
    ["place", stored.queue, undefined, "updated"],
    ["transition", stored.serve, undefined, "updated"],
  ]);
});

test("an added fusion is recorded under the name of the place it joins", () => {
  const queue = place("queue", "Queue");
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "The queue is shared."),
      assistant("assistant-1", [
        read("read", "r1", net({ places: [queue] })),
        change(
          "belt",
          "addFusion",
          {},
          { before: "r1", after: "r2" },
          net({
            places: [queue],
            fusions: [
              { id: "belt", members: [{ kind: "place", placeId: "queue" }] },
            ],
          }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    expect.objectContaining({
      element: { kind: "fusion", id: "belt" },
      name: "Queue",
      change: "added",
    }),
  ]);
});

test("a position-only change gives nothing, and a full definition read is compared without its positions", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Tidy the layout."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({ places: [place("queue", "Queue", { x: 0, y: 0 })] }),
        ),
        change(
          "move",
          "updatePlacePosition",
          { placeId: "queue", x: 10, y: 10 },
          { before: "r1", after: "r2" },
          net({ places: [place("queue", "Queue")] }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([]);
});

test("blocked, unchanged and failed calls give nothing", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Add a queue."),
      assistant("assistant-1", [
        read("read", "r1", net()),
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "blocked",
          state: "output-available",
          input: {},
          output: {
            brunchBrowserResult: true,
            output: { applied: false, blocked: "approval", reason: "Declined" },
            metadata: { documentRevision: { before: "r1" } },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "unchanged",
          state: "output-available",
          input: {},
          output: {
            brunchBrowserResult: true,
            output: { applied: false, reason: "Unchanged" },
            metadata: { documentRevision: { before: "r1" } },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "failed",
          state: "output-error",
          input: {},
          errorText: "The browser result failed.",
        },
      ]),
    ],
  });
  expect(changes).toEqual([]);
});

test("a change whose starting net no earlier result carries is one entry with no element", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Add a queue."),
      assistant("assistant-1", [
        change(
          "add",
          "addPlace",
          { id: "queue", name: "Queue" },
          { before: "r1", after: "r2" },
          net({ places: [place("queue", "Queue")] }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    {
      toolCallId: "add",
      operation: "addPlace",
      revision: "r2",
      turn: { id: "user-1", excerpt: "Add a queue." },
    },
  ]);
});

test("each change carries the turn its user message opened", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Add a queue."),
      assistant("assistant-1", [
        read("read", "r1", net()),
        change(
          "add",
          "addPlace",
          {},
          { before: "r1", after: "r2" },
          net({ places: [place("queue", "Queue")] }),
        ),
      ]),
      user("user-2", "And a desk."),
      assistant("assistant-2", [
        change(
          "desk",
          "addPlace",
          {},
          { before: "r2", after: "r3" },
          net({ places: [place("queue", "Queue"), place("desk", "Desk")] }),
        ),
      ]),
    ],
  });
  expect(changes.map(({ toolCallId, turn }) => [toolCallId, turn])).toEqual([
    ["add", { id: "user-1", excerpt: "Add a queue." }],
    ["desk", { id: "user-2", excerpt: "And a desk." }],
  ]);
});

const serveOutline = net({
  transitions: [
    {
      id: "serve",
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
    },
  ],
});

test("an outline read as the net before is compared at the outline's level", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Serve faster."),
      assistant("assistant-1", [
        read("read", "r1", serveOutline, "readNetOutline"),
        change(
          "code",
          "updateTransition",
          { transitionId: "serve", update: { lambdaCode: "return 2;" } },
          { before: "r1", after: "r2" },
          net({
            transitions: [
              transition("serve", "Serve", {}, { lambdaCode: "return 2;" }),
            ],
          }),
        ),
        change(
          "rename",
          "updateTransition",
          {},
          { before: "r2", after: "r3" },
          net({
            transitions: [
              transition("serve", "Serve now", {}, { lambdaCode: "return 2;" }),
            ],
          }),
        ),
      ]),
    ],
  });
  // The outline shows nothing of the code change, so it is an update of the
  // transition its call names; the rename after it is compared in full.
  expect(
    changes.map(({ toolCallId, element, change: kind, revision }) => [
      toolCallId,
      element?.id,
      kind,
      revision,
    ]),
  ).toEqual([
    ["code", "serve", "updated", "r2"],
    ["rename", "serve", "updated", "r3"],
  ]);
});

test("a change the outline can't show, whose result and call name no element, is one entry with no element", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Serve faster."),
      assistant("assistant-1", [
        read("read", "r1", serveOutline, "readNetOutline"),
        change(
          "code",
          "updateTransition",
          {},
          { before: "r1", after: "r2" },
          net({
            transitions: [
              transition("serve", "Serve", {}, { lambdaCode: "return 2;" }),
            ],
          }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    {
      toolCallId: "code",
      operation: "updateTransition",
      revision: "r2",
      turn: { id: "user-1", excerpt: "Serve faster." },
    },
  ]);
});

test("an applied change recorded with no document revision is an update of the element its call names, or one entry with no element", () => {
  const withoutRevision = (toolCallId: string, input: object) => ({
    type: "dynamic-tool",
    toolName: "updatePlace",
    toolCallId,
    state: "output-available",
    input,
    output: {
      brunchBrowserResult: true,
      output: { applied: true, title: "updatePlace" },
      metadata: {},
    },
  });
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Rename the queue."),
      assistant("assistant-1", [
        withoutRevision("named", {
          placeId: "queue",
          update: { name: "Line" },
        }),
        withoutRevision("unnamed", {}),
      ]),
    ],
  });
  expect(changes).toEqual([
    {
      toolCallId: "named",
      operation: "updatePlace",
      turn: { id: "user-1", excerpt: "Rename the queue." },
      element: { kind: "place", id: toPetrinautId("queue") },
      change: "updated",
    },
    {
      toolCallId: "unnamed",
      operation: "updatePlace",
      turn: { id: "user-1", excerpt: "Rename the queue." },
    },
  ]);
});

test("an edit to a description, which moves no revision, is not credited to the next change", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Describe the queue, then add a desk."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({ places: [place("queue", "Queue", { description: "Old" })] }),
        ),
        change(
          "desk",
          "addPlace",
          {},
          { before: "r1", after: "r2" },
          net({
            places: [
              place("queue", "Queue", { description: "New" }),
              place("desk", "Desk"),
            ],
          }),
        ),
      ]),
    ],
  });
  expect(
    changes.map(({ element, change: kind }) => [element?.id, kind]),
  ).toEqual([["desk", "added"]]);
});

test("an applied edit that moves no revision is one update of the element its result names, with no revision, and is not credited again to the next change", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Describe the queue, then add a desk."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({ places: [place("queue", "Queue", { description: "Old" })] }),
        ),
        unmoved(
          "describe",
          "updatePlace",
          { placeId: "queue", update: { description: "New" } },
          "r1",
          { kind: "selection", item: { type: "place", id: "queue" } },
        ),
        change(
          "desk",
          "addPlace",
          {},
          { before: "r1", after: "r2" },
          net({
            places: [
              place("queue", "Queue", { description: "New" }),
              place("desk", "Desk"),
            ],
          }),
        ),
      ]),
    ],
  });
  expect(changes).toEqual([
    {
      toolCallId: "describe",
      operation: "updatePlace",
      turn: { id: "user-1", excerpt: "Describe the queue, then add a desk." },
      element: { kind: "place", id: "queue" },
      name: "Queue",
      change: "updated",
    },
    expect.objectContaining({
      toolCallId: "desk",
      element: { kind: "place", id: "desk" },
      change: "added",
      revision: "r2",
    }),
  ]);
});

test("a scenario or metric that moved no revision is the one its result shows in the simulate view", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Describe the rush."),
      assistant("assistant-1", [
        unmoved(
          "describe",
          "updateScenario",
          { scenarioId: "rush", update: { description: "Lunch" } },
          "r1",
          { kind: "simulateView", mode: "scenarios", itemId: "rush" },
        ),
      ]),
    ],
  });
  expect(changes).toMatchObject([
    // With no net to look it up in, the ID is the one the document stores.
    {
      element: { kind: "scenario", id: toPetrinautId("rush") },
      change: "updated",
    },
  ]);
});

test("a component edit that moved no revision, whose result names no target, is the component its call names", () => {
  const desk = toPetrinautId("desk");
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Describe the desk."),
      assistant("assistant-1", [
        unmoved(
          "describe",
          "updateComponent",
          { componentId: "desk", update: { description: "A desk" } },
          "r1",
        ),
        // Recorded when a component was a subnet, under the names of then.
        unmoved(
          "describe-legacy",
          "updateSubnet",
          { subnetId: desk, update: { description: "A desk" } },
          "r1",
        ),
      ]),
    ],
  });
  expect(changes).toMatchObject([
    {
      toolCallId: "describe",
      element: { kind: "component", id: desk },
      change: "updated",
    },
    {
      toolCallId: "describe-legacy",
      operation: "updateComponent",
      element: { kind: "component", id: desk },
      change: "updated",
    },
  ]);
});

test("a HASH update that only moves a node, which moves no revision, gives nothing", () => {
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Move the queue."),
      assistant("assistant-1", [
        unmoved(
          "move",
          "petrinaut_update_place",
          {
            editor_id: "process-editor",
            placeId: "queue",
            position: { x: 10, y: 10 },
          },
          "r1",
          { kind: "selection", item: { type: "place", id: "queue" } },
        ),
      ]),
    ],
  });
  expect(changes).toEqual([]);
});

test("a HASH Petrinaut tool's change gives its elements like a canonical one, a moved arc as a removal and an addition", () => {
  const places = [place("queue", "Queue"), place("buffer", "Buffer")];
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Customers go to the buffer instead."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          net({
            places,
            transitions: [transition("serve", "Serve", { inputs: ["queue"] })],
          }),
          "petrinaut_get_net",
        ),
        change(
          "arc-moved",
          "petrinaut_update_arc",
          {
            editor_id: "process-editor",
            transitionId: "serve",
            arcDirection: "input",
            placeId: "queue",
            newPlaceId: "buffer",
            weight: 2,
          },
          { before: "r1", after: "r2" },
          net({
            places,
            transitions: [transition("serve", "Serve", { inputs: ["buffer"] })],
          }),
        ),
      ]),
    ],
  });
  expect(
    changes.map(({ operation, element, change: kind }) => [
      operation,
      element?.id,
      kind,
    ]),
  ).toEqual([
    ["petrinaut_update_arc", arcId("serve", "input", "buffer"), "added"],
    ["petrinaut_update_arc", arcId("serve", "input", "queue"), "removed"],
  ]);
});

const codedServe = net({
  places: [place("queue", "Queue")],
  transitions: [
    transition(
      "serve",
      "Serve",
      { inputs: ["queue"] },
      { lambdaCode: "return 2;", transitionKernelCode: "return {};" },
    ),
  ],
});

test.for(["outline", "structure", "full"] as const)(
  "a HASH net read at %s detail as the net before gives only what the next change did",
  (detail) => {
    const definition =
      detail === "full" ? codedServe : projectNetDefinition(codedServe, detail);
    const changes = recordedNetChanges({
      messages: [
        user("user-1", "Add a desk."),
        assistant("assistant-1", [
          read("read", "r1", definition as object, "petrinaut_get_net", {
            editor_id: "process-editor",
            detail,
          }),
          change(
            "desk",
            "petrinaut_create_place",
            { editor_id: "process-editor", name: "Desk" },
            { before: "r1", after: "r2" },
            {
              ...codedServe,
              places: [...codedServe.places, place("desk", "Desk")],
            },
          ),
        ]),
      ],
    });
    expect(
      changes.map(({ element, change: kind }) => [
        element?.kind,
        element?.id,
        kind,
      ]),
    ).toEqual([["place", "desk", "added"]]);
  },
);

test("a HASH outline read as the net before is compared at the outline's level", () => {
  const serve = toPetrinautId("serve");
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Serve faster."),
      assistant("assistant-1", [
        read(
          "read",
          "r1",
          projectNetDefinition(
            net({ transitions: [transition(serve, "Serve")] }),
            "outline",
          ) as object,
          "petrinaut_get_net",
          { editor_id: "process-editor", detail: "outline" },
        ),
        change(
          "code",
          "petrinaut_update_transition",
          {
            editor_id: "process-editor",
            transitionId: serve,
            update: { lambdaCode: "return 2;" },
          },
          { before: "r1", after: "r2" },
          net({
            transitions: [
              transition(serve, "Serve", {}, { lambdaCode: "return 2;" }),
            ],
          }),
        ),
      ]),
    ],
  });
  // The outline shows nothing of the code change, so it is an update of the
  // transition its call names.
  expect(
    changes.map(({ toolCallId, element, change: kind, revision }) => [
      toolCallId,
      element?.id,
      kind,
      revision,
    ]),
  ).toEqual([["code", serve, "updated", "r2"]]);
});

const waitLimit = (expression: string) => ({
  id: toPetrinautId("wait-limit"),
  name: "WaitLimit",
  expression,
});

test("a constraint added, given another expression and removed is each a change to it, which a reflection naming it covers", () => {
  const id = toPetrinautId("wait-limit");
  const changes = recordedNetChanges({
    messages: [
      user("user-1", "Nobody waits behind more than ten."),
      assistant("assistant-1", [
        read("read", "r1", net(), "petrinaut_get_net"),
        change(
          "added",
          "petrinaut_create_constraint",
          { editor_id: "process-editor", ...waitLimit("Queue <= 10") },
          { before: "r1", after: "r2" },
          net({ constraints: [waitLimit("Queue <= 10")] }),
        ),
        change(
          "updated",
          "petrinaut_update_constraint",
          {
            editor_id: "process-editor",
            constraintId: id,
            update: { expression: "Queue <= 8" },
          },
          { before: "r2", after: "r3" },
          net({ constraints: [waitLimit("Queue <= 8")] }),
        ),
        change(
          "removed",
          "petrinaut_remove_constraint",
          { editor_id: "process-editor", constraintId: id },
          { before: "r3", after: "r4" },
          net(),
        ),
      ]),
    ],
  });
  expect(
    changes.map(({ toolCallId, element, name, change: kind }) => [
      toolCallId,
      element,
      name,
      kind,
    ]),
  ).toEqual([
    ["added", { kind: "constraint", id }, "WaitLimit", "added"],
    ["updated", { kind: "constraint", id }, "WaitLimit", "updated"],
    ["removed", { kind: "constraint", id }, "WaitLimit", "removed"],
  ]);
  const naming: ReflectionRecord = {
    address: "r1",
    text: "Holds the user's limit.",
    netElements: [{ id }],
    turn: "user-1",
  };
  expect(
    netChangeCoverage({ changes, reflections: [naming], turns: ["user-1"] })
      .unexplained,
  ).toEqual([]);
});

test.for(["metrics", "constraints"] as const)(
  "%s in an outline without their expressions are not changes when the next change adds a place",
  (collection) => {
    const before = net({ [collection]: [waitLimit("Queue <= 10")] });
    const outline = projectNetDefinition(before, "outline") as object;
    expect(JSON.stringify(outline)).not.toContain("Queue <= 10");
    const changes = recordedNetChanges({
      messages: [
        user("user-1", "Add a desk."),
        assistant("assistant-1", [
          read("read", "r1", outline, "petrinaut_get_net", {
            editor_id: "process-editor",
            detail: "outline",
          }),
          change(
            "desk",
            "petrinaut_create_place",
            { editor_id: "process-editor", name: "Desk" },
            { before: "r1", after: "r2" },
            { ...before, places: [place("desk", "Desk")] },
          ),
        ]),
      ],
    });
    expect(changes.map(({ element, change: kind }) => [element, kind])).toEqual(
      [[{ kind: "place", id: "desk" }, "added"]],
    );
  },
);

test("what the derivation reads changes when a result settles or a turn opens, not when a reply streams text", () => {
  const added = change(
    "add",
    "addPlace",
    {},
    { before: "r1", after: "r2" },
    net({ places: [place("queue", "Queue")] }),
  );
  const keyOf = (messages: LedgerHistoryMessage[]) =>
    recordedNetChangesInputKey({ messages });
  const replying = (parts: readonly unknown[]) => [
    user("user-1", "Add a queue."),
    assistant("assistant-1", parts),
  ];
  const streaming = (text: string) => ({
    type: "text",
    text,
    state: "streaming",
  });
  const settled = keyOf(replying([read("read", "r1", net()), added]));
  expect(
    keyOf(replying([read("read", "r1", net()), added, streaming("I a")])),
  ).toBe(settled);
  expect(
    keyOf(
      replying([
        read("read", "r1", net()),
        added,
        streaming("I added"),
        { type: "reasoning", text: "Because", state: "streaming" },
      ]),
    ),
  ).toBe(settled);
  // A net tool's call before its result, then with it.
  const pending = { ...added, state: "input-available", output: undefined };
  const beforeResult = keyOf(replying([read("read", "r1", net()), pending]));
  expect(beforeResult).not.toBe(settled);
  expect(keyOf(replying([read("read", "r1", net())]))).toBe(beforeResult);
  // Any tool's result settling, and a new turn opening.
  expect(
    keyOf(
      replying([
        read("read", "r1", net()),
        added,
        {
          type: "dynamic-tool",
          toolName: "ledger_commit",
          toolCallId: "commit",
          state: "output-available",
          input: {},
          output: {},
        },
      ]),
    ),
  ).not.toBe(settled);
  expect(
    keyOf([
      ...replying([read("read", "r1", net()), added]),
      user("user-2", "And a desk."),
    ]),
  ).not.toBe(settled);
});
