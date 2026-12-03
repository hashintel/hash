import { describe, expect, it } from "vitest";

import { checkPorts } from "./check-ports";
import { inferPortDirection, portDirections } from "./ports";

import type {
  Component,
  FusionMember,
  InputArc,
  OutputArc,
  Place,
  PortDirection,
  SDCPN,
  Transition,
} from "../types/sdcpn";

const place = (id: string, overrides: Partial<Place> = {}): Place => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...overrides,
});

const transition = (
  id: string,
  inputs: string[],
  outputs: string[],
): Transition => ({
  id,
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

const net = (components: Component[]): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  components,
});

const stage = component("Stage", {
  places: [place("In", { isPort: true }), place("Out", { isPort: true })],
  transitions: [transition("Work", ["In"], ["Out"])],
});

describe("checkPorts", () => {
  it("reports a port declared input that its component writes to", () => {
    const loop = component("Loop", {
      places: [place("Pool", { isPort: true, portDirection: "in" })],
      transitions: [transition("Cycle", ["Pool"], ["Pool"])],
    });

    expect(checkPorts(net([loop]))).toMatchObject([
      { componentId: "Loop", placeId: "Pool", severity: "warning" },
    ]);
  });

  it("holds a port to its direction through what its component fuses with it", () => {
    // Inside the line, the port is fused with a port of a stage, and a
    // transition of the line touches that port of the stage: fused, the two
    // are one place.
    const stagePort = {
      kind: "componentPort" as const,
      componentInstanceId: "S1",
      portPlaceId: "In",
    };
    const problems = ({
      direction,
      produces = false,
      consumes = false,
    }: {
      direction: "in" | "out";
      produces?: boolean;
      consumes?: boolean;
    }) => {
      const line = component("Line", {
        places: [place("Edge", { isPort: true, portDirection: direction })],
        componentInstances: [
          {
            id: "S1",
            component: { id: "Stage" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        fusions: [
          {
            id: "F1",
            members: [{ kind: "place", placeId: "Edge" }, stagePort],
          },
        ],
        transitions: [
          {
            ...transition("Touch", [], []),
            inputArcs: consumes
              ? [{ endpoint: stagePort, weight: 1, type: "standard" }]
              : [],
            outputArcs: produces ? [{ endpoint: stagePort, weight: 1 }] : [],
          },
        ],
      });
      return checkPorts(net([stage, line]));
    };

    expect(problems({ direction: "in", produces: true })).toMatchObject([
      { componentId: "Line", placeId: "Edge" },
    ]);
    expect(problems({ direction: "out", consumes: true })).toMatchObject([
      { componentId: "Line", placeId: "Edge" },
    ]);
    expect(problems({ direction: "in", consumes: true })).toEqual([]);
  });

  it("checks a thousand ports of one fusion without reading the arcs once per port", () => {
    const size = 1000;
    const ports = Array.from({ length: size }, (_, index) =>
      place(`Port${index}`, { isPort: true, portDirection: "out" }),
    );
    const wide = component("Wide", {
      places: ports,
      transitions: ports.map(({ id }) => transition(`Take${id}`, [id], [])),
      fusions: [
        {
          id: "F1",
          members: ports.map(({ id }) => ({ kind: "place", placeId: id })),
        },
      ],
    });

    const started = Date.now();
    const problems = checkPorts(net([wide]));
    const elapsed = Date.now() - started;

    // Fused, the ports are one place the component consumes from: each of them
    // breaks its declaration.
    expect(problems).toHaveLength(size);
    expect(elapsed).toBeLessThan(1000);
  });
});

describe("a port's direction, as inferred and as checked", () => {
  /** What a component does with its port `Edge`. */
  type Case = {
    name: string;
    inputArcs?: InputArc[];
    outputArcs?: OutputArc[];
    /** A port of the stage `S1` the component fuses `Edge` with. */
    fusedWith?: FusionMember;
    /** The direction the arcs give the port. */
    inferred: PortDirection;
    /** The declarations the arcs break. */
    contradicts: PortDirection[];
  };
  const from = (type: InputArc["type"]): InputArc => ({
    placeId: "Edge",
    weight: 1,
    type,
  });
  const into: OutputArc = { placeId: "Edge", weight: 1 };
  const stagePort = (portPlaceId: string): FusionMember => ({
    kind: "componentPort",
    componentInstanceId: "S1",
    portPlaceId,
  });

  const cases: Case[] = [
    {
      name: "only standard input arcs",
      inputArcs: [from("standard")],
      inferred: "in",
      contradicts: ["out"],
    },
    {
      name: "only output arcs",
      outputArcs: [into],
      inferred: "out",
      contradicts: ["in"],
    },
    {
      name: "standard input arcs and output arcs",
      inputArcs: [from("standard")],
      outputArcs: [into],
      inferred: "inout",
      contradicts: ["in", "out"],
    },
    {
      name: "only an inhibitor arc",
      inputArcs: [from("inhibitor")],
      inferred: "inout",
      contradicts: [],
    },
    {
      name: "only a read arc",
      inputArcs: [from("read")],
      inferred: "inout",
      contradicts: [],
    },
    {
      name: "an inhibitor arc and an output arc",
      inputArcs: [from("inhibitor")],
      outputArcs: [into],
      inferred: "out",
      contradicts: ["in"],
    },
    {
      name: "no arc of its own, fused inside with an inner input port a transition produces into",
      fusedWith: stagePort("In"),
      outputArcs: [{ endpoint: stagePort("In"), weight: 1 }],
      inferred: "out",
      contradicts: ["in"],
    },
    {
      name: "no arc of its own, fused inside with an inner output port a transition consumes from",
      fusedWith: stagePort("Out"),
      inputArcs: [{ endpoint: stagePort("Out"), weight: 1, type: "standard" }],
      inferred: "in",
      contradicts: ["out"],
    },
    {
      name: "no arc of its own, fused inside with an inner port a transition only reads",
      fusedWith: stagePort("Out"),
      inputArcs: [{ endpoint: stagePort("Out"), weight: 1, type: "read" }],
      inferred: "inout",
      contradicts: [],
    },
  ];

  it.each(cases)(
    "$name",
    ({ inputArcs = [], outputArcs = [], fusedWith, inferred, contradicts }) => {
      const line = (portDirection?: PortDirection) =>
        component("Line", {
          places: [place("Edge", { isPort: true, portDirection })],
          componentInstances: [
            {
              id: "S1",
              component: { id: "Stage" },
              parameterValues: {},
              x: 0,
              y: 0,
            },
          ],
          fusions: fusedWith && [
            {
              id: "F1",
              members: [{ kind: "place", placeId: "Edge" }, fusedWith],
            },
          ],
          transitions: [
            { ...transition("Touch", [], []), inputArcs, outputArcs },
          ],
        });

      expect(inferPortDirection(line(), "Edge")).toBe(inferred);
      for (const declared of portDirections) {
        expect(
          checkPorts(net([stage, line(declared)])).map(
            ({ placeId }) => placeId,
          ),
        ).toEqual(contradicts.includes(declared) ? ["Edge"] : []);
      }
      // Declaring what the arcs give is never a problem.
      expect(contradicts).not.toContain(inferred);
    },
  );
});
