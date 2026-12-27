import { describe, expect, test } from "vitest";

import {
  checkEntityNames,
  netEntityNames,
  takenEntityNames,
  validateEntityNameAt,
} from "./check-entity-names";

import type { Component, SDCPN } from "../types/sdcpn";

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  dynamics: [],
  x: 0,
  y: 0,
});

const transition = (id: string, name: string) => ({
  id,
  name,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate" as const,
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

const emptyNet = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const component = (overrides: Partial<Component>): Component => ({
  ...emptyNet,
  id: "component-stage",
  name: "Stage",
  ...overrides,
});

const net = (overrides: Partial<SDCPN>): SDCPN => ({
  ...emptyNet,
  ...overrides,
});

const customer = {
  id: "type-customer",
  name: "Customer",
  iconSlug: "circle",
  displayColor: "#1E90FF",
  elements: [
    { id: "element-age", name: "age", type: "real" as const },
    { id: "element-tier", name: "tier", type: "integer" as const },
  ],
};

describe("checkEntityNames", () => {
  test("a net whose names differ has no problem", () => {
    expect(
      checkEntityNames(
        net({
          places: [place("p1", "Queue"), place("p2", "Served")],
          transitions: [transition("t1", "Serve")],
          types: [customer],
        }),
      ),
    ).toEqual([]);
  });

  test("two entities of one net with one name are one problem each, whatever their kind", () => {
    const problems = checkEntityNames(
      net({
        places: [place("p1", "Serve")],
        transitions: [transition("t1", "Serve")],
      }),
    );
    expect(problems).toEqual([
      {
        kind: "entityName",
        reason: "duplicate",
        entityKind: "place",
        componentId: null,
        id: "p1",
        name: "Serve",
        severity: "error",
        message:
          "Place `Serve` shares its name with another transition of the net. Every name is unique there.",
      },
      {
        kind: "entityName",
        reason: "duplicate",
        entityKind: "transition",
        componentId: null,
        id: "t1",
        name: "Serve",
        severity: "error",
        message:
          "Transition `Serve` shares its name with another place of the net. Every name is unique there.",
      },
    ]);
  });

  test("a metric and a scenario share the namespace of the root net", () => {
    const problems = checkEntityNames(
      net({
        places: [place("p1", "Infected")],
        metrics: [{ id: "m1", name: "Infected", code: "return 0;" }],
      }),
    );
    expect(
      problems.map(({ entityKind, reason }) => [entityKind, reason]),
    ).toEqual([
      ["place", "duplicate"],
      ["metric", "duplicate"],
    ]);
  });

  test("a constraint shares the namespace of the root net too", () => {
    const problems = checkEntityNames(
      net({
        places: [place("p1", "Infected")],
        constraints: [
          { id: "c1", name: "Infected", expression: "Infected < 5" },
        ],
      }),
    );
    expect(
      problems.map(({ entityKind, reason }) => [entityKind, reason]),
    ).toEqual([
      ["place", "duplicate"],
      ["constraint", "duplicate"],
    ]);
  });

  test("the net of a component is a namespace of its own", () => {
    const stage = component({ places: [place("p2", "Queue")] });
    expect(
      checkEntityNames(
        net({ places: [place("p1", "Queue")], components: [stage] }),
      ),
    ).toEqual([]);

    const [first] = checkEntityNames(
      net({
        components: [
          component({
            places: [place("p2", "Queue"), place("p3", "Queue")],
          }),
        ],
      }),
    );
    expect(first).toMatchObject({
      componentId: "component-stage",
      id: "p2",
      message:
        "Place `Queue` shares its name with another place of component Stage. Every name is unique there.",
    });
  });

  test("the attributes of a token type, the parameters of a scenario and the components are namespaces of their own", () => {
    const problems = checkEntityNames(
      net({
        types: [
          {
            ...customer,
            elements: [
              { id: "e1", name: "age", type: "real" },
              { id: "e2", name: "age", type: "real" },
            ],
          },
        ],
        // A parameter of the net can share its name with an attribute.
        parameters: [
          { id: "param", name: "age", type: "real", defaultValue: "1" },
        ],
        scenarios: [
          {
            id: "scenario",
            name: "Peak",
            scenarioParameters: [
              { id: "sp1", name: "rate", type: "real", default: 1 },
              { id: "sp2", name: "rate", type: "real", default: 2 },
            ],
            parameterOverrides: {},
            initialState: { type: "per_place", content: {} },
          },
        ],
        components: [component({ id: "c1" }), component({ id: "c2" })],
      }),
    );
    expect(
      problems.map(({ entityKind, ownerId, id }) => [entityKind, ownerId, id]),
    ).toEqual([
      ["typeElement", "type-customer", "e1"],
      ["typeElement", "type-customer", "e2"],
      ["scenarioParameter", "scenario", "sp1"],
      ["scenarioParameter", "scenario", "sp2"],
      ["component", undefined, "c1"],
      ["component", undefined, "c2"],
    ]);
    expect(problems[0]?.message).toBe(
      "Dimension `age` shares its name with another dimension of token type Customer. Every name is unique there.",
    );
    expect(problems[2]?.message).toBe(
      "Scenario parameter `rate` shares its name with another scenario parameter of scenario Peak. Every name is unique there.",
    );
    expect(problems[4]?.message).toBe(
      "Component `Stage` shares its name with another component of the document. Every name is unique there.",
    );
  });

  test("a name that is not one of its kind is a problem", () => {
    const problems = checkEntityNames(
      net({ places: [place("p1", "waiting room")] }),
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      reason: "invalid",
      id: "p1",
      message:
        "Place `waiting room` of the net: The name of a place is written in PascalCase: a capital letter, then letters and digits, as in ServeCustomer or Stage1.",
    });
  });

  test("three entities of one name each name the two others", () => {
    const [first] = checkEntityNames(
      net({
        places: [place("p1", "Queue"), place("p2", "Queue")],
        transitions: [transition("t1", "Queue")],
      }),
    );
    expect(first?.message).toBe(
      "Place `Queue` shares its name with another place and another transition of the net. Every name is unique there.",
    );
  });
});

describe("takenEntityNames", () => {
  const document = net({
    places: [place("p1", "Queue")],
    transitions: [transition("t1", "Serve")],
    types: [customer],
    metrics: [{ id: "m1", name: "Throughput", code: "return 0;" }],
    components: [component({ places: [place("p2", "Buffer")] })],
  });

  test("a net kind is named among every kind of its net", () => {
    expect(
      takenEntityNames(document, { kind: "transition", componentId: null }),
    ).toEqual(new Set(["Queue", "Serve", "Customer", "Throughput"]));
    expect(
      takenEntityNames(document, {
        kind: "place",
        componentId: "component-stage",
      }),
    ).toEqual(new Set(["Buffer"]));
  });

  test("the entity being renamed is left out", () => {
    expect(
      takenEntityNames(document, { kind: "place", componentId: null }, "p1"),
    ).toEqual(new Set(["Serve", "Customer", "Throughput"]));
  });

  test("an attribute is named among the attributes of its token type", () => {
    expect(
      takenEntityNames(document, {
        kind: "typeElement",
        componentId: null,
        typeId: "type-customer",
      }),
    ).toEqual(new Set(["age", "tier"]));
  });

  test("a component is named among the components", () => {
    expect(takenEntityNames(document, { kind: "component" })).toEqual(
      new Set(["Stage"]),
    );
  });

  test("the names of a net read off the net itself", () => {
    expect(netEntityNames(document)).toEqual(
      new Set(["Queue", "Serve", "Customer", "Throughput"]),
    );
  });
});

describe("validateEntityNameAt", () => {
  const document = net({
    places: [place("p1", "Queue")],
    transitions: [transition("t1", "Serve")],
  });

  test("a free name of the kind stands", () => {
    expect(
      validateEntityNameAt(
        document,
        { kind: "place", componentId: null },
        " Served ",
      ),
    ).toEqual({ valid: true, name: "Served" });
  });

  test("a name another entity has is refused, with the kind that has it", () => {
    expect(
      validateEntityNameAt(
        document,
        { kind: "place", componentId: null },
        "Serve",
      ),
    ).toEqual({
      valid: false,
      error:
        "A transition of the net is already named `Serve`. Every name is unique there.",
    });
  });

  test("an entity keeps its own name", () => {
    expect(
      validateEntityNameAt(
        document,
        { kind: "place", componentId: null },
        "Queue",
        "p1",
      ),
    ).toEqual({ valid: true, name: "Queue" });
  });

  test("a text that is not a name of the kind is refused first", () => {
    expect(
      validateEntityNameAt(
        document,
        { kind: "place", componentId: null },
        "serve",
      ),
    ).toMatchObject({ valid: false });
  });
});
