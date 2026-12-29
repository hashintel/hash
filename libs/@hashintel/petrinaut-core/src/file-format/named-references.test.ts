import { describe, expect, it } from "vitest";

import {
  canonicalizePetrinautIds,
  scenarioParameterIdFromName,
  toPetrinautId,
} from "../document/petrinaut-id";
import { readNamedReferences, writeNamedReferences } from "./named-references";

import type { SDCPN } from "../types/sdcpn";

const value = (expression: string) => ({ expression, optimize: null });

/**
 * A document that holds an id in every position a document can: each id
 * starts with `id-`, so none can be taken for a name.
 */
const net = (): SDCPN => ({
  types: [
    {
      id: "id-colour",
      name: "Colour",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: "id-weight", name: "weight", type: "real" }],
    },
  ],
  differentialEquations: [
    {
      id: "id-decay",
      name: "Decay",
      colorId: "id-colour",
      code: "return { weight: 0 };",
      arity: 1,
    },
    { id: "id-idle", name: "Idle", colorId: null, code: "", arity: 1 },
  ],
  parameters: [
    { id: "id-rate", name: "rate", type: "real", defaultValue: "1" },
  ],
  places: [
    {
      id: "id-waiting",
      name: "Waiting",
      colorId: "id-colour",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "id-decay" }],
      x: 0,
      y: 0,
    },
    {
      id: "id-done",
      name: "Done",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "id-serve",
      name: "Serve",
      inputArcs: [{ placeId: "id-waiting", weight: 1, type: "standard" }],
      outputArcs: [
        { endpoint: { kind: "place", placeId: "id-done" }, weight: 1 },
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: "id-unit",
            portPlaceId: "id-port",
          },
          weight: 1,
        },
      ],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  components: [
    {
      id: "id-stage",
      name: "Stage",
      interface: true,
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
    {
      id: "id-machine",
      name: "Machine",
      implements: ["id-stage"],
      types: [],
      differentialEquations: [],
      transitions: [],
      places: [
        {
          id: "id-port",
          name: "Done",
          colorId: null,
          dynamicsEnabled: false,
          isPort: true,
          x: 0,
          y: 0,
        },
      ],
      parameters: [
        { id: "id-speed", name: "speed", type: "real", defaultValue: "1" },
      ],
    },
  ],
  implementations: [
    { interface: { id: "id-stage" }, component: { id: "id-machine" } },
  ],
  componentInstances: [
    {
      id: "id-unit",
      name: "Unit",
      component: { id: "id-machine" },
      implementation: { id: "id-machine" },
      parameterValues: { "id-speed": "2" },
      x: 0,
      y: 0,
    },
  ],
  fusions: [
    {
      id: "id-belt",
      members: [
        { kind: "place", placeId: "id-done" },
        {
          kind: "componentPort",
          componentInstanceId: "id-unit",
          portPlaceId: "id-port",
        },
      ],
    },
  ],
  scenarios: [
    {
      id: "id-baseline",
      name: "Baseline",
      scenarioParameters: [
        { id: "id-load", name: "load", type: "real", default: 1 },
      ],
      parameterOverrides: { "id-rate": "scenario.load" },
      initialState: { type: "per_place", content: { "id-done": "3" } },
    },
    {
      id: "id-form",
      name: "Form",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "adhoc",
        content: {
          variables: [],
          netParameters: [{ ...value("1"), parameterId: "id-rate" }],
          places: {
            "id-waiting": {
              kind: "coloured",
              variables: [],
              rows: [],
              sharedColumns: { weight: value("1") },
            },
          },
        },
      },
    },
  ],
  metrics: [{ id: "id-throughput", name: "Throughput", code: "return 1;" }],
});

const idOf = (scope: string, kind: string, name: string) =>
  toPetrinautId(`entity:${scope}/${kind}/${name}`);

/** What is read back from the file `writeNamedReferences` writes for `sdcpn`. */
const throughFile = (sdcpn: SDCPN) => {
  const file = JSON.parse(
    JSON.stringify(writeNamedReferences(sdcpn)),
  ) as unknown;
  return readNamedReferences(file as SDCPN);
};

/** What is read from the data of a file a person wrote. */
const read = (file: unknown) => readNamedReferences(file as SDCPN);

describe("writeNamedReferences", () => {
  it("leaves no id of the document in the file", () => {
    const written = JSON.stringify(writeNamedReferences(net()));

    expect(written).not.toContain("id-");
    expect(written).not.toMatch(/"id":/);
  });

  it("names the place of an arc, the type of a place and the equation of its dynamics", () => {
    const written = writeNamedReferences(net());

    expect(written.places).toEqual([
      {
        name: "Waiting",
        type: "Colour",
        dynamicsEnabled: true,
        dynamics: [{ equation: "Decay" }],
        x: 0,
        y: 0,
      },
      { name: "Done", dynamicsEnabled: false, x: 0, y: 0 },
    ]);
    expect(written.transitions).toMatchObject([
      {
        name: "Serve",
        inputArcs: [{ place: "Waiting", weight: 1, type: "standard" }],
        outputArcs: [
          { endpoint: { kind: "place", place: "Done" }, weight: 1 },
          {
            endpoint: { kind: "componentPort", instance: "Unit", port: "Done" },
            weight: 1,
          },
        ],
      },
    ]);
    expect(written.differentialEquations).toMatchObject([
      { name: "Decay", type: "Colour" },
      { name: "Idle" },
    ]);
    expect(written.differentialEquations).not.toHaveProperty([1, "type"]);
  });

  it("writes the name of an object first and its title beside it", () => {
    const [waiting] = net().places;
    const written = writeNamedReferences({
      ...net(),
      places: [{ ...waiting!, title: "Waiting line" }],
    });

    expect(Object.keys((written.places as object[])[0]!).slice(0, 3)).toEqual([
      "name",
      "title",
      "type",
    ]);
  });

  it("names a component where an instance, an interface or a binding refers to one", () => {
    const written = writeNamedReferences(net());

    expect(written.componentInstances).toEqual([
      {
        name: "Unit",
        component: "Machine",
        implementation: "Machine",
        parameterValues: { speed: "2" },
        x: 0,
        y: 0,
      },
    ]);
    expect(written.implementations).toEqual([
      { interface: "Stage", component: "Machine" },
    ]);
    expect(written.components).toMatchObject([
      { name: "Stage" },
      { name: "Machine", implements: ["Stage"] },
    ]);
    expect(written.fusions).toEqual([
      {
        members: [
          { kind: "place", place: "Done" },
          { kind: "componentPort", instance: "Unit", port: "Done" },
        ],
      },
    ]);
  });

  it("keys what a scenario holds for a place or a parameter by its name", () => {
    const written = writeNamedReferences(net());

    expect(written.scenarios).toMatchObject([
      {
        name: "Baseline",
        scenarioParameters: [{ name: "load", type: "real", default: 1 }],
        parameterOverrides: { rate: "scenario.load" },
        initialState: { type: "per_place", content: { Done: "3" } },
      },
      {
        name: "Form",
        initialState: {
          content: {
            netParameters: [{ ...value("1"), parameter: "rate" }],
            places: { Waiting: { kind: "coloured" } },
          },
        },
      },
    ]);
  });

  it("keeps what a library names by id, and what an instance of its component holds", () => {
    const scale = { from: "@hashintel/logistics", id: "scale" };
    const importing: SDCPN = {
      ...net(),
      imports: [{ id: "@hashintel/logistics" }],
      componentInstances: [
        {
          id: "id-scale",
          name: "ScaleA",
          component: scale,
          implementation: { from: "@hashintel/logistics", id: "belt" },
          parameterValues: { tare: "2" },
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "id-feed",
          members: [
            { kind: "place", placeId: "id-done" },
            {
              kind: "componentPort",
              componentInstanceId: "id-scale",
              portPlaceId: "in",
            },
          ],
        },
      ],
      implementations: [{ interface: scale, component: scale }],
    };

    const written = writeNamedReferences(importing);

    expect(written.componentInstances).toMatchObject([
      {
        name: "ScaleA",
        component: scale,
        implementation: { from: "@hashintel/logistics", id: "belt" },
        parameterValues: { tare: "2" },
      },
    ]);
    expect(written.fusions).toEqual([
      {
        members: [
          { kind: "place", place: "Done" },
          { kind: "componentPort", instance: "ScaleA", portPlaceId: "in" },
        ],
      },
    ]);
    expect(written.implementations).toEqual([
      { interface: scale, component: scale },
    ]);
    expect(throughFile(importing).unresolved).toEqual([]);
    expect(throughFile(importing).document.fusions?.[0]?.members[1]).toEqual({
      kind: "componentPort",
      componentInstanceId: idOf("", "componentInstance", "ScaleA"),
      portPlaceId: "in",
    });
  });
});

describe("readNamedReferences", () => {
  it("gives each object an id, and each reference the id of what it names", () => {
    const { document, unresolved } = throughFile(net());

    expect(unresolved).toEqual([]);
    // The walk that converts every id and reference of a document finds
    // nothing to convert: no position still holds a name. It expects the
    // `colorId` the schemas fill in where a file names no type.
    const untyped = <Item extends object>(item: Item) => ({
      colorId: null,
      ...item,
    });
    const filled: SDCPN = {
      ...document,
      places: document.places.map(untyped),
      differentialEquations: document.differentialEquations.map(untyped),
      components: document.components?.map((component) => ({
        ...component,
        places: component.places.map(untyped),
      })),
    };
    expect(canonicalizePetrinautIds(filled)).toBe(filled);
    expect(document.places).toMatchObject([
      {
        id: idOf("", "place", "Waiting"),
        colorId: idOf("", "type", "Colour"),
        dynamics: [
          { differentialEquationId: idOf("", "differentialEquation", "Decay") },
        ],
      },
      { id: idOf("", "place", "Done") },
    ]);
    expect(document.transitions[0]).toMatchObject({
      id: idOf("", "transition", "Serve"),
      inputArcs: [{ placeId: idOf("", "place", "Waiting") }],
      outputArcs: [
        { endpoint: { kind: "place", placeId: idOf("", "place", "Done") } },
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: idOf("", "componentInstance", "Unit"),
            portPlaceId: idOf("Machine", "place", "Done"),
          },
        },
      ],
    });
    expect(document.scenarios).toMatchObject([
      {
        id: idOf("", "scenario", "Baseline"),
        parameterOverrides: {
          [idOf("", "parameter", "rate")]: "scenario.load",
        },
        initialState: { content: { [idOf("", "place", "Done")]: "3" } },
      },
      {
        initialState: {
          content: {
            netParameters: [{ parameterId: idOf("", "parameter", "rate") }],
            places: { [idOf("", "place", "Waiting")]: { kind: "coloured" } },
          },
        },
      },
    ]);
  });

  it("finds a port in the net of the component, where the net of the instance has a place of that name", () => {
    const { document } = throughFile(net());
    const [, machine] = document.components ?? [];

    expect(machine?.places[0]?.id).toBe(idOf("Machine", "place", "Done"));
    expect(machine?.places[0]?.id).not.toBe(document.places[1]?.id);
    expect(document.fusions?.[0]?.members).toEqual([
      { kind: "place", placeId: idOf("", "place", "Done") },
      {
        kind: "componentPort",
        componentInstanceId: idOf("", "componentInstance", "Unit"),
        portPlaceId: idOf("Machine", "place", "Done"),
      },
    ]);
    expect(document.componentInstances?.[0]).toMatchObject({
      component: { id: toPetrinautId("component:Machine") },
      implementation: { id: toPetrinautId("component:Machine") },
      parameterValues: { [idOf("Machine", "parameter", "speed")]: "2" },
    });
    expect(machine?.implements).toEqual([toPetrinautId("component:Stage")]);
    expect(document.implementations).toEqual([
      {
        interface: { id: toPetrinautId("component:Stage") },
        component: { id: toPetrinautId("component:Machine") },
      },
    ]);
  });

  it("gives the same ids each time a file is read, and the same file when written again", () => {
    const first = throughFile(net()).document;

    expect(throughFile(net()).document).toEqual(first);
    expect(writeNamedReferences(first)).toEqual(writeNamedReferences(net()));
  });

  it("gives a scenario parameter the id its name gives in any document", () => {
    const { document } = throughFile(net());

    expect(document.scenarios?.[0]?.scenarioParameters[0]?.id).toBe(
      scenarioParameterIdFromName("load"),
    );
  });

  it("leaves a file that gives every object an id as it is", () => {
    expect(readNamedReferences(net())).toEqual({
      document: net(),
      unresolved: [],
    });
  });

  it("keeps the id of an object that has one, beside objects that have none", () => {
    const { document, unresolved } = read({
      places: [{ id: "p1", name: "Waiting" }, { name: "Done" }],
      transitions: [
        {
          name: "Serve",
          inputArcs: [{ place: "p1" }, { placeId: "Done" }],
          outputArcs: [{ place: "Done" }, { place: "Waiting" }],
        },
      ],
    });

    expect(unresolved).toEqual([]);
    expect(document.places).toEqual([
      { id: "p1", name: "Waiting" },
      { id: idOf("", "place", "Done"), name: "Done" },
    ]);
    expect(document.transitions[0]).toMatchObject({
      inputArcs: [{ placeId: "p1" }, { placeId: idOf("", "place", "Done") }],
      outputArcs: [{ placeId: idOf("", "place", "Done") }, { placeId: "p1" }],
    });
  });

  it("gives two objects of one name two ids, and the first the references", () => {
    const { document } = read({
      places: [{ name: "Queue" }, { name: "Queue" }],
      transitions: [
        { name: "Serve", inputArcs: [{ place: "Queue" }], outputArcs: [] },
      ],
      metrics: [{ name: "Queue", code: "return 1;" }],
      constraints: [{ name: "ShortQueue", expression: "Queue <= 10" }],
    });

    const [first, second] = document.places;
    expect(first?.id).toBe(idOf("", "place", "Queue"));
    expect(second?.id).toBe(toPetrinautId("entity:/place/Queue#2"));
    expect(document.metrics?.[0]?.id).toBe(idOf("", "metric", "Queue"));
    expect(document.constraints?.[0]?.id).toBe(
      idOf("", "constraint", "ShortQueue"),
    );
    expect(document.transitions[0]?.inputArcs[0]).toEqual({
      placeId: first?.id,
    });
  });

  it("finds the place an arc names, where a constraint without an id has the name of a place with one", () => {
    const { document, unresolved } = read({
      places: [{ id: "p", name: "Queue" }],
      transitions: [
        { name: "Serve", inputArcs: [{ place: "Queue" }], outputArcs: [] },
      ],
      constraints: [{ name: "Queue", expression: "Queue <= 10" }],
    });

    expect(unresolved).toEqual([]);
    expect(document.transitions[0]?.inputArcs[0]).toEqual({ placeId: "p" });
    expect(document.constraints?.[0]?.id).toBe(idOf("", "constraint", "Queue"));
  });

  it("finds the place an arc names, where a visualizer without an id has the name of a place with one", () => {
    const { document, unresolved } = read({
      places: [{ id: "p", name: "Queue" }],
      transitions: [
        { name: "Serve", inputArcs: [{ place: "Queue" }], outputArcs: [] },
      ],
      visualizers: [{ name: "Queue", code: "" }],
    });

    expect(unresolved).toEqual([]);
    expect(document.transitions[0]?.inputArcs[0]).toEqual({ placeId: "p" });
    expect(document.visualizers?.[0]?.id).toBe(idOf("", "visualizer", "Queue"));
  });

  it("lists a name that is the name of nothing, as the file writes the reference", () => {
    const { unresolved } = read({
      places: [{ name: "Waiting", type: "Colur" }],
      transitions: [
        {
          name: "Serve",
          inputArcs: [{ place: "Waitin" }],
          outputArcs: [
            {
              endpoint: { kind: "componentPort", instance: "Unit", port: "In" },
            },
          ],
        },
      ],
      componentInstances: [{ name: "Unit", component: "Machin" }],
    });

    expect(unresolved).toEqual([
      "type: Colur",
      "place: Waitin",
      "component: Machin",
    ]);
  });

  it("finds the port of an instance written with an id and referred to by its name", () => {
    const written = writeNamedReferences(net());
    const instanceId = toPetrinautId("an id a person gave the instance");
    const { document, unresolved } = read({
      ...written,
      componentInstances: (
        written.componentInstances as Record<string, unknown>[]
      ).map((instance) => ({ id: instanceId, ...instance })),
    });

    expect(unresolved).toEqual([]);
    expect(document.fusions?.[0]?.members[1]).toEqual({
      kind: "componentPort",
      componentInstanceId: instanceId,
      portPlaceId: idOf("Machine", "place", "Done"),
    });
  });

  it("gives a fusion the same id whenever its members name the same objects", () => {
    const first = throughFile(net()).document.fusions?.[0]?.id;

    expect(first).toBeDefined();
    expect(throughFile(net()).document.fusions?.[0]?.id).toBe(first);
  });

  it("reads members that are no list of members without writing them out", () => {
    // What a YAML file with aliases gives: thirty doublings of one list,
    // which no schema has refused yet. Written out it is a billion items.
    let members: unknown[] = [0, 0];
    for (let doubling = 0; doubling < 30; doubling++) {
      members = [members, members];
    }
    const file = { ...writeNamedReferences(net()), fusions: [{ members }] };

    const fusion = read(file).document.fusions?.[0];

    // Only what costs nothing to compare: a failure would print the list.
    expect(typeof fusion?.id).toBe("string");
    expect(fusion?.members.length).toBe(2);
  });

  it("returns what is not a document as it is", () => {
    expect(readNamedReferences("places: [")).toEqual({
      document: "places: [",
      unresolved: [],
    });
    expect(readNamedReferences(null).document).toBeNull();
  });
});
