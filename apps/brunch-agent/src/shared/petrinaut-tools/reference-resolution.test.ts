import { describe, expect, test } from "vitest";

import { brunchTools, elementIdPositionsOf } from "@hashintel/brunch-agent";
import { generateArcId, getArcEndpointKey } from "@hashintel/petrinaut-core";
import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import { resolveShortIdCall } from "./petrinaut-construction.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

/** Short IDs, one per element the net read below holds. */
const place = "a001";
const otherPlace = "a002";
const transition = "a003";
const targetComponent = "a004";
const type = "a005";
const typeElement = "a006";
const equation = "a007";
const parameter = "a008";
const scenario = "a009";
const metric = "a00a";
const instance = "a00b";
const portPlace = "a00c";
const fusion = "a00d";
const component = "a00e";
const otherComponent = "a00f";

const shortIds = [
  place,
  otherPlace,
  transition,
  targetComponent,
  type,
  typeElement,
  equation,
  parameter,
  scenario,
  metric,
  instance,
  portPlace,
  fusion,
  component,
  otherComponent,
];

/** The stored ID a short ID names: its own prefix, then a tail of its own. */
const storedIdOf = (short: string) =>
  `${short}0000-0000-4000-8000-${short.repeat(3)}`;

/**
 * A conversation that read a net holding one element per short ID. Their
 * kinds don't matter to resolution: a short ID names its element whatever it
 * is.
 */
const history = async (): Promise<FlueConversationSnapshot> =>
  ({
    messages: [
      {
        id: "a1",
        role: "assistant",
        purpose: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "read",
            toolName: "readNetStructure",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: {
                title: "Net",
                definition: {
                  places: shortIds.map((short) => ({
                    id: storedIdOf(short),
                    name: `Place${short}`,
                    colorId: null,
                    dynamicsEnabled: false,
                  })),
                  transitions: [],
                  types: [],
                  parameters: [],
                  differentialEquations: [],
                },
              },
              metadata: { documentRevision: { before: "r1" } },
            },
          },
        ],
      },
    ],
  }) as unknown as FlueConversationSnapshot;

const placeEndpoint = { kind: "place", placeId: place };
const portEndpoint = {
  kind: "componentPort",
  componentInstanceId: instance,
  portPlaceId: portPlace,
};

/** One call per arc endpoint form: the shorthand `placeId`, and each endpoint kind. */
const arcEndpointForms = (fields: Record<string, unknown>) => [
  { ...fields, placeId: place },
  { ...fields, endpoint: placeEndpoint },
  { ...fields, endpoint: portEndpoint },
];

const transitionFields = {
  name: "Ship",
  inputArcs: [
    { placeId: place, weight: 1, type: "standard" },
    { endpoint: placeEndpoint, weight: 1, type: "read" },
    { endpoint: portEndpoint, weight: 1, type: "inhibitor" },
  ],
  outputArcs: [
    { placeId: otherPlace, weight: 1 },
    { endpoint: placeEndpoint, weight: 1 },
    { endpoint: portEndpoint, weight: 1 },
  ],
  lambdaType: "predicate",
  lambdaCode: "return 1000 > 804;",
  transitionKernelCode: "",
  x: 0,
  y: 0,
};

const perPlaceState = {
  type: "per_place",
  content: { [place]: "1000" },
};

const adHocState = {
  type: "adhoc",
  content: {
    variables: [],
    netParameters: [
      { expression: "1", optimize: null, parameterId: parameter },
    ],
    places: {
      [place]: {
        kind: "uncoloured",
        count: { expression: "1", optimize: null },
      },
    },
  },
};

const experiment = {
  name: "Peak",
  scenarioId: scenario,
  scenarioParameterValues: {},
  runCount: 1,
  seed: 0,
  dt: 1,
  maxTime: 1,
  metricIds: [metric],
  execution: {
    mode: "optimize",
    objectiveMetricId: metric,
    direction: "minimize",
    steps: 1,
    runsPerStep: 1,
  },
};

/**
 * Calls written with a short ID in every reference position of each tool,
 * across the calls given for it. Created IDs and names are written as words
 * no assignment holds.
 */
const callsByTool: Record<string, readonly Record<string, unknown>[]> = {
  addPlace: [
    {
      id: "new-place",
      name: "Queue",
      colorId: type,
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: equation }],
      x: 0,
      y: 0,
      targetComponentId: targetComponent,
    },
  ],
  updatePlace: [
    {
      placeId: place,
      update: {
        colorId: type,
        dynamics: [{ differentialEquationId: equation }],
      },
      targetComponentId: targetComponent,
    },
  ],
  updatePlacePosition: [
    {
      placeId: place,
      position: { x: 0, y: 0 },
      targetComponentId: targetComponent,
    },
  ],
  removePlace: [{ placeId: place, targetComponentId: targetComponent }],
  addTransition: [
    {
      id: "new-transition",
      ...transitionFields,
      targetComponentId: targetComponent,
    },
  ],
  updateTransition: [
    {
      transitionId: transition,
      update: { name: "Ship" },
      targetComponentId: targetComponent,
    },
  ],
  updateTransitionPosition: [
    {
      transitionId: transition,
      position: { x: 0, y: 0 },
      targetComponentId: targetComponent,
    },
  ],
  removeTransition: [
    { transitionId: transition, targetComponentId: targetComponent },
  ],
  addArc: arcEndpointForms({
    transitionId: transition,
    arcDirection: "input",
    weight: 1,
    targetComponentId: targetComponent,
  }),
  removeArc: arcEndpointForms({
    transitionId: transition,
    arcDirection: "input",
    targetComponentId: targetComponent,
  }),
  updateArcWeight: arcEndpointForms({
    transitionId: transition,
    arcDirection: "input",
    weight: 2,
    targetComponentId: targetComponent,
  }),
  updateArcType: arcEndpointForms({
    transitionId: transition,
    type: "read",
    targetComponentId: targetComponent,
  }),
  updateArcPlace: [
    {
      transitionId: transition,
      arcDirection: "input",
      oldPlaceId: place,
      newEndpoint: portEndpoint,
      targetComponentId: targetComponent,
    },
    {
      transitionId: transition,
      arcDirection: "input",
      oldEndpoint: portEndpoint,
      newPlaceId: otherPlace,
    },
    {
      transitionId: transition,
      arcDirection: "input",
      oldEndpoint: placeEndpoint,
      newEndpoint: { kind: "place", placeId: otherPlace },
    },
  ],
  addType: [
    {
      id: "new-type",
      name: "Parcel",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ elementId: "new-element", name: "weight", type: "real" }],
      targetComponentId: targetComponent,
    },
  ],
  updateType: [
    {
      typeId: type,
      update: { name: "Crate" },
      targetComponentId: targetComponent,
    },
  ],
  removeType: [{ typeId: type, targetComponentId: targetComponent }],
  addTypeElement: [
    {
      typeId: type,
      element: { elementId: "new-element", name: "weight", type: "real" },
      targetComponentId: targetComponent,
    },
  ],
  updateTypeElement: [
    {
      typeId: type,
      elementId: typeElement,
      update: { name: "size" },
      targetComponentId: targetComponent,
    },
  ],
  removeTypeElement: [
    {
      typeId: type,
      elementId: typeElement,
      targetComponentId: targetComponent,
    },
  ],
  moveTypeElement: [
    {
      typeId: type,
      elementId: typeElement,
      toIndex: 0,
      targetComponentId: targetComponent,
    },
  ],
  addDifferentialEquation: [
    {
      id: "new-equation",
      name: "Decay",
      colorId: type,
      code: "",
      arity: 1,
      targetComponentId: targetComponent,
    },
  ],
  updateDifferentialEquation: [
    {
      equationId: equation,
      update: { colorId: type },
      targetComponentId: targetComponent,
    },
  ],
  removeDifferentialEquation: [
    { equationId: equation, targetComponentId: targetComponent },
  ],
  addParameter: [
    {
      id: "new-parameter",
      name: "Rate",
      variableName: "rate",
      type: "real",
      defaultValue: "1",
      targetComponentId: targetComponent,
    },
  ],
  updateParameter: [
    {
      parameterId: parameter,
      update: { name: "Rate" },
      targetComponentId: targetComponent,
    },
  ],
  removeParameter: [
    { parameterId: parameter, targetComponentId: targetComponent },
  ],
  addScenario: [perPlaceState, adHocState].map((initialState) => ({
    id: "new-scenario",
    name: "Peak",
    scenarioParameters: [],
    parameterOverrides: { [parameter]: "1" },
    initialState,
  })),
  updateScenario: [perPlaceState, adHocState].map((initialState) => ({
    scenarioId: scenario,
    update: { parameterOverrides: { [parameter]: "1" }, initialState },
  })),
  removeScenario: [{ scenarioId: scenario }],
  updateMetric: [{ metricId: metric, update: { name: "Wait" } }],
  removeMetric: [{ metricId: metric }],
  addComponent: [
    {
      id: "new-component",
      name: "Depot",
      implements: [component],
      places: [
        {
          id: "new-component-place",
          name: "Dock",
          colorId: type,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: equation }],
          x: 0,
          y: 0,
        },
      ],
      transitions: [{ id: "new-component-transition", ...transitionFields }],
      types: [
        {
          id: "new-component-type",
          name: "Crate",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [
            { elementId: "new-component-element", name: "size", type: "real" },
          ],
        },
      ],
      differentialEquations: [
        {
          id: "new-component-equation",
          name: "Decay",
          colorId: type,
          code: "",
          arity: 1,
        },
      ],
      parameters: [
        {
          id: "new-component-parameter",
          name: "Rate",
          variableName: "rate",
          type: "real",
          defaultValue: "1",
        },
      ],
      componentInstances: [
        {
          id: "new-component-instance",
          name: "Inner",
          component: { id: component },
          parameterValues: { [parameter]: "1" },
          implementation: { id: otherComponent },
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "new-component-fusion",
          name: "Shared",
          members: [placeEndpoint, portEndpoint],
        },
      ],
    },
  ],
  updateComponent: [
    { componentId: component, update: { implements: [otherComponent] } },
  ],
  removeComponent: [{ componentId: component }],
  addComponentInstance: [
    {
      id: "new-instance",
      name: "Inst",
      component: { id: component },
      parameterValues: { [parameter]: "1" },
      implementation: { id: otherComponent },
      x: 0,
      y: 0,
      targetComponentId: targetComponent,
    },
  ],
  updateComponentInstance: [
    {
      instanceId: instance,
      update: {
        component: { id: component },
        parameterValues: { [parameter]: "1" },
        implementation: { id: otherComponent },
      },
      targetComponentId: targetComponent,
    },
  ],
  updateComponentInstancePosition: [
    {
      instanceId: instance,
      position: { x: 0, y: 0 },
      targetComponentId: targetComponent,
    },
  ],
  removeComponentInstance: [
    { instanceId: instance, targetComponentId: targetComponent },
  ],
  addFusion: [
    {
      id: "new-fusion",
      members: [placeEndpoint, portEndpoint],
      targetComponentId: targetComponent,
    },
  ],
  updateFusion: [
    {
      fusionId: fusion,
      update: { name: "Shared" },
      targetComponentId: targetComponent,
    },
  ],
  removeFusion: [{ fusionId: fusion, targetComponentId: targetComponent }],
  addFusionMember: [placeEndpoint, portEndpoint].map((member) => ({
    fusionId: fusion,
    member,
    targetComponentId: targetComponent,
  })),
  removeFusionMember: [placeEndpoint, portEndpoint].map((member) => ({
    fusionId: fusion,
    member,
    targetComponentId: targetComponent,
  })),
  replaceFusionMember: [
    {
      fusionId: fusion,
      member: placeEndpoint,
      replacement: portEndpoint,
      targetComponentId: targetComponent,
    },
    { fusionId: fusion, member: portEndpoint, replacement: placeEndpoint },
  ],
  setImplementation: [
    { interfaceId: component, implementationId: otherComponent },
  ],
  deleteItemsByIds: [
    {
      items: [
        { type: "place", id: place },
        {
          type: "arc",
          id: generateArcId({
            inputId: getArcEndpointKey({ kind: "place", placeId: otherPlace }),
            outputId: transition,
          }),
        },
      ],
      targetComponentId: targetComponent,
    },
  ],
  commitNodePositions: [
    {
      commits: [{ id: place, itemType: "place", position: { x: 0, y: 0 } }],
      targetComponentId: targetComponent,
    },
  ],
  createExperiment: [experiment],
  [brunchTools.draftPetrinautExperiment]: [
    {
      experiment,
      declarations: [{ subject: "maxTime", statement: "One minute." }],
      unsupported: [
        {
          condition: "At most 1000 waiting.",
          reason: "No constraints.",
          reportedByMetricId: metric,
        },
      ],
    },
  ],
};

/** Every short ID a value holds, in a string or as a key. */
const shortIdsIn = (value: unknown): Set<string> => {
  const found = new Set<string>();
  const visit = (item: unknown) => {
    if (typeof item === "string") {
      for (const short of shortIds) if (item.includes(short)) found.add(short);
    } else if (Array.isArray(item)) item.forEach(visit);
    else if (typeof item === "object" && item !== null)
      for (const [key, each] of Object.entries(item)) {
        visit(key);
        visit(each);
      }
  };
  visit(value);
  return found;
};

/**
 * The positions of a value that hold a short ID, in the form
 * `elementIdPositionsOf` writes them: a key that is a short ID is a record
 * key, `{key}`, and its value is at `{}`.
 */
const shortIdPathsIn = (value: unknown, path = ""): string[] => {
  if (typeof value === "string")
    return shortIds.some((short) => value.includes(short)) ? [path] : [];
  if (Array.isArray(value))
    return value.flatMap((item: unknown) => shortIdPathsIn(item, `${path}[]`));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    shortIds.includes(key)
      ? [`${path}{key}`].concat(shortIdPathsIn(item, `${path}{}`))
      : shortIdPathsIn(item, path === "" ? key : `${path}.${key}`),
  );
};

/** A value with every short ID it holds, in a string or as a key, replaced by its stored ID. */
const withStoredIds = (value: unknown): unknown =>
  JSON.parse(
    shortIds.reduce(
      (text, short) => text.replaceAll(short, storedIdOf(short)),
      JSON.stringify(value),
    ),
  );

describe("every tool's element references, written as short IDs", () => {
  test("are written by the calls below in every reference position of every tool", () => {
    for (const toolName of [
      ...Object.keys(petrinautAiTools),
      brunchTools.draftPetrinautExperiment,
    ]) {
      const references = elementIdPositionsOf(toolName)
        .filter(({ role }) => role === "reference")
        .map(({ path }) => path);
      const written = new Set(
        (callsByTool[toolName] ?? []).flatMap((call) => shortIdPathsIn(call)),
      );
      expect({
        toolName,
        unwritten: references.filter((path) => !written.has(path)),
      }).toEqual({ toolName, unwritten: [] });
    }
  });

  test.each(
    Object.entries(callsByTool).flatMap(([toolName, calls]) =>
      calls.map((call, index) => ({ toolName, index, call })),
    ),
  )(
    "$toolName (call $index) is issued with stored IDs, and records each pair it resolved",
    async ({ toolName, call }) => {
      const { input, resolvedElementIds } = await resolveShortIdCall({
        toolName,
        data: call,
        history,
      });
      expect(input).toEqual(withStoredIds(call));
      expect(resolvedElementIds).toEqual(
        Object.fromEntries(
          [...shortIdsIn(call)].map((short) => [short, storedIdOf(short)]),
        ),
      );
    },
  );
});
