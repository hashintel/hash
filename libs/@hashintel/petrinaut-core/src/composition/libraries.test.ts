import { describe, expect, it } from "vitest";

import { isInterface, resolveComponent } from "./interfaces";
import { resolveLibrary, type Library } from "./libraries";
import { gateLibrary, logistics, tankLibrary } from "./libraries.test-helpers";

import type { Component } from "../types/sdcpn";

const [scale, belt] = logistics.components;

/** `logistics` with its components replaced. */
const withComponents = (components: Library["components"]): Library => ({
  ...logistics,
  components,
});

const resolving = (library: unknown) => () =>
  resolveLibrary(logistics.id, library);

describe("resolveLibrary", () => {
  it("gives each component in the shape of a document's own, under the id the library gives it", () => {
    const library = resolveLibrary(logistics.id, logistics);

    expect(library).toMatchObject({ id: logistics.id, name: "Logistics" });
    expect(library.components.map(({ id }) => id)).toEqual(["Scale", "Belt"]);
  });

  it("makes a component without a body an interface, its ports and parameters under the ids the library gives them", () => {
    const [iface] = resolveLibrary(logistics.id, logistics).components;

    expect(iface && isInterface(iface)).toBe(true);
    expect(iface?.transitions).toEqual([]);
    expect(iface?.places).toMatchObject([
      { id: "In", isPort: true, portDirection: "in" },
      { id: "Out", isPort: true, portDirection: "out" },
    ]);
    expect(iface?.parameters).toMatchObject([{ id: "rate", name: "Rate" }]);
  });

  it("marks the places of a body that the ports name, and wires its arcs to them", () => {
    const running = resolveLibrary(logistics.id, logistics).components[1];

    expect(running && isInterface(running)).toBe(false);
    expect(running?.places.map(({ id, isPort }) => [id, isPort])).toEqual([
      ["In", true],
      ["Out", true],
    ]);
    expect(running?.transitions[0]?.inputArcs[0]?.placeId).toBe("In");
  });

  it("leaves a place of a body that no port names off the ports, whatever it says", () => {
    const library = withComponents([
      {
        ...belt!,
        body: {
          ...belt!.body!,
          places: [
            ...belt!.body!.places,
            {
              id: "Buffer",
              colorId: null,
              dynamicsEnabled: false,
              isPort: true,
              portDirection: "in",
              x: 0,
              y: 0,
            },
          ],
        },
      },
    ]);

    const buffer = resolveLibrary(logistics.id, library).components[0]
      ?.places[2];

    expect(buffer).toMatchObject({ id: "Buffer" });
    expect(buffer).not.toHaveProperty("isPort");
    expect(buffer).not.toHaveProperty("portDirection");
  });

  it("declares one token type per id for the ports of an interface", () => {
    const parcel = {
      id: "Parcel",
      displayColor: "#1E90FF",
      elements: [{ id: "weight", type: "real" as const }],
    };
    const library = withComponents([
      {
        ...scale!,
        ports: [
          { id: "In", tokenType: parcel },
          { id: "Out", tokenType: parcel },
        ],
      },
    ]);

    const [iface] = resolveLibrary(logistics.id, library).components;

    expect(iface?.types).toMatchObject([
      { id: "Parcel", elements: [{ id: "weight", type: "real" }] },
    ]);
    expect(iface?.places.map(({ colorId }) => colorId)).toEqual([
      "Parcel",
      "Parcel",
    ]);
  });

  it("keeps the token types of two libraries apart, whatever ids their components, ports and types share", () => {
    const north = gateLibrary("@hashintel/north", {
      id: "weight",
      type: "real",
    });
    const south = gateLibrary("@hashintel/south", {
      id: "count",
      type: "integer",
    });
    const libraries = new Map(
      [north, south].map((library) => [
        library.id,
        resolveLibrary(library.id, library),
      ]),
    );
    const typeOf = (from: string) =>
      resolveComponent({}, { from, id: "Gate" }, libraries)?.types[0];

    expect(typeOf(north.id)).toMatchObject({
      id: "Parcel",
      elements: [{ id: "weight" }],
    });
    expect(typeOf(south.id)).toMatchObject({
      id: "Parcel",
      elements: [{ id: "count" }],
    });
  });

  it("gives the same components each time it reads the same library", () => {
    expect(resolveLibrary(logistics.id, logistics)).toEqual(
      resolveLibrary(logistics.id, logistics),
    );
  });

  describe("the ids a body writes", () => {
    const north = tankLibrary("@hashintel/north", {
      id: "level",
      type: "real",
    });
    const south = tankLibrary("@hashintel/south", {
      id: "count",
      type: "integer",
    });
    const tankOf = (library: Library): Component =>
      resolveLibrary(library.id, library).components[0]!;

    it("keeps the id of a type, an attribute, an equation, a transition and a place as written", () => {
      for (const [tank, attribute] of [
        [tankOf(north), "level"],
        [tankOf(south), "count"],
      ] as const) {
        expect(
          tank.types.map(({ id, elements }) => [
            id,
            elements.map((element) => element.id),
          ]),
        ).toEqual([["Fluid", [attribute]]]);
        expect(tank.differentialEquations.map(({ id }) => id)).toEqual([
          "Drain",
        ]);
        expect(tank.transitions.map(({ id }) => id)).toEqual(["Fill"]);
        expect(tank.places.map(({ id }) => id)).toEqual(["In", "Store"]);
      }
    });

    it("keeps every reference of a body inside its own component", () => {
      for (const tank of [tankOf(north), tankOf(south)]) {
        const [type] = tank.types;
        const [equation] = tank.differentialEquations;

        expect(tank.places.map(({ colorId }) => colorId)).toEqual([
          type?.id,
          type?.id,
        ]);
        expect(equation?.colorId).toBe(type?.id);
        expect(tank.places[0]?.dynamics).toEqual([
          { differentialEquationId: equation?.id },
        ]);
      }
    });

    it("leaves a port under the id a document names it by, and an arc onto a place that is no port on that place", () => {
      const tank = tankOf(north);
      const [port, store] = tank.places;
      const [fill] = tank.transitions;

      expect(port).toMatchObject({ id: "In", isPort: true });
      expect(store).toMatchObject({ id: "Store" });
      expect(store).not.toHaveProperty("isPort");
      expect(fill?.inputArcs[0]?.placeId).toBe(port?.id);
      expect(fill?.outputArcs[0]?.endpoint).toEqual({
        kind: "place",
        placeId: store?.id,
      });
    });

    it("gives a body the same ids each time it reads the library", () => {
      expect(tankOf(north)).toEqual(tankOf(north));
    });
  });

  it("refuses a library under another id than the import's", () => {
    expect(() => resolveLibrary("@hashintel/other", logistics)).toThrow(
      "The library resolved for `@hashintel/other` has the id `@hashintel/logistics`.",
    );
  });

  it("refuses two components with one id", () => {
    const library = withComponents([scale!, { ...belt!, id: "Scale" }]);

    expect(resolving(library)).toThrow(
      "The library `@hashintel/logistics` has two components with the id `Scale`.",
    );
  });

  it("refuses two ports of a component with one id", () => {
    const library = withComponents([
      {
        ...scale!,
        ports: [{ id: "In" }, { id: "In", direction: "out" }],
      },
    ]);

    expect(resolving(library)).toThrow(
      "The component `Scale` of library `@hashintel/logistics` has two ports with the id `In`.",
    );
  });

  it("refuses two parameters of a component with one id", () => {
    const [parameter] = scale!.parameters!;
    const library = withComponents([
      {
        ...scale!,
        parameters: [parameter!, { ...parameter!, name: "Speed" }],
      },
    ]);

    expect(resolving(library)).toThrow(
      "has two parameters with the id `rate`.",
    );
  });

  it.each([
    ["a component", { ...scale, id: undefined }],
    ["a port", { ...scale, ports: [{ direction: "in" }] }],
    ["a parameter", { ...scale, parameters: [{ name: "Rate" }] }],
  ])("refuses %s without an id", (_what, component) => {
    expect(resolving({ ...logistics, components: [component] })).toThrow(
      "The library `@hashintel/logistics` is not valid",
    );
  });

  it("refuses an id that is not one of its kind, as a document does", () => {
    expect(resolving(withComponents([{ ...scale!, id: "scale" }]))).toThrow(
      "The component `scale` of library `@hashintel/logistics` is not valid: id: The id of a component is written in PascalCase",
    );
    expect(
      resolving(withComponents([{ ...scale!, ports: [{ id: "in" }] }])),
    ).toThrow(
      "is not valid: places.0.id: The id of a place is written in PascalCase",
    );
  });

  it("refuses a key it does not know, so a misspelt `body` is not read as an interface", () => {
    const library = { ...logistics, components: [{ ...scale, Body: {} }] };

    expect(resolving(library)).toThrow("is not valid");
  });

  it("refuses a port that names no place of the body", () => {
    const library = withComponents([
      { ...belt!, ports: [...belt!.ports, { id: "Spill" }] },
    ]);

    expect(resolving(library)).toThrow(
      "Port `Spill` of the component `Belt` of library `@hashintel/logistics` names a place its body does not have.",
    );
  });

  it("refuses a port that declares another token type than its place holds", () => {
    const library = withComponents([
      {
        ...belt!,
        ports: [
          {
            id: "In",
            tokenType: { id: "Parcel", displayColor: "#000", elements: [] },
          },
          belt!.ports[1]!,
        ],
      },
    ]);

    expect(resolving(library)).toThrow("declares another token type");
  });

  it("refuses one token type id declared in two ways", () => {
    const library = withComponents([
      {
        ...scale!,
        ports: [
          {
            id: "In",
            tokenType: { id: "Parcel", displayColor: "#000", elements: [] },
          },
          {
            id: "Out",
            tokenType: {
              id: "Parcel",
              displayColor: "#000",
              elements: [{ id: "weight", type: "real" }],
            },
          },
        ],
      },
    ]);

    expect(resolving(library)).toThrow(
      "declares the token type `Parcel` in two ways",
    );
  });

  it("holds a component to what a document accepts of its own", () => {
    const library = withComponents([
      { ...scale!, iconSvg: "<svg><script>alert(1)</script></svg>" },
    ]);

    expect(resolving(library)).toThrow(
      "The component `Scale` of library `@hashintel/logistics` is not valid: iconSvg: An icon cannot hold a `script` element",
    );
  });
});
