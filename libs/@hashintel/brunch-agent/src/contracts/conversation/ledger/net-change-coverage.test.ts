import { expect, test } from "vitest";

import { canonicalizeArcId, toPetrinautId } from "@hashintel/petrinaut-core";

import { generatedArcId } from "../../hosts/petrinaut/net-element-ids";
import {
  listsChange,
  netChangeCoverage,
  turnUnexplainedAmong,
  turnUnexplainedChanges,
  unexplainedChangesOf,
  unexplainedChangesTo,
  type UnexplainedChanges,
} from "./net-change-coverage";

import type { NetElement } from "../../hosts/petrinaut/net-element-lookup";
import type { RecordedNetChange } from "../../hosts/petrinaut/recorded-net-changes";
import type { NetElementAddress } from "./construction/reflections";
import type { ReflectionRecord } from "./projection/records";

const turns = ["user-1", "user-2", "user-3"];
const turn = (id: string) => ({ id, excerpt: id });
const changed = (
  element: NetElement,
  turnId: string,
  extra: Partial<RecordedNetChange> = {},
): RecordedNetChange => ({
  element,
  change: "added",
  toolCallId: `call-${element.id}`,
  operation: "addPlace",
  revision: "r2",
  turn: turn(turnId),
  ...extra,
});
/** A reflection naming the elements given, by their IDs alone, as an address holds them. */
const reflection = (
  turnId: string,
  named: readonly { readonly id: string }[],
): ReflectionRecord => ({
  address: `r-${turnId}`,
  text: "Why.",
  netElements: named.map(({ id }): NetElementAddress => ({ id })),
  turn: turnId,
});
const namedIds = (
  changes: RecordedNetChange[],
  reflections: ReflectionRecord[],
) =>
  netChangeCoverage({ changes, reflections, turns }).named.map(
    ({ element }) => element?.id,
  );

const queue = { kind: "place", id: "queue" } as const;

test("a reflection of the change's turn names it", () => {
  expect(
    namedIds([changed(queue, "user-2")], [reflection("user-2", [queue])]),
  ).toEqual(["queue"]);
});

test("a reflection of a later turn names it", () => {
  expect(
    namedIds([changed(queue, "user-1")], [reflection("user-3", [queue])]),
  ).toEqual(["queue"]);
});

test("a reflection of an earlier turn doesn't", () => {
  const coverage = netChangeCoverage({
    changes: [changed(queue, "user-2")],
    reflections: [reflection("user-1", [queue])],
    turns,
  });
  expect(coverage.named).toEqual([]);
  expect(coverage.unexplained).toHaveLength(1);
});

test("a reflection naming a transition names its arcs", () => {
  const serve = { kind: "transition", id: "serve" } as const;
  const arc = {
    kind: "arc",
    id: generatedArcId({
      transitionId: "serve",
      arcDirection: "input",
      placeId: "queue",
    }),
  } as const;
  expect(
    namedIds(
      [changed(arc, "user-1", { parent: { ...serve, name: "Serve" } })],
      [reflection("user-1", [serve])],
    ),
  ).toEqual([arc.id]);
});

test("a reflection naming a type names its type elements", () => {
  const order = { kind: "type", id: "order" } as const;
  const size = changed({ kind: "typeElement", id: "size" }, "user-1", {
    parent: order,
  });
  expect(namedIds([size], [reflection("user-1", [order])])).toEqual(["size"]);
  // A reflection naming another type names none of this type's elements.
  expect(namedIds([size], [reflection("user-1", [{ id: "other" }])])).toEqual(
    [],
  );
});

test("a reflection naming a component names a place inside it, which the list gives as its own entry", () => {
  const desk = { kind: "component", id: "desk", name: "Desk" } as const;
  const tray = changed({ kind: "place", id: "tray" }, "user-1", {
    name: "Tray",
    parent: desk,
  });
  expect(namedIds([tray], [reflection("user-1", [desk])])).toEqual(["tray"]);
  expect(namedIds([tray], [reflection("user-1", [queue])])).toEqual([]);
  expect(unexplainedChangesOf([tray])).toEqual([
    { kind: "place", id: "tray", name: "Tray", change: "added" },
  ]);
});

test("an arc inside a component is named through its transition or the component, and the list counts it under its transition", () => {
  const desk = { kind: "component", id: "desk", name: "Desk" } as const;
  const file = { kind: "transition", id: "file", name: "File" } as const;
  const arc = changed(
    {
      kind: "arc",
      id: generatedArcId({
        transitionId: "file",
        arcDirection: "input",
        placeId: "tray",
      }),
    },
    "user-1",
    { parent: { ...file, parent: desk } },
  );
  for (const named of [arc.element, file, desk].flatMap((item) => item ?? []))
    expect(namedIds([arc], [reflection("user-1", [named])])).toEqual([
      arc.element?.id,
    ]);
  expect(namedIds([arc], [reflection("user-1", [queue])])).toEqual([]);
  expect(unexplainedChangesOf([arc])).toEqual([
    {
      kind: "transition",
      id: "file",
      name: "File",
      arcs: 1,
      arcIds: [arc.element?.id],
    },
  ]);
});

test("an address as the model writes it names the element Petrinaut stored", () => {
  const stored = { kind: "place", id: toPetrinautId("queue") } as const;
  expect(stored.id).not.toBe("queue");
  expect(
    namedIds([changed(stored, "user-1")], [reflection("user-1", [queue])]),
  ).toEqual([stored.id]);
});

test("a change with no element is unexplained", () => {
  const coverage = netChangeCoverage({
    changes: [
      {
        toolCallId: "add",
        operation: "addPlace",
        revision: "r2",
        turn: turn("user-1"),
      },
    ],
    reflections: [reflection("user-1", [queue])],
    turns,
  });
  expect(coverage.named).toEqual([]);
  expect(coverage.unexplained).toHaveLength(1);
});

test("the list counts type elements under their type, which carries no change when listed only for them", () => {
  const order = { kind: "type", id: "order", name: "Order" } as const;
  const element = (id: string, change: "added" | "removed") =>
    changed({ kind: "typeElement", id }, "user-1", { parent: order, change });
  expect(
    unexplainedChangesOf([
      element("size", "added"),
      element("weight", "added"),
      element("size", "removed"),
    ]),
  ).toEqual([
    {
      kind: "type",
      id: "order",
      name: "Order",
      typeElements: 2,
      typeElementIds: ["size", "weight"],
    },
  ]);
  expect(
    unexplainedChangesOf([
      changed(order, "user-1", { name: "Order" }),
      element("size", "added"),
    ]),
  ).toEqual([
    {
      kind: "type",
      id: "order",
      name: "Order",
      change: "added",
      typeElements: 1,
      typeElementIds: ["size"],
    },
  ]);
});

test("the list counts arcs under their transition and gives a call with no element by its operation", () => {
  const serve = { kind: "transition", id: "serve", name: "Serve" } as const;
  const arc = (placeId: string) =>
    ({
      kind: "arc",
      id: generatedArcId({
        transitionId: "serve",
        arcDirection: "input",
        placeId,
      }),
    }) as const;
  expect(
    unexplainedChangesOf([
      changed(queue, "user-1", { name: "Queue" }),
      changed(queue, "user-1", { name: "Queue", change: "updated" }),
      changed(arc("queue"), "user-1", { parent: serve, change: "removed" }),
      changed(arc("desk"), "user-1", { parent: serve, change: "removed" }),
      {
        toolCallId: "unknown",
        operation: "addPlace",
        revision: "r3",
        turn: turn("user-1"),
      },
    ]),
  ).toEqual([
    { kind: "place", id: "queue", name: "Queue", change: "added" },
    {
      kind: "transition",
      id: "serve",
      name: "Serve",
      arcs: 2,
      arcIds: [arc("queue").id, arc("desk").id],
    },
    { operation: "addPlace", toolCallId: "unknown" },
  ]);
});

test("the list gives the IDs of the arcs and type elements it counts, one for each counted", () => {
  const serve = { kind: "transition", id: "serve", name: "Serve" } as const;
  const order = { kind: "type", id: "order", name: "Order" } as const;
  const arcIds = ["queue", "desk"].map((placeId) =>
    generatedArcId({ transitionId: "serve", arcDirection: "input", placeId }),
  );
  const changes = [
    ...arcIds.map((id) =>
      changed({ kind: "arc", id }, "user-1", { parent: serve }),
    ),
    changed({ kind: "typeElement", id: "size" }, "user-1", { parent: order }),
    changed({ kind: "typeElement", id: "size" }, "user-1", {
      parent: order,
      change: "updated",
    }),
  ];
  const list = unexplainedChangesOf(changes);
  expect(list).toEqual([
    { kind: "transition", id: "serve", name: "Serve", arcs: 2, arcIds },
    {
      kind: "type",
      id: "order",
      name: "Order",
      typeElements: 1,
      typeElementIds: ["size"],
    },
  ]);
  expect(
    list.map((entry) =>
      "kind" in entry
        ? [
            entry.arcs,
            entry.arcIds?.length,
            entry.typeElements,
            entry.typeElementIds?.length,
          ]
        : [],
    ),
  ).toEqual([
    [2, 2, undefined, undefined],
    [undefined, undefined, 1, 1],
  ]);
});

test("a change the comparison can't show is listed by the element its call names until a reflection names that element", () => {
  const serveWith = (lambdaCode?: string) => ({
    places: [],
    transitions: [
      {
        id: "serve",
        name: "Serve",
        inputArcs: [],
        outputArcs: [],
        lambdaType: "predicate",
        ...(lambdaCode === undefined
          ? {}
          : { lambdaCode, transitionKernelCode: "" }),
      },
    ],
    types: [],
    parameters: [],
    differentialEquations: [],
  });
  const result = (output: object, metadata: object) => ({
    brunchBrowserResult: true,
    output,
    metadata,
  });
  const history = {
    messages: [
      {
        id: "user-1",
        role: "user" as const,
        purpose: "user" as const,
        parts: [{ type: "text", text: "Serve faster." }],
      },
      {
        id: "assistant-1",
        role: "assistant" as const,
        purpose: "assistant" as const,
        parts: [
          {
            type: "dynamic-tool",
            toolName: "readNetOutline",
            toolCallId: "read",
            state: "output-available",
            input: {},
            output: result(
              { title: "Net", definition: serveWith() },
              { documentRevision: { before: "r1" } },
            ),
          },
          {
            type: "dynamic-tool",
            toolName: "updateTransition",
            toolCallId: "code",
            state: "output-available",
            input: { transitionId: "serve", update: { lambdaCode: "2" } },
            output: result(
              { applied: true, title: "updateTransition" },
              {
                documentRevision: { before: "r1", after: "r2" },
                readBack: serveWith("return 2;"),
              },
            ),
          },
        ],
      },
    ],
  };
  const serve = { kind: "transition", id: "serve" } as const;
  expect(
    unexplainedChangesOf(
      turnUnexplainedChanges({ history, reflections: [], turnId: "user-1" }),
    ),
  ).toEqual([
    { kind: "transition", id: "serve", name: "Serve", change: "updated" },
  ]);
  expect(
    turnUnexplainedChanges({
      history,
      reflections: [reflection("user-1", [serve])],
      turnId: "user-1",
    }),
  ).toEqual([]);
});

test("an element changed several times in a turn is listed by where it ended", () => {
  const listedAs = (...kinds: ("added" | "updated" | "removed")[]) =>
    unexplainedChangesOf(
      kinds.map((change) => changed(queue, "user-1", { change })),
    ).map((entry) => ("change" in entry ? entry.change : undefined));
  // Removed, then added again under the same ID: in the net before and after.
  expect(listedAs("removed", "added")).toEqual(["updated"]);
  // Added, then removed: gone, so listed as removed, and every change stays listed.
  expect(listedAs("added", "removed")).toEqual(["removed"]);
  // Added, then updated: new to the turn.
  expect(listedAs("added", "updated")).toEqual(["added"]);
  expect(listedAs("updated", "removed")).toEqual(["removed"]);
  expect(listedAs("updated", "updated")).toEqual(["updated"]);
});

test("the changes a basis answer reports as carrying no reasoning are the element's changes coverage counts as unexplained", () => {
  const serve = { kind: "transition", id: "serve", name: "Serve" } as const;
  const arc = {
    kind: "arc",
    id: generatedArcId({
      transitionId: "serve",
      arcDirection: "input",
      placeId: "queue",
    }),
  } as const;
  const changes = [
    changed(queue, "user-1"),
    changed(serve, "user-1", { toolCallId: "call-serve-1" }),
    changed(queue, "user-2", { change: "updated", toolCallId: "call-q-2" }),
    changed(arc, "user-2", { parent: serve, change: "updated" }),
    changed(queue, "user-3", { change: "updated", toolCallId: "call-q-3" }),
    changed(serve, "user-3", { change: "updated", toolCallId: "call-s-3" }),
    changed(arc, "user-3", { parent: serve, change: "updated" }),
  ];
  const reflections = [
    reflection("user-1", [queue, serve]),
    { ...reflection("user-3", [serve]), address: "r-user-3-serve" },
  ];
  const { unexplained } = netChangeCoverage({ changes, reflections, turns });
  for (const element of [queue, serve, arc]) {
    expect(
      unexplainedChangesTo({ element, changes, reflections, turns }),
    ).toEqual(
      unexplained.filter((change) => change.element?.id === element.id),
    );
  }
  expect(
    unexplainedChangesTo({ element: queue, changes, reflections, turns }).map(
      ({ toolCallId }) => toolCallId,
    ),
  ).toEqual(["call-q-2", "call-q-3"]);
  // The arc's turn-2 change is named by the turn-3 reflection on its transition.
  expect(
    unexplainedChangesTo({ element: arc, changes, reflections, turns }),
  ).toEqual([]);
});

test("the changes to a type element are those to it in its own type, not to an element of another type holding its ID", () => {
  const size = { kind: "typeElement", id: "size" } as const;
  const inType = (typeId: string, turnId: string) =>
    changed(size, turnId, {
      toolCallId: `call-${typeId}`,
      parent: { kind: "type", id: typeId },
    });
  const changes = [inType("order", "user-1"), inType("package", "user-1")];
  expect(
    unexplainedChangesTo({
      element: { ...size, typeId: "order" },
      changes,
      reflections: [],
      turns,
    }).map(({ toolCallId }) => toolCallId),
  ).toEqual(["call-order"]);
});

test("a list that gives a parent only for the elements it counts covers those elements, not a change to the parent", () => {
  const serve = { kind: "transition", id: "serve", name: "Serve" } as const;
  const order = { kind: "type", id: "order", name: "Order" } as const;
  const arc = changed(
    {
      kind: "arc",
      id: generatedArcId({
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queue",
      }),
    },
    "user-1",
    { parent: serve },
  );
  const size = changed({ kind: "typeElement", id: "size" }, "user-1", {
    parent: order,
  });
  const list = unexplainedChangesOf([arc, size]);
  expect(list.every((entry) => !("change" in entry))).toBe(true);
  expect(listsChange(list)(arc)).toBe(true);
  expect(listsChange(list)(size)).toBe(true);
  expect(
    listsChange(list)(changed(serve, "user-1", { change: "updated" })),
  ).toBe(false);
  expect(
    listsChange(list)(changed(order, "user-1", { change: "updated" })),
  ).toBe(false);
});

test("a list covers an arc or type element only by its ID in its parent's entry", () => {
  const serve = { kind: "transition", id: "serve", name: "Serve" } as const;
  const order = { kind: "type", id: "order", name: "Order" } as const;
  const arc = (placeId: string) =>
    changed(
      {
        kind: "arc",
        id: generatedArcId({
          transitionId: "serve",
          arcDirection: "input",
          placeId,
        }),
      },
      "user-1",
      { parent: serve },
    );
  const element = (id: string) =>
    changed({ kind: "typeElement", id }, "user-1", { parent: order });
  const list = unexplainedChangesOf([arc("queue"), element("size")]);
  expect(listsChange(list)(arc("queue"))).toBe(true);
  expect(listsChange(list)(arc("desk"))).toBe(false);
  expect(listsChange(list)(element("size"))).toBe(true);
  expect(listsChange(list)(element("weight"))).toBe(false);
  const countsAlone: UnexplainedChanges = [
    { kind: "transition", id: "serve", arcs: 1 },
    { kind: "type", id: "order", typeElements: 1 },
  ];
  expect(listsChange(countsAlone)(arc("queue"))).toBe(false);
  expect(listsChange(countsAlone)(element("size"))).toBe(false);
});

test("a list covers a child given by any entry naming its parent, by IDs alone, never by a count alone", () => {
  const serve = { kind: "transition", id: "serve" } as const;
  const order = { kind: "type", id: "order" } as const;
  const arc = (id: string) =>
    changed({ kind: "arc", id }, "user-1", { parent: serve });
  const element = (id: string) =>
    changed({ kind: "typeElement", id }, "user-1", { parent: order });
  const listed = listsChange([
    { kind: "transition", id: "serve", arcs: 1, arcIds: ["queue-arc"] },
    { kind: "transition", id: "serve", arcIds: ["desk-arc", "desk-arc"] },
    { kind: "type", id: "order", typeElements: 1 },
    {
      kind: "type",
      id: "order",
      typeElementIds: ["size"],
      arcIds: ["exit-arc"],
    },
  ]);
  expect(listed(arc("queue-arc"))).toBe(true);
  expect(listed(arc("desk-arc"))).toBe(true);
  expect(listed(arc("exit-arc"))).toBe(false);
  expect(listed(element("size"))).toBe(true);
  expect(listed(element("weight"))).toBe(false);
});

test("a listed ID names an element as stored, by its converted ID, or by its arc ID with converted endpoints", () => {
  const serve = { kind: "transition", id: toPetrinautId("serve") } as const;
  const writtenArcId = generatedArcId({
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
  });
  const listed = listsChange([
    { kind: "place", id: "desk", change: "added" },
    { kind: "place", id: "exit", change: "added" },
    { kind: "transition", id: "serve", arcIds: [writtenArcId, "bin-arc"] },
  ]);
  expect(listed(changed({ kind: "place", id: "desk" }, "user-1"))).toBe(true);
  expect(
    listed(changed({ kind: "place", id: toPetrinautId("exit") }, "user-1")),
  ).toBe(true);
  expect(
    listed(
      changed({ kind: "arc", id: canonicalizeArcId(writtenArcId) }, "user-1", {
        parent: serve,
      }),
    ),
  ).toBe(true);
  expect(
    listed(
      changed({ kind: "arc", id: toPetrinautId("bin-arc") }, "user-1", {
        parent: serve,
      }),
    ),
  ).toBe(true);
  expect(listed(changed({ kind: "transition", id: "desk" }, "user-1"))).toBe(
    false,
  );
});

test("an entry naming an arc does not cover it when it sits on a transition, and a call entry covers only its own change", () => {
  const serve = { kind: "transition", id: "serve" } as const;
  const arc = { kind: "arc", id: "queue-arc" } as const;
  const unestablished = (toolCallId: string): RecordedNetChange => ({
    toolCallId,
    operation: "addArc",
    turn: turn("user-1"),
  });
  const listed = listsChange([
    { kind: "arc", id: "queue-arc", change: "added" },
    { operation: "addArc", toolCallId: "call-arc" },
  ]);
  expect(listed(changed(arc, "user-1", { parent: serve }))).toBe(false);
  expect(listed(changed(arc, "user-1"))).toBe(true);
  expect(listed(unestablished("call-arc"))).toBe(true);
  expect(listed(unestablished("call-other"))).toBe(false);
  expect(
    listed(changed(arc, "user-1", { toolCallId: "call-arc", parent: serve })),
  ).toBe(false);
});

test("a reflection naming an ID a place and a type share names the changes to both", () => {
  const place = { kind: "place", id: "queue" } as const;
  const type = { kind: "type", id: "queue" } as const;
  expect(
    namedIds(
      [changed(place, "user-1"), changed(type, "user-1")],
      [reflection("user-1", [{ id: "queue" }])],
    ),
  ).toEqual(["queue", "queue"]);
  expect(
    turnUnexplainedAmong({
      changes: [changed(place, "user-1"), changed(type, "user-1")],
      reflections: [reflection("user-1", [{ id: "queue" }])],
      turnId: "user-1",
      turns,
    }),
  ).toEqual([]);
});

test("a reflection in the turn that removed an element, naming its ID, explains the removal with no net to find it in", () => {
  const removed = changed(queue, "user-2", { change: "removed" });
  const coverage = netChangeCoverage({
    changes: [removed],
    reflections: [reflection("user-2", [{ id: "queue" }])],
    turns,
  });
  expect(coverage.named).toEqual([removed]);
  expect(coverage.unexplained).toEqual([]);
});

const componentNet = (implementations: readonly object[] = []) => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [
    { id: "flow", name: "Flow", colorId: null, code: "return 1;" },
  ],
  components: [
    {
      id: "desk",
      name: "Desk",
      places: [],
      transitions: [],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
    {
      id: "fast-desk",
      name: "Fast desk",
      places: [],
      transitions: [],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
  ],
  componentInstances: [
    {
      id: "desk-1",
      name: "Desk 1",
      component: { id: "desk" },
      parameterValues: {},
    },
  ],
  implementations,
});

test.for([
  [
    "updateComponentInstance",
    { instanceId: "desk-1", update: { description: "The front desk" } },
    { kind: "componentInstance", id: "desk-1", name: "Desk 1" },
    undefined,
  ],
  [
    "updateDifferentialEquation",
    { equationId: "flow", update: { description: "Arrivals" } },
    { kind: "differentialEquation", id: "flow", name: "Flow" },
    undefined,
  ],
  [
    "setImplementation",
    { interfaceId: "desk", implementationId: "fast-desk" },
    { kind: "component", id: "desk", name: "Desk" },
    componentNet([
      { interface: { id: "desk" }, component: { id: "fast-desk" } },
    ]),
  ],
] as const)(
  "a %s change the comparison can't show, whose result names no target, is listed by the element its call names until a reflection names it",
  ([toolName, input, element, readBack]) => {
    const history = {
      messages: [
        {
          id: "user-1",
          role: "user" as const,
          purpose: "user" as const,
          parts: [{ type: "text", text: "Change the desk." }],
        },
        {
          id: "assistant-1",
          role: "assistant" as const,
          purpose: "assistant" as const,
          parts: [
            {
              type: "dynamic-tool",
              toolName: "readNetStructure",
              toolCallId: "read",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: { title: "Net", definition: componentNet() },
                metadata: { documentRevision: { before: "r1" } },
              },
            },
            {
              type: "dynamic-tool",
              toolName,
              toolCallId: "change",
              state: "output-available",
              input,
              output: {
                brunchBrowserResult: true,
                output: { applied: true, title: toolName },
                // A description alone moves no revision; a default
                // implementation moves it but is no element of its own.
                metadata:
                  readBack === undefined
                    ? { documentRevision: { before: "r1" } }
                    : {
                        documentRevision: { before: "r1", after: "r2" },
                        readBack,
                      },
              },
            },
          ],
        },
      ],
    };
    expect(
      unexplainedChangesOf(
        turnUnexplainedChanges({ history, reflections: [], turnId: "user-1" }),
      ),
    ).toEqual([{ ...element, change: "updated" }]);
    expect(
      turnUnexplainedChanges({
        history,
        reflections: [reflection("user-1", [element])],
        turnId: "user-1",
      }),
    ).toEqual([]);
  },
);
