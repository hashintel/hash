import { describe, expect, it } from "vitest";

import { firstInstancePathOf, indexCompositionState } from "./instance-state";

import type {
  Component,
  ComponentInstance,
  Place,
  SDCPN,
} from "../types/sdcpn";

const place = (id: string, overrides: Partial<Place> = {}): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...overrides,
});

const instance = (
  id: string,
  componentId: string,
  overrides: Partial<ComponentInstance> = {},
): ComponentInstance => ({
  id,
  name: id,
  component: { id: componentId },
  parameterValues: {},
  x: 0,
  y: 0,
  ...overrides,
});

const component = (
  id: string,
  overrides: Partial<Component> = {},
): Component => ({
  id,
  name: id,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const machine = component("machine", {
  places: [place("in", { isPort: true }), place("work")],
  parameters: [
    {
      id: "rate",
      name: "rate",
      type: "real",
      defaultValue: "1",
    },
  ],
});

/** A line of two machines, the first fed from a root place through a fusion. */
const line = component("line", {
  componentInstances: [instance("m1", "machine"), instance("m2", "machine")],
});

const definition: SDCPN = {
  places: [place("buffer")],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  components: [machine, line],
  componentInstances: [
    instance("top", "machine", { parameterValues: { rate: "3" } }),
    instance("l1", "line"),
  ],
  fusions: [
    {
      id: "belt",
      members: [
        { kind: "place", placeId: "buffer" },
        {
          kind: "componentPort",
          componentInstanceId: "top",
          portPlaceId: "in",
        },
      ],
    },
  ],
};

describe("indexCompositionState", () => {
  const index = indexCompositionState(definition);

  it("leaves a root place where it is", () => {
    expect(index.flatPlaceId([], "buffer")).toBe("buffer");
  });

  it("scopes a place of an instance under the instances that lead to it", () => {
    expect(index.flatPlaceId(["top"], "work")).toBe("top::work");
    expect(index.flatPlaceId(["l1", "m2"], "work")).toBe("l1::m2::work");
  });

  it("reads a fused port from the place its fusion leaves", () => {
    expect(index.flatPlaceId(["top"], "in")).toBe("buffer");
    // The same port of another instance is in no fusion.
    expect(index.flatPlaceId(["l1", "m1"], "in")).toBe("l1::m1::in");
  });

  it("reads a marking on a fused port as the run starts from it", () => {
    expect(index.flatInitialMarking({ "top::in": 4, "l1::m1::in": 2 })).toEqual(
      { buffer: 4, "l1::m1::in": 2 },
    );
    // The marking of the place the fusion leaves comes first.
    expect(index.flatInitialMarking({ "top::in": 4, buffer: 1 })).toEqual({
      buffer: 1,
    });
  });

  it("names a transition as the run does: its own id, under the instances that lead to it", () => {
    expect(index.flatTransitionId([], "ship")).toBe("ship");
    expect(index.flatTransitionId(["l1", "m2"], "start")).toBe("l1::m2::start");
  });

  it("gives each instance the parameter values it runs with", () => {
    expect(index.instanceParameterValues(["top"])).toEqual({ rate: 3 });
    expect(index.instanceParameterValues(["l1", "m1"])).toEqual({ rate: 1 });
  });

  it("has no instance values for the root net or a path to nothing", () => {
    expect(index.instanceParameterValues([])).toBeNull();
    expect(index.instanceParameterValues(["nowhere"])).toBeNull();
  });

  it("reads places as their own when the composition does not flatten", () => {
    const broken = indexCompositionState({
      ...definition,
      componentInstances: [instance("lost", "missing")],
    });
    expect(broken.flatPlaceId(["lost"], "in")).toBe("lost::in");
  });
});

describe("an instance bound to an implementation of an interface", () => {
  const bound: SDCPN = {
    ...definition,
    components: [
      component("press", {
        interface: true,
        places: [place("press-in", { name: "in", isPort: true })],
        parameters: [
          { id: "press-rate", name: "rate", type: "real", defaultValue: "2" },
        ],
      }),
      { ...machine, implements: ["press"] },
    ],
    componentInstances: [
      instance("p1", "press", {
        implementation: { id: "machine" },
        parameterValues: { "press-rate": "5" },
      }),
    ],
    fusions: undefined,
  };

  it("is found by the component it runs, and not by the interface", () => {
    expect(firstInstancePathOf(bound, "machine")).toEqual(["p1"]);
    expect(firstInstancePathOf(bound, "press")).toBeNull();
  });

  it("holds the places of the implementation, with the instance's parameter values", () => {
    const index = indexCompositionState(bound);
    expect(index.flatPlaceId(["p1"], "work")).toBe("p1::work");
    expect(index.instanceParameterValues(["p1"])).toEqual({ rate: 5 });
  });

  it("runs nothing without an implementation", () => {
    const unbound: SDCPN = {
      ...bound,
      componentInstances: [instance("p1", "press")],
    };
    expect(firstInstancePathOf(unbound, "machine")).toBeNull();
  });
});

describe("firstInstancePathOf", () => {
  it("finds the instance nearest the root that runs the component", () => {
    expect(firstInstancePathOf(definition, "machine")).toEqual(["top"]);
    expect(firstInstancePathOf(definition, "line")).toEqual(["l1"]);
  });

  it("looks inside the instances of the root net", () => {
    const nested: SDCPN = {
      ...definition,
      componentInstances: [instance("l1", "line")],
      fusions: undefined,
    };
    expect(firstInstancePathOf(nested, "machine")).toEqual(["l1", "m1"]);
  });

  it("enters a component once, however many instances lead to it", () => {
    // Two instances of the next component at each of forty levels: there are
    // over a million million paths to the last one.
    const depth = 40;
    const doubling: SDCPN = {
      ...definition,
      components: Array.from({ length: depth }, (_, level) =>
        component(`level-${level}`, {
          componentInstances:
            level + 1 < depth
              ? [
                  instance("left", `level-${level + 1}`),
                  instance("right", `level-${level + 1}`),
                ]
              : [],
        }),
      ),
      componentInstances: [instance("top", "level-0")],
      fusions: undefined,
    };
    expect(firstInstancePathOf(doubling, `level-${depth - 1}`)).toEqual([
      "top",
      ...Array.from({ length: depth - 1 }, () => "left"),
    ]);
    expect(firstInstancePathOf(doubling, "nowhere")).toBeNull();
  });

  it("ends on a component that holds itself", () => {
    const cyclic: SDCPN = {
      ...definition,
      components: [
        machine,
        component("loop", { componentInstances: [instance("again", "loop")] }),
      ],
      componentInstances: [instance("l1", "loop")],
      fusions: undefined,
    };
    expect(firstInstancePathOf(cyclic, "machine")).toBeNull();
  });

  it("is null for a component nothing instantiates", () => {
    expect(
      firstInstancePathOf({ ...definition, componentInstances: [] }, "machine"),
    ).toBeNull();
  });
});
