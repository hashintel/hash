import { describe, expect, test } from "vitest";

import { checkComposition } from "./check-composition";
import { flattenComponentInstancesForSimulation } from "./flatten-component-instances";
import {
  extractGroupAsComponent,
  planGroupExtraction,
} from "./group-to-component";

import type { Place, SDCPN, Transition } from "../types/sdcpn";

const place = (id: string, groupId?: string): Place => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

const transition = (
  id: string,
  inputs: string[],
  outputs: string[],
  groupId?: string,
): Transition => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  inputArcs: inputs.map((placeId) => ({
    placeId,
    weight: 1,
    type: "standard",
  })),
  outputArcs: outputs.map((placeId) => ({ placeId, weight: 1 })),
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...(groupId === undefined ? {} : { groupId }),
});

/**
 * supply ─▶ load ─▶ buffer ─▶ unload ─▶ stock
 *
 * The group `station` holds load, buffer and unload: it is bordered by its
 * transitions, and the places around it are supply and stock. The group
 * `bench` inside it holds buffer alone.
 */
const line = (): SDCPN => ({
  places: [place("supply"), place("buffer", "bench"), place("stock")],
  transitions: [
    transition("load", ["supply"], ["buffer"], "station"),
    transition("unload", ["buffer"], ["stock"], "station"),
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  groups: [
    { id: "station", name: "Station 1" },
    { id: "bench", name: "Bench", groupId: "station" },
  ],
});

let nextId = 0;
const newId = () => {
  nextId += 1;
  return `new-${nextId}`;
};

/**
 * What a document simulates, whatever the ids: its flat places by name, and
 * for each flat transition the names of the places it takes from and puts
 * into, with the id of each so that shared places can be told apart.
 */
const flatOf = (sdcpn: SDCPN) => {
  const flat = flattenComponentInstancesForSimulation({
    sdcpn,
    initialMarking: {},
    rootParameterValues: {},
    parametersEnabled: true,
  }).sdcpn;
  const nameOf = new Map(flat.places.map(({ id, name }) => [id, name]));
  return {
    places: flat.places.map(({ name }) => name).toSorted(),
    transitions: flat.transitions
      .map(({ name, inputArcs, outputArcs }) => ({
        name,
        inputs: inputArcs.map(({ placeId }) => nameOf.get(placeId!)),
        outputs: outputArcs.map(({ placeId }) => nameOf.get(placeId!)),
      }))
      .toSorted((left, right) => left.name.localeCompare(right.name)),
    flat,
  };
};

const errorsOf = (problems: { severity: string; message: string }[]) =>
  problems
    .filter(({ severity }) => severity === "error")
    .map(({ message }) => message);

describe("planGroupExtraction", () => {
  test("tells the places around the group from the places it exposes", () => {
    const sdcpn = line();

    const around = planGroupExtraction(sdcpn, "station")!;
    expect(around.sharedPlaces.map(({ id }) => id)).toEqual([
      "supply",
      "stock",
    ]);
    expect(around.exposedPlaces).toEqual([]);
    expect([...around.nestedGroupIds]).toEqual(["bench"]);
    expect(around.problems).toEqual([]);

    const exposing = planGroupExtraction(sdcpn, "bench")!;
    expect(exposing.sharedPlaces).toEqual([]);
    expect(exposing.exposedPlaces.map(({ id }) => id)).toEqual(["buffer"]);
    expect(errorsOf(exposing.problems)).toEqual([]);

    expect(planGroupExtraction(sdcpn, "nope")).toBeNull();
  });

  test("refuses several copies of a group that a transition outside it reaches into", () => {
    const { problems } = planGroupExtraction(line(), "bench", { copies: 3 })!;

    expect(errorsOf(problems)).toEqual([
      expect.stringContaining(
        "Transition Load, outside the group, is connected to place Buffer inside it",
      ),
      expect.stringContaining("Transition Unload, outside the group"),
    ]);
    expect(
      errorsOf(planGroupExtraction(line(), "bench", { copies: 0 })!.problems),
    ).toEqual(["The number of copies is a whole number, 1 or more."]);
  });

  test("refuses a port of the net, a fusion across the frame and an arc to a port across it", () => {
    const sdcpn = line();
    sdcpn.places[1]!.isPort = true;
    sdcpn.componentInstances = [
      {
        id: "tank",
        name: "Tank",
        component: { id: "tank-component" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ];
    sdcpn.fusions = [
      {
        id: "pipe",
        name: "Pipe",
        members: [
          { kind: "place", placeId: "buffer" },
          {
            kind: "componentPort",
            componentInstanceId: "tank",
            portPlaceId: "in",
          },
        ],
      },
    ];
    sdcpn.transitions[0]!.outputArcs.push({
      endpoint: {
        kind: "componentPort",
        componentInstanceId: "tank",
        portPlaceId: "in",
      },
      weight: 1,
    });

    expect(errorsOf(planGroupExtraction(sdcpn, "station")!.problems)).toEqual([
      expect.stringContaining(
        "Transition Load is connected to a port of instance Tank, which is outside the group",
      ),
      expect.stringContaining(
        "Place Buffer is a port of the component it is in",
      ),
      expect.stringContaining("Fusion Pipe joins what is in the group"),
    ]);
  });

  test("warns of what a component cannot keep: markings, metrics and scenario overrides", () => {
    const sdcpn: SDCPN = {
      ...line(),
      parameters: [
        {
          id: "rate",
          name: "Rate",
          variableName: "rate",
          type: "real",
          defaultValue: "1",
        },
      ],
      scenarios: [
        {
          id: "full",
          name: "Full",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: { buffer: "3" } },
        },
      ],
      metrics: [
        {
          id: "wip",
          name: "WIP",
          code: "return state.places.Buffer.count;",
        },
      ],
    };

    const { problems } = planGroupExtraction(sdcpn, "station", {
      scenarios: sdcpn.scenarios,
      metrics: sdcpn.metrics,
    })!;

    expect(errorsOf(problems)).toEqual([]);
    expect(problems.map(({ message }) => message)).toEqual([
      expect.stringContaining("Scenario Full sets the initial state of Buffer"),
      expect.stringContaining("Metric WIP names Buffer"),
      expect.stringContaining("takes its own copy of this net's parameters"),
    ]);
  });
});

describe("extractGroupAsComponent", () => {
  test("makes a component of the group, with a port for each place around it", () => {
    const sdcpn = line();

    const { componentId, instanceIds } = extractGroupAsComponent(sdcpn, sdcpn, {
      groupId: "station",
      newId,
    });

    const [component] = sdcpn.components!;
    expect(component).toMatchObject({ id: componentId, name: "Station 1" });
    expect(
      component!.places.map(({ name, isPort }) => [name, isPort ?? false]),
    ).toEqual([
      ["Buffer", false],
      ["Supply", true],
      ["Stock", true],
    ]);
    // The group nested in it went with it, to the top level of the component.
    expect(component!.groups).toEqual([{ id: "bench", name: "Bench" }]);
    expect(component!.places[0]!.groupId).toBe("bench");

    // The net keeps the places around the group, fused with the instance.
    expect(sdcpn.places.map(({ id }) => id)).toEqual(["supply", "stock"]);
    expect(sdcpn.transitions).toEqual([]);
    expect(sdcpn.groups).toBeUndefined();
    expect(sdcpn.componentInstances).toEqual([
      expect.objectContaining({
        id: instanceIds[0],
        name: "Station1",
        component: { id: componentId },
      }),
    ]);
    expect(
      sdcpn.fusions!.map(({ name, members }) => [name, members.length]),
    ).toEqual([
      ["Supply", 2],
      ["Stock", 2],
    ]);
    expect(errorsOf(checkComposition(sdcpn))).toEqual([]);
  });

  test("leaves what the document simulates as it was, with one copy", () => {
    const before = flatOf(line());
    const sdcpn = line();

    extractGroupAsComponent(sdcpn, sdcpn, { groupId: "station", newId });

    const after = flatOf(sdcpn);
    expect(after.places).toEqual(before.places);
    expect(after.transitions).toEqual(before.transitions);
  });

  test("gives each of several copies its own nodes, and the places around the group to all", () => {
    const sdcpn = line();

    const { instanceIds } = extractGroupAsComponent(sdcpn, sdcpn, {
      groupId: "station",
      copies: 3,
      newId,
    });

    expect(sdcpn.componentInstances!.map(({ name }) => name)).toEqual([
      "Station1",
      "Station2",
      "Station3",
    ]);
    expect(instanceIds).toHaveLength(3);
    expect(sdcpn.fusions!.map(({ members }) => members.length)).toEqual([4, 4]);
    expect(errorsOf(checkComposition(sdcpn))).toEqual([]);

    const { places, transitions, flat } = flatOf(sdcpn);
    expect(places).toEqual(["Buffer", "Buffer", "Buffer", "Stock", "Supply"]);
    expect(transitions.map(({ name }) => name)).toEqual([
      "Load",
      "Load",
      "Load",
      "Unload",
      "Unload",
      "Unload",
    ]);
    // Every copy loads from the one Supply, into a Buffer of its own.
    const loads = flat.transitions.filter(({ name }) => name === "Load");
    expect(
      new Set(loads.map(({ inputArcs }) => inputArcs[0]!.placeId)).size,
    ).toBe(1);
    expect(
      new Set(loads.map(({ outputArcs }) => outputArcs[0]!.placeId)).size,
    ).toBe(3);
    const unloads = flat.transitions.filter(({ name }) => name === "Unload");
    expect(
      new Set(unloads.map(({ outputArcs }) => outputArcs[0]!.placeId)).size,
    ).toBe(1);
  });

  test("makes a port of a place that a transition outside the group reaches", () => {
    const before = flatOf(line());
    const sdcpn = line();

    const { instanceIds } = extractGroupAsComponent(sdcpn, sdcpn, {
      groupId: "bench",
      newId,
    });

    expect(sdcpn.components![0]!.places).toEqual([
      expect.objectContaining({ id: "buffer", isPort: true }),
    ]);
    expect(sdcpn.transitions[0]!.outputArcs).toEqual([
      {
        weight: 1,
        endpoint: {
          kind: "componentPort",
          componentInstanceId: instanceIds[0],
          portPlaceId: "buffer",
        },
      },
    ]);
    // The instance takes the place of the group, inside the group around it.
    expect(sdcpn.componentInstances![0]!.groupId).toBe("station");
    expect(sdcpn.groups).toEqual([{ id: "station", name: "Station 1" }]);
    expect(flatOf(sdcpn).transitions).toEqual(before.transitions);
  });

  test("refuses a plan with an error, and leaves the document as it was", () => {
    const sdcpn = line();

    expect(() =>
      extractGroupAsComponent(sdcpn, sdcpn, { groupId: "bench", copies: 2 }),
    ).toThrow(
      "With several copies it would act on Buffer in every copy at once",
    );
    expect(() =>
      extractGroupAsComponent(sdcpn, sdcpn, { groupId: "nope" }),
    ).toThrow("Group ID `nope` does not exist");
    expect(sdcpn).toEqual(line());
  });
});
