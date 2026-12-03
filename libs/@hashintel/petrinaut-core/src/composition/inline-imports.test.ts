import { describe, expect, it } from "vitest";

import { checkComposition } from "./check-composition";
import { flattenComponentInstancesForSimulation } from "./flatten-component-instances";
import { inlineImports } from "./inline-imports";
import { resolveImplementation } from "./interfaces";
import { resolveLibrary } from "./libraries";
import { gateLibrary, logistics, tankLibrary } from "./libraries.test-helpers";

import type { Component, ComponentInstance, SDCPN } from "../types/sdcpn";

const libraries = new Map([
  [logistics.id, resolveLibrary(logistics.id, logistics)],
]);

const instance = (
  id: string,
  overrides: Partial<ComponentInstance> & Pick<ComponentInstance, "component">,
): ComponentInstance => ({
  id,
  parameterValues: {},
  x: 0,
  y: 0,
  ...overrides,
});

const fromLogistics = (id: string) => ({ from: logistics.id, id });

/** A stock fused with the input of a belt of the library, and a transition that takes from its output. */
const document: SDCPN = {
  places: [
    {
      id: "Stock",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "Ship",
      inputArcs: [
        {
          endpoint: {
            kind: "componentPort",
            componentInstanceId: "Belt1",
            portPlaceId: "Out",
          },
          weight: 1,
          type: "standard",
        },
      ],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  imports: [{ id: logistics.id }],
  componentInstances: [
    instance("Belt1", {
      component: fromLogistics("Belt"),
      parameterValues: { rate: "3" },
    }),
  ],
  fusions: [
    {
      id: "Feed",
      members: [
        { kind: "place", placeId: "Stock" },
        {
          kind: "componentPort",
          componentInstanceId: "Belt1",
          portPlaceId: "In",
        },
      ],
    },
  ],
};

const componentWithId = (sdcpn: SDCPN, id: string): Component | undefined =>
  sdcpn.components?.find((component) => component.id === id);

const emptyComponent = (id: string): Component => ({
  id,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
});

const flatten = (sdcpn: SDCPN) =>
  flattenComponentInstancesForSimulation({
    sdcpn,
    initialMarking: {},
    rootParameterValues: {},
    parametersEnabled: true,
  });

describe("inlineImports", () => {
  it("returns the document itself when it takes nothing from a library", () => {
    const plain: SDCPN = {
      ...document,
      imports: undefined,
      componentInstances: [],
      fusions: [],
      transitions: [],
    };

    expect(inlineImports(plain, libraries)).toBe(plain);
  });

  it("makes a component the document uses a component of its own, and stops listing the import", () => {
    const inlined = inlineImports(document, libraries);

    expect(inlined).not.toHaveProperty("imports");
    expect(inlined.components?.map(({ id }) => id)).toEqual(["Belt"]);
    expect(inlined.componentInstances?.[0]).toMatchObject({
      id: "Belt1",
      parameterValues: { rate: "3" },
    });
    expect(inlined.componentInstances?.[0]?.component).toEqual({ id: "Belt" });
  });

  it("leaves the fusions and arcs at the instance's ports naming the component's places", () => {
    const inlined = inlineImports(document, libraries);
    const belt = componentWithId(inlined, "Belt");
    const [input, output] = belt?.places ?? [];

    expect([input?.id, output?.id]).toEqual(["In", "Out"]);
    expect(inlined.fusions?.[0]?.members[1]).toMatchObject({
      portPlaceId: input?.id,
    });
    expect(inlined.transitions[0]?.inputArcs[0]?.endpoint).toMatchObject({
      portPlaceId: output?.id,
    });
    expect(belt?.transitions[0]).toMatchObject({
      inputArcs: [{ placeId: input?.id }],
      outputArcs: [{ placeId: output?.id }],
    });
  });

  it("leaves a document that no check faults and that runs without its libraries", () => {
    const inlined = inlineImports(document, libraries);

    expect(
      checkComposition(inlined).filter(({ severity }) => severity === "error"),
    ).toEqual([]);
    const flat = flatten(inlined);
    expect(flat.sdcpn.transitions.map(({ id }) => id)).toEqual([
      "Ship",
      "Belt1::Move",
    ]);
    // The stock, with the belt's input fused into it, and the belt's output.
    expect(flat.sdcpn.places).toHaveLength(2);
  });

  it("gives a component the id its library gives it, and the same document each time", () => {
    const inlined = inlineImports(document, libraries);
    const belt = componentWithId(inlined, "Belt");

    expect([belt?.id, ...(belt?.places.map(({ id }) => id) ?? [])]).toEqual([
      "Belt",
      "In",
      "Out",
    ]);
    expect(inlineImports(document, libraries)).toEqual(inlined);
  });

  it("numbers the id of a component where the document has a component of that id, and names it by the number", () => {
    const own = emptyComponent("Belt");

    const inlined = inlineImports(
      { ...document, components: [own] },
      libraries,
    );

    expect(inlined.components?.map(({ id }) => id)).toEqual(["Belt", "Belt2"]);
    expect(componentWithId(inlined, "Belt")).toEqual(own);
    expect(componentWithId(inlined, "Belt2")?.places).toHaveLength(2);
    expect(inlined.componentInstances?.[0]?.component).toEqual({
      id: "Belt2",
    });
    expect(
      checkComposition(inlined).filter(({ severity }) => severity === "error"),
    ).toEqual([]);
  });

  it("carries a binding across a library into what the component says it implements", () => {
    const bound: SDCPN = {
      ...document,
      transitions: [],
      fusions: [],
      componentInstances: [
        instance("Scale1", { component: fromLogistics("Scale") }),
      ],
      implementations: [
        { interface: fromLogistics("Scale"), component: fromLogistics("Belt") },
      ],
    };

    const inlined = inlineImports(bound, libraries);
    const scale = componentWithId(inlined, "Scale");
    const belt = componentWithId(inlined, "Belt");

    expect(scale?.interface).toBe(true);
    expect(inlined.implementations).toEqual([
      { interface: { id: "Scale" }, component: { id: "Belt" } },
    ]);
    expect(belt?.implements).toEqual(["Scale"]);
    expect(
      resolveImplementation(inlined, inlined.componentInstances![0]!),
    ).toMatchObject({ kind: "bound", implementation: { id: "Belt" } });
  });

  it("rewrites the implementation an instance chooses, and marks a component of the document that stands behind an interface of a library", () => {
    const own = emptyComponent("OwnScale");
    const bound: SDCPN = {
      ...document,
      transitions: [],
      fusions: [],
      components: [own],
      componentInstances: [
        instance("Scale1", {
          component: fromLogistics("Scale"),
          implementation: { id: own.id },
        }),
      ],
    };

    const inlined = inlineImports(bound, libraries);

    expect(inlined.componentInstances?.[0]?.component).toEqual({
      id: "Scale",
    });
    expect(inlined.componentInstances?.[0]?.implementation).toEqual({
      id: own.id,
    });
    expect(componentWithId(inlined, "OwnScale")?.implements).toEqual(["Scale"]);
  });

  it("carries the bindings of many instances across a library with one list of what a component implements", () => {
    const own = emptyComponent("OwnScale");
    const bound: SDCPN = {
      ...document,
      transitions: [],
      fusions: [],
      components: [own],
      componentInstances: Array.from({ length: 50_000 }, (_, index) =>
        instance(`Scale${index}`, {
          component: fromLogistics("Scale"),
          implementation: { id: own.id },
        }),
      ),
    };

    const started = Date.now();
    const inlined = inlineImports(bound, libraries);
    const elapsed = Date.now() - started;

    expect(componentWithId(inlined, "OwnScale")?.implements).toEqual(["Scale"]);
    // A copy of the list for every instance takes several seconds.
    expect(elapsed).toBeLessThan(1_000);
  });

  it("keeps the token types of two libraries apart in the components it makes of theirs", () => {
    const north = gateLibrary("@hashintel/north", {
      id: "weight",
      type: "real",
    });
    const south = gateLibrary("@hashintel/south", {
      id: "count",
      type: "integer",
    });
    const gates: SDCPN = {
      ...document,
      places: [],
      transitions: [],
      fusions: [],
      imports: [{ id: north.id }, { id: south.id }],
      componentInstances: [
        instance("North", { component: { from: north.id, id: "Gate" } }),
        instance("South", { component: { from: south.id, id: "Gate" } }),
      ],
    };

    const inlined = inlineImports(
      gates,
      new Map(
        [north, south].map((library) => [
          library.id,
          resolveLibrary(library.id, library),
        ]),
      ),
    );

    // Two components of one id in their libraries are two of the document.
    expect(inlined.components?.map(({ id }) => id)).toEqual(["Gate", "Gate2"]);
    expect(
      inlined.componentInstances?.map(({ component }) => component),
    ).toEqual([{ id: "Gate" }, { id: "Gate2" }]);
    const types = inlined.components?.map((component) => component.types);
    expect(types).toMatchObject([
      [{ id: "Parcel", elements: [{ id: "weight" }] }],
      [{ id: "Parcel", elements: [{ id: "count" }] }],
    ]);
    expect(
      inlined.components?.map((component) => component.places[0]?.colorId),
    ).toEqual(["Parcel", "Parcel"]);
  });

  it("gives no two items of one kind one id in the net that runs, whatever ids the bodies of two libraries and the document write alike", () => {
    const north = tankLibrary("@hashintel/north", {
      id: "level",
      type: "real",
    });
    const south = tankLibrary("@hashintel/south", {
      id: "count",
      type: "integer",
    });
    // A document that holds the ids the bodies hold.
    const tanks: SDCPN = {
      places: [
        {
          id: "Store",
          colorId: "Fluid",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Fill",
          inputArcs: [],
          outputArcs: [{ placeId: "Store", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
      types: [
        {
          id: "Fluid",
          iconSlug: "circle",
          displayColor: "#000",
          elements: [],
        },
      ],
      differentialEquations: [
        { id: "Drain", colorId: "Fluid", code: "", arity: 1 },
      ],
      parameters: [],
      imports: [{ id: north.id }, { id: south.id }],
      componentInstances: [
        instance("North", { component: { from: north.id, id: "Tank" } }),
        instance("South", { component: { from: south.id, id: "Tank" } }),
      ],
    };

    const inlined = inlineImports(
      tanks,
      new Map(
        [north, south].map((library) => [
          library.id,
          resolveLibrary(library.id, library),
        ]),
      ),
    );

    // Each net keeps the ids as written: a component is a net of its own.
    expect(inlined.components?.map(({ id }) => id)).toEqual(["Tank", "Tank2"]);
    const flat = flatten(inlined).sdcpn;
    for (const [kind, count] of [
      ["places", 5],
      ["transitions", 3],
      ["types", 3],
      ["differentialEquations", 3],
    ] as const) {
      const ids = flat[kind].map(({ id }) => id);
      expect(ids, kind).toHaveLength(count);
      expect(new Set(ids).size, kind).toBe(ids.length);
    }
    // Each body still reads its own type, equation and places.
    for (const tank of inlined.components ?? []) {
      const [port, held] = tank.places;
      expect(port?.colorId).toBe(tank.types[0]?.id);
      expect(port?.dynamics?.[0]?.differentialEquationId).toBe(
        tank.differentialEquations[0]?.id,
      );
      expect(tank.differentialEquations[0]?.colorId).toBe(tank.types[0]?.id);
      expect(tank.transitions[0]).toMatchObject({
        inputArcs: [{ placeId: port?.id }],
        outputArcs: [{ endpoint: { placeId: held?.id } }],
      });
    }
    expect(
      inlined.components?.map((tank) => tank.types[0]?.elements[0]?.id),
    ).toEqual(["level", "count"]);
  });

  it("leaves what names an import that did not resolve as it is", () => {
    const partial: SDCPN = {
      ...document,
      imports: [{ id: logistics.id }, { id: "@hashintel/missing" }],
      componentInstances: [
        ...(document.componentInstances ?? []),
        instance("Lost1", {
          component: { from: "@hashintel/missing", id: "Lost" },
        }),
      ],
    };

    const inlined = inlineImports(partial, libraries);

    expect(inlined.imports).toEqual([{ id: "@hashintel/missing" }]);
    expect(inlined.componentInstances?.[1]).toEqual(
      partial.componentInstances?.[1],
    );
  });
});
