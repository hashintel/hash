import { describe, expect, it } from "vitest";

import { checkComposition } from "./check-composition";
import { checkFusion, checkFusions } from "./check-fusions";

import type { Color, Component, Fusion, Place, SDCPN } from "../types/sdcpn";
import type { ResolvedLibraries } from "./libraries";

const place = (id: string, overrides: Partial<Place> = {}): Place => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...overrides,
});

const color = (id: string, elements: Color["elements"]): Color => ({
  id,
  iconSlug: "circle",
  displayColor: "#000",
  elements,
});

const component = (
  id: string,
  overrides: Partial<Component> = {},
): Component => ({
  id,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const net = (overrides: Partial<SDCPN> = {}): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const partIn = (instanceId: string): Fusion["members"][number] => ({
  kind: "componentPort",
  componentInstanceId: instanceId,
  portPlaceId: "In",
});

const instance = (id: string, componentId: string) => ({
  id,
  component: { id: componentId },
  parameterValues: {},
  x: 0,
  y: 0,
});

describe("checkFusions", () => {
  it("accepts a place fused with ports of the same token structure", () => {
    const sdcpn = net({
      types: [color("RootPart", [{ id: "weight", type: "real" }])],
      places: [place("Buffer", { colorId: "RootPart" })],
      components: [
        component("Machine", {
          types: [color("Part", [{ id: "weight", type: "real" }])],
          places: [place("In", { isPort: true, colorId: "Part" })],
        }),
      ],
      componentInstances: [
        instance("M1", "Machine"),
        instance("M2", "Machine"),
      ],
      fusions: [
        {
          members: [
            { kind: "place", placeId: "Buffer" },
            partIn("M1"),
            partIn("M2"),
          ],
        },
      ],
    });

    expect(
      checkFusions(sdcpn).filter(({ severity }) => severity === "error"),
    ).toEqual([]);
  });

  it("reports members that do not resolve to a port", () => {
    const sdcpn = net({
      places: [place("Buffer")],
      components: [component("Machine", { places: [place("In")] })],
      componentInstances: [instance("M1", "Machine")],
      fusions: [
        {
          members: [{ kind: "place", placeId: "Buffer" }, partIn("M1")],
        },
      ],
    });

    expect(
      checkFusions(sdcpn)
        .filter(({ severity }) => severity === "error")
        .map(({ code }) => code),
    ).toEqual(["unresolved-member"]);
  });

  it("reports token types, capacities and dynamics that disagree", () => {
    const sdcpn = net({
      types: [color("RootPart", [{ id: "weight", type: "real" }])],
      differentialEquations: [
        {
          id: "Cool",
          colorId: "RootPart",
          code: "return tokens;",
          arity: 1,
        },
      ],
      places: [
        place("Buffer", {
          colorId: "RootPart",
          capacity: 5,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "Cool" }],
        }),
      ],
      components: [
        component("Machine", {
          types: [color("Part", [{ id: "count", type: "integer" }])],
          differentialEquations: [
            {
              id: "Heat",
              colorId: "Part",
              code: "return tokens;",
              arity: 1,
            },
          ],
          places: [
            place("In", {
              isPort: true,
              colorId: "Part",
              capacity: 3,
              dynamicsEnabled: true,
              dynamics: [{ differentialEquationId: "Heat" }],
            }),
          ],
        }),
      ],
      componentInstances: [instance("M1", "Machine")],
      fusions: [
        {
          members: [{ kind: "place", placeId: "Buffer" }, partIn("M1")],
        },
      ],
    });

    expect(
      checkFusions(sdcpn)
        .filter(({ severity }) => severity === "error")
        .map(({ code }) => code),
    ).toEqual(["color-mismatch", "capacity-mismatch", "dynamics-conflict"]);
  });

  it("accepts the same equation on two instances of one component", () => {
    const sdcpn = net({
      components: [
        component("Tank", {
          types: [color("Fluid", [{ id: "level", type: "real" }])],
          differentialEquations: [
            {
              id: "Drain",
              colorId: "Fluid",
              code: "return tokens;",
              arity: 1,
            },
          ],
          places: [
            place("In", {
              isPort: true,
              colorId: "Fluid",
              dynamicsEnabled: true,
              dynamics: [{ differentialEquationId: "Drain" }],
            }),
          ],
        }),
      ],
      componentInstances: [instance("T1", "Tank"), instance("T2", "Tank")],
      fusions: [{ members: [partIn("T1"), partIn("T2")] }],
    });

    expect(
      checkFusions(sdcpn).filter(({ severity }) => severity === "error"),
    ).toEqual([]);
  });

  describe("an equation id that two nets each define", () => {
    const fluid = color("Fluid", [{ id: "level", type: "real" }]);
    const cool = (code: string) => ({
      id: "Cool",
      colorId: "Fluid",
      code,
      arity: 1,
    });
    const cooled = (id: string, overrides: Partial<Place> = {}) =>
      place(id, {
        colorId: "Fluid",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "Cool" }],
        ...overrides,
      });
    /** A component whose port runs the equation the component defines as `Cool`. */
    const cooler = (id: string, code: string) =>
      component(id, {
        types: [fluid],
        differentialEquations: [cool(code)],
        places: [cooled("In", { isPort: true })],
      });
    const errorCodes = (sdcpn: SDCPN, libraries?: ResolvedLibraries) =>
      checkFusions(sdcpn, libraries)
        .filter(({ severity }) => severity === "error")
        .map(({ code }) => code);

    it("reports the ports of two components", () => {
      const sdcpn = net({
        components: [
          cooler("Bath", "return { level: -1 };"),
          cooler("Kiln", "return { level: 1 };"),
        ],
        componentInstances: [instance("B1", "Bath"), instance("K1", "Kiln")],
        fusions: [{ members: [partIn("B1"), partIn("K1")] }],
      });

      expect(errorCodes(sdcpn)).toEqual(["dynamics-conflict"]);
    });

    it("reports the ports of a component and of a library's component under its id", () => {
      const libraries: ResolvedLibraries = new Map([
        [
          "lib",
          {
            id: "lib",
            name: "Lib",
            components: [cooler("Bath", "return { level: 1 };")],
          },
        ],
      ]);
      const sdcpn = net({
        components: [cooler("Bath", "return { level: -1 };")],
        componentInstances: [
          instance("B1", "Bath"),
          { ...instance("L1", "Bath"), component: { from: "lib", id: "Bath" } },
        ],
        fusions: [{ members: [partIn("B1"), partIn("L1")] }],
      });

      expect(errorCodes(sdcpn, libraries)).toEqual(["dynamics-conflict"]);
    });

    it("reports a root place and the port of a component", () => {
      const sdcpn = net({
        types: [fluid],
        differentialEquations: [cool("return { level: 1 };")],
        places: [cooled("Tank")],
        components: [cooler("Bath", "return { level: -1 };")],
        componentInstances: [instance("B1", "Bath")],
        fusions: [
          {
            members: [{ kind: "place", placeId: "Tank" }, partIn("B1")],
          },
        ],
      });

      expect(errorCodes(sdcpn)).toEqual(["dynamics-conflict"]);
    });
  });

  it("reports duplicate members, a second anchor and a lone member", () => {
    const sdcpn = net({
      places: [place("A"), place("B")],
      components: [
        component("Machine", { places: [place("In", { isPort: true })] }),
      ],
      componentInstances: [
        instance("M1", "Machine"),
        instance("M2", "Machine"),
      ],
      fusions: [
        {
          members: [
            { kind: "place", placeId: "A" },
            { kind: "place", placeId: "B" },
            partIn("M1"),
            partIn("M1"),
          ],
        },
        { members: [partIn("M2")] },
      ],
    });

    expect(
      checkFusions(sdcpn)
        .filter(({ severity }) => severity === "error")
        .map(({ code }) => code),
    ).toEqual(["duplicate-member", "multiple-anchors", "too-few-members"]);
  });

  it("reports a place or port that two fusions of one net hold", () => {
    const sdcpn = net({
      places: [place("A"), place("B")],
      components: [
        component("Machine", { places: [place("In", { isPort: true })] }),
      ],
      componentInstances: [instance("M1", "Machine")],
      fusions: [
        {
          members: [{ kind: "place", placeId: "A" }, partIn("M1")],
        },
        {
          members: [{ kind: "place", placeId: "B" }, partIn("M1")],
        },
      ],
    });

    const shared = checkFusions(sdcpn).filter(
      ({ code }) => code === "shared-member",
    );
    expect(
      shared.map(({ fusionKey, severity }) => [fusionKey, severity]),
    ).toEqual([
      ["$F_place:A", "error"],
      ["$F_place:B", "error"],
    ]);
    expect(shared[0]?.message).toBe(
      "M1.In is in the fusion of A and in another fusion of this net: a place or port belongs to one fusion.",
    );
  });

  it("names a fusion by the place of the net it holds, else by its first port", () => {
    const sdcpn = net({
      places: [place("A"), place("B")],
      fusions: [
        {
          members: [
            { kind: "place", placeId: "A" },
            { kind: "place", placeId: "B" },
          ],
        },
      ],
    });

    expect(
      checkFusions(sdcpn).find(({ code }) => code === "multiple-anchors")
        ?.message,
    ).toBe(
      "More than one place of this net is in the fusion of A; fuse ports into one place instead.",
    );
    expect(
      checkFusion(sdcpn, sdcpn, { members: [partIn("M1")] }, null)[0]?.message,
    ).toBe(
      "A fusion needs at least two members: the fusion of M1.In has fewer.",
    );
    expect(checkFusion(sdcpn, sdcpn, { members: [] }, null)[0]?.message).toBe(
      "A fusion needs at least two members: this fusion has fewer.",
    );
  });

  it("checks the fusions inside components, naming the component", () => {
    const sdcpn = net({
      components: [
        component("Cell", { places: [place("In", { isPort: true })] }),
        component("Line", {
          places: [place("Feed")],
          componentInstances: [instance("C1", "Cell")],
          fusions: [
            {
              members: [{ kind: "place", placeId: "Feed" }, partIn("Missing")],
            },
          ],
        }),
      ],
    });

    expect(
      checkFusions(sdcpn).filter(({ severity }) => severity === "error"),
    ).toMatchObject([
      {
        componentId: "Line",
        fusionKey: "$F_place:Feed",
        code: "unresolved-member",
      },
    ]);
  });
});

describe("token flow through fused ports", () => {
  const transition = (id: string, inputs: string[], outputs: string[]) => ({
    id,
    inputArcs: inputs.map((placeId) => ({
      placeId,
      weight: 1,
      type: "standard" as const,
    })),
    outputArcs: outputs.map((placeId) => ({ placeId, weight: 1 })),
    lambdaType: "predicate" as const,
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
  });

  const stage = component("Stage", {
    places: [place("In", { isPort: true }), place("Out", { isPort: true })],
    transitions: [transition("Work", ["In"], ["Out"])],
  });

  const portOf = (instanceId: string, portPlaceId: string) => ({
    kind: "componentPort" as const,
    componentInstanceId: instanceId,
    portPlaceId,
  });

  it("is quiet on an output fused with an input", () => {
    const sdcpn = net({
      components: [stage],
      componentInstances: [instance("S1", "Stage"), instance("S2", "Stage")],
      fusions: [
        {
          members: [portOf("S1", "Out"), portOf("S2", "In")],
        },
      ],
    });

    expect(checkFusions(sdcpn)).toEqual([]);
  });

  it("warns on two inputs fused together, and notes two outputs", () => {
    const sdcpn = net({
      components: [stage],
      componentInstances: [instance("S1", "Stage"), instance("S2", "Stage")],
      fusions: [
        {
          members: [portOf("S1", "In"), portOf("S2", "In")],
        },
        {
          members: [portOf("S1", "Out"), portOf("S2", "Out")],
        },
      ],
    });

    expect(checkFusions(sdcpn)).toMatchObject([
      {
        fusionKey: "$F_componentPort:S1:In",
        code: "no-producer",
        severity: "warning",
      },
      {
        fusionKey: "$F_componentPort:S1:Out",
        code: "no-consumer",
        severity: "info",
      },
    ]);
  });

  it("does not count a port that is only read as one that empties the fused place", () => {
    const gauge = component("Gauge", {
      places: [place("Level", { isPort: true })],
      transitions: [
        {
          ...transition("Watch", [], []),
          inputArcs: [{ placeId: "Level", weight: 1, type: "read" as const }],
        },
      ],
    });
    const sdcpn = net({
      components: [stage, gauge],
      componentInstances: [instance("S1", "Stage"), instance("G1", "Gauge")],
      fusions: [
        {
          members: [portOf("S1", "Out"), portOf("G1", "Level")],
        },
      ],
    });

    expect(checkFusions(sdcpn)).toMatchObject([
      {
        fusionKey: "$F_componentPort:S1:Out",
        code: "no-consumer",
        severity: "info",
      },
    ]);
  });

  it("counts the root net's arcs on the anchor and on instance ports", () => {
    const sdcpn = net({
      places: [place("Feed")],
      transitions: [
        transition("Supply", [], ["Feed"]),
        {
          ...transition("Drain", [], []),
          inputArcs: [
            {
              endpoint: portOf("S1", "Out"),
              weight: 1,
              type: "standard" as const,
            },
          ],
        },
      ],
      components: [stage],
      componentInstances: [instance("S1", "Stage"), instance("S2", "Stage")],
      fusions: [
        {
          members: [{ kind: "place", placeId: "Feed" }, portOf("S1", "In")],
        },
        {
          members: [portOf("S1", "Out"), portOf("S2", "Out")],
        },
      ],
    });

    expect(checkFusions(sdcpn)).toEqual([]);
  });

  it("leaves the flow through an anchor that is itself a port to the net above", () => {
    const line = component("Line", {
      places: [place("Feed", { isPort: true })],
      componentInstances: [instance("S1", "Stage")],
      fusions: [
        {
          members: [{ kind: "place", placeId: "Feed" }, portOf("S1", "In")],
        },
      ],
    });
    const sdcpn = net({
      components: [stage, line],
      componentInstances: [instance("L1", "Line")],
    });

    expect(checkFusions(sdcpn)).toEqual([]);
  });

  it("reads the far side of an anchor port off the direction the port declares", () => {
    const lineWith = (portDirection: "in" | "out") =>
      net({
        components: [
          stage,
          component("Line", {
            places: [place("Feed", { isPort: true, portDirection })],
            componentInstances: [instance("S1", "Stage")],
            fusions: [
              {
                members: [
                  { kind: "place", placeId: "Feed" },
                  portOf("S1", "In"),
                ],
              },
            ],
          }),
        ],
      });

    // An input port of the line is filled by the net above it.
    expect(checkFusions(lineWith("in"))).toEqual([]);
    // An output port is emptied from above, and the stage only consumes too.
    expect(checkFusions(lineWith("out"))).toMatchObject([
      { componentId: "Line", code: "no-producer" },
    ]);
  });

  it("reports a transition that reaches the fused place through two arcs of one kind", () => {
    const sdcpn = net({
      places: [place("Feed")],
      transitions: [
        {
          ...transition("Supply", [], ["Feed"]),
          outputArcs: [
            { placeId: "Feed", weight: 1 },
            { endpoint: portOf("S1", "In"), weight: 1 },
          ],
        },
      ],
      components: [stage],
      componentInstances: [instance("S1", "Stage")],
      fusions: [
        {
          members: [{ kind: "place", placeId: "Feed" }, portOf("S1", "In")],
        },
      ],
    });

    expect(checkFusions(sdcpn)).toMatchObject([
      { fusionKey: "$F_place:Feed", code: "repeated-arc", severity: "error" },
    ]);
  });

  it("reports a type mismatch once, however many members disagree", () => {
    const typed = component("Typed", {
      types: [color("Part", [{ id: "weight", type: "real" }])],
      places: [place("In", { isPort: true, colorId: "Part" })],
    });
    const sdcpn = net({
      places: [place("Feed")],
      components: [typed],
      componentInstances: [instance("T1", "Typed"), instance("T2", "Typed")],
      fusions: [
        {
          members: [
            { kind: "place", placeId: "Feed" },
            partIn("T1"),
            partIn("T2"),
          ],
        },
      ],
    });

    expect(
      checkFusions(sdcpn).filter(({ code }) => code === "color-mismatch"),
    ).toHaveLength(1);
  });

  it("takes a declared direction over the arcs", () => {
    const sink = component("Sink", {
      places: [place("In", { isPort: true, portDirection: "inout" })],
      transitions: [transition("Absorb", ["In"], [])],
    });
    const sdcpn = net({
      components: [sink],
      componentInstances: [instance("K1", "Sink"), instance("K2", "Sink")],
      fusions: [
        {
          members: [portOf("K1", "In"), portOf("K2", "In")],
        },
      ],
    });

    expect(checkFusions(sdcpn)).toEqual([]);
  });

  it("reads a component's arcs once for its fused ports that declare no direction, however many", () => {
    // A thousand ports that declare no direction, under 20,000 arcs that
    // consume from them.
    const ports = Array.from({ length: 1000 }, (_, index) =>
      place(`Port${index}`, { isPort: true }),
    );
    const portIds = ports.map(({ id }) => id);
    const wide = component("Wide", {
      places: ports,
      transitions: Array.from({ length: 20 }, (_, index) =>
        transition(`Take${index}`, portIds, []),
      ),
    });
    const sdcpn = net({
      components: [wide],
      componentInstances: [instance("W1", "Wide"), instance("W2", "Wide")],
      fusions: portIds.map((id) => ({
        id: `Fusion${id}`,
        members: [portOf("W1", id), portOf("W2", id)],
      })),
    });

    const started = Date.now();
    const problems = checkFusions(sdcpn);
    const elapsed = Date.now() - started;

    // Each fused place is consumed from on both sides, and never filled.
    expect(problems).toHaveLength(portIds.length);
    expect(new Set(problems.map(({ code }) => code))).toEqual(
      new Set(["no-producer"]),
    );
    expect(elapsed).toBeLessThan(1000);
  });

  it("tags fusion and port problems by kind", () => {
    const sdcpn = net({
      components: [
        component("Loop", {
          places: [place("Pool", { isPort: true, portDirection: "out" })],
          transitions: [transition("Cycle", ["Pool"], ["Pool"])],
        }),
      ],
      componentInstances: [instance("L1", "Loop")],
      fusions: [{ members: [portOf("L1", "Pool")] }],
    });

    const kinds = checkComposition(sdcpn).map(({ kind }) => kind);
    expect(kinds).toContain("fusion");
    expect(kinds).toContain("port");
    expect(kinds.indexOf("port")).toBeGreaterThan(kinds.lastIndexOf("fusion"));
  });
});
