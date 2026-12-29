/**
 * The comparison behind recorded net changes and the document revision must
 * leave out the same fields: a field the revision ignores but the comparison
 * sees is credited to whichever later change next moves the revision, and a
 * field the comparison ignores but the revision sees is a change no element
 * is credited with.
 */
import { expect, test } from "vitest";

import { documentRevisionOf } from "../../../client/hosts/petrinaut/document-revision";
import { netStructureOf } from "./net-readers";
import { recordedNetChanges } from "./recorded-net-changes";

import type { SDCPN } from "@hashintel/petrinaut-core";

const place = (id: string) => ({
  id,
  name: `Place${id}`,
  title: `Place ${id}`,
  description: "Where cases wait.",
  colorId: "order",
  dynamicsEnabled: true,
  dynamics: [{ differentialEquationId: "decay" }],
  capacity: 3,
  isPort: true,
  portDirection: "in",
  visualizerCode: "return null;",
  showAsInitialState: true,
  x: 1,
  y: 2,
});
const transition = (id: string, placeId: string) => ({
  id,
  name: `Transition${id}`,
  title: `Transition ${id}`,
  description: "Serves a case.",
  metadata: { source: "test" },
  inputArcs: [
    { endpoint: { kind: "place", placeId }, weight: 1, type: "standard" },
  ],
  outputArcs: [{ endpoint: { kind: "place", placeId }, weight: 2 }],
  lambdaType: "predicate",
  lambdaCode: "return true;",
  transitionKernelCode: "return {};",
  x: 3,
  y: 4,
});
const type = (id: string) => ({
  id,
  name: `Type${id}`,
  title: `Type ${id}`,
  description: "An order.",
  iconSlug: "circle",
  displayColor: "#000000",
  elements: [{ id: `${id}-size`, name: "size", type: "real" }],
});
const equation = (id: string) => ({
  id,
  name: `Equation${id}`,
  title: `Equation ${id}`,
  colorId: "order",
  code: "return 0;",
  arity: 1,
});
const parameter = (id: string) => ({
  id,
  name: `p_${id}`,
  title: `Parameter ${id}`,
  type: "real",
  defaultValue: "1",
});
const visualizer = (id: string) => ({
  id,
  name: `View${id}`,
  title: `View ${id}`,
  description: "The whole floor.",
  code: "return null;",
});
const sample = {
  description: "A sample net.",
  metadata: { source: "test" },
  places: [place("queue")],
  transitions: [transition("serve", "queue")],
  types: [type("order")],
  differentialEquations: [equation("decay")],
  parameters: [parameter("rate")],
  scenarios: [
    {
      id: "rush",
      name: "Rush",
      title: "Lunch rush",
      description: "Lunch.",
      scenarioParameters: [
        { id: "load-id", name: "load", type: "real", default: 1 },
      ],
      parameterOverrides: { rate: "2" },
      initialState: { type: "per_place", content: { queue: "1" } },
    },
  ],
  metrics: [
    {
      id: "waiting",
      name: "Waiting",
      title: "Cases waiting",
      description: "Cases.",
      code: "1",
    },
  ],
  components: [
    {
      id: "desk",
      name: "Desk",
      title: "Service desk",
      description: "A desk.",
      metadata: { source: "test" },
      iconSvg: "<svg/>",
      displayColor: "#ffffff",
      implements: ["counter"],
      places: [place("tray")],
      transitions: [transition("file", "tray")],
      types: [type("form")],
      differentialEquations: [equation("drift")],
      parameters: [parameter("speed")],
      componentInstances: [],
      fusions: [],
      visualizers: [visualizer("bench")],
    },
  ],
  componentInstances: [
    {
      id: "front",
      name: "FrontDesk",
      title: "Front desk",
      description: "The first desk.",
      metadata: { source: "test" },
      component: { id: "desk" },
      parameterValues: { speed: "2" },
      implementation: { id: "desk" },
      x: 5,
      y: 6,
    },
  ],
  visualizers: [visualizer("floor")],
  fusions: [
    {
      id: "shared",
      members: [
        { kind: "place", placeId: "queue" },
        {
          kind: "componentPort",
          componentInstanceId: "front",
          portPlaceId: "tray",
        },
      ],
    },
  ],
};

/**
 * Every element the sample holds, by its path: items of each collection, arcs
 * and type elements; and a scenario parameter, whose fields count toward its
 * scenario.
 */
const elementPaths: readonly (string | number)[][] = [
  ...[[], ["components", 0]].flatMap((net) => [
    [...net, "places", 0],
    [...net, "transitions", 0],
    [...net, "transitions", 0, "inputArcs", 0],
    [...net, "transitions", 0, "outputArcs", 0],
    [...net, "types", 0],
    [...net, "types", 0, "elements", 0],
    [...net, "differentialEquations", 0],
    [...net, "parameters", 0],
    [...net, "visualizers", 0],
  ]),
  ["scenarios", 0],
  ["scenarios", 0, "scenarioParameters", 0],
  ["metrics", 0],
  ["components", 0],
  ["componentInstances", 0],
  ["fusions", 0],
];

const at = (value: unknown, path: readonly (string | number)[]): unknown =>
  path.reduce<unknown>(
    (current, key) =>
      (current as Record<string | number, unknown> | undefined)?.[key],
    value,
  );

/** A value other than `value` of the same JSON kind. */
const changed = (value: unknown): unknown => {
  if (typeof value === "string") return `${value}-changed`;
  if (typeof value === "number") return value + 1;
  if (typeof value === "boolean") return !value;
  if (value === null) return "changed";
  if (Array.isArray(value)) return value.slice(0, -1);
  return { ...(value as object), changed: "yes" };
};

/** Whether the comparison sees a change from `before` to `after`, read back as the browser reads it back. */
const comparisonSees = (before: object, after: object) =>
  recordedNetChanges({
    messages: [
      { id: "user-1", role: "user", parts: [{ type: "text", text: "Go." }] },
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "getLatestNetDefinition",
            toolCallId: "read",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: { title: "Net", definition: before },
              metadata: { documentRevision: { before: "r1" } },
            },
          },
          {
            type: "dynamic-tool",
            toolName: "updatePlace",
            toolCallId: "change",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: { applied: true, title: "Changed" },
              metadata: {
                documentRevision: { before: "r1", after: "r2" },
                readBack: netStructureOf(structuredClone(after) as SDCPN),
              },
            },
          },
        ],
      },
    ],
    // A change the comparison doesn't see is still recorded, by its call, with no element.
  }).some(({ element }) => element !== undefined);

test("for each field of each element, the comparison sees a change to it alone exactly when the document revision moves", () => {
  const disagreements: string[] = [];
  for (const path of elementPaths) {
    const element = at(sample, path) as Record<string, unknown>;
    for (const field of Object.keys(element)) {
      const after = structuredClone(sample);
      (at(after, path) as Record<string, unknown>)[field] = changed(
        element[field],
      );
      const revisionMoves =
        documentRevisionOf(sample as unknown as SDCPN) !==
        documentRevisionOf(after as unknown as SDCPN);
      const seen = comparisonSees(sample, after);
      if (seen !== revisionMoves)
        disagreements.push(
          `${[...path, field].join(".")}: revision ${revisionMoves ? "moves" : "stays"}, comparison ${seen ? "sees" : "doesn't see"} it`,
        );
    }
  }
  expect(disagreements).toEqual([]);
});

test("an edit to appearance alone is recorded once, from its result, and not again under the next change that moves the revision", () => {
  const net = (displayColor: string, places: object[]) => ({
    places,
    transitions: [],
    types: [{ ...type("order"), displayColor }],
    differentialEquations: [],
    parameters: [],
  });
  const changes = recordedNetChanges({
    messages: [
      { id: "user-1", role: "user", parts: [{ type: "text", text: "Go." }] },
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "getLatestNetDefinition",
            toolCallId: "read",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: { title: "Net", definition: net("#000000", []) },
              metadata: { documentRevision: { before: "r1" } },
            },
          },
          {
            type: "dynamic-tool",
            toolName: "updateType",
            toolCallId: "recolour",
            state: "output-available",
            input: { typeId: "order", update: { displayColor: "#ff0000" } },
            output: {
              brunchBrowserResult: true,
              output: {
                title: "Updated type Order",
                target: {
                  kind: "selection",
                  item: { type: "type", id: "order" },
                },
                applied: true,
              },
              metadata: { documentRevision: { before: "r1" } },
            },
          },
          {
            type: "dynamic-tool",
            toolName: "addPlace",
            toolCallId: "add",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: { title: "Added place Queue", applied: true },
              metadata: {
                documentRevision: { before: "r1", after: "r2" },
                readBack: netStructureOf(
                  net("#ff0000", [place("queue")]) as unknown as SDCPN,
                ),
              },
            },
          },
        ],
      },
    ],
  });
  expect(
    changes.map(({ toolCallId, element, change }) => [
      toolCallId,
      element?.kind,
      element?.id,
      change,
    ]),
  ).toEqual([
    ["recolour", "type", "order", "updated"],
    ["add", "place", "queue", "added"],
  ]);
});
