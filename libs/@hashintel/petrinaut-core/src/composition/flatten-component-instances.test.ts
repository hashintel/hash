import { describe, expect, it } from "vitest";

import {
  flattenComponentInstancesForSimulation,
  getArcPlaceNameOverrideKey,
} from "./flatten-component-instances";

import type { InitialMarking } from "../simulation/api";
import type { ParameterValues } from "../simulation/engine/types";
import type {
  Color,
  Component,
  ComponentInstance,
  DifferentialEquation,
  Parameter,
  Place,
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
  overrides: Partial<Transition> = {},
): Transition => ({
  id,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...overrides,
});

const parameter = (
  id: string,
  overrides: Partial<Parameter> = {},
): Parameter => ({
  id,
  name: id,
  type: "real",
  defaultValue: "0",
  ...overrides,
});

const componentInstance = (
  id: string,
  componentId: string,
  overrides: Partial<ComponentInstance> = {},
): ComponentInstance => ({
  id,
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
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  ...overrides,
});

const sdcpn = (overrides: Partial<SDCPN> = {}): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  ...overrides,
});

const flatten = ({
  definition,
  initialMarking = {},
  rootParameterValues = {},
  parametersEnabled = true,
}: {
  definition: SDCPN;
  initialMarking?: InitialMarking;
  rootParameterValues?: ParameterValues;
  parametersEnabled?: boolean;
}) =>
  flattenComponentInstancesForSimulation({
    sdcpn: definition,
    initialMarking,
    rootParameterValues,
    parametersEnabled,
  });

describe("flattenComponentInstancesForSimulation", () => {
  it("returns the source definition when there are no component instances or component-port arcs", () => {
    const rootParameterValues = { rate: 2 };
    const definition = sdcpn({
      places: [place("Root")],
      transitions: [transition("Tick")],
    });

    const result = flatten({
      definition,
      initialMarking: { Root: 3 },
      rootParameterValues,
    });

    expect(result.sdcpn).toBe(definition);
    expect(result.initialMarking).toEqual({ Root: 3 });
    expect(result.placeParameterValues.get("Root")).toBe(rootParameterValues);
    expect(result.transitionParameterValues.get("Tick")).toBe(
      rootParameterValues,
    );
    expect(result.arcPlaceNameOverrides.size).toBe(0);
  });

  it("flattens a component instance and rewrites component-port arcs to the scoped port place", () => {
    const color = {
      id: "Token",
      iconSlug: "circle",
      displayColor: "#ff0000",
      elements: [{ id: "x", type: "real" as const }],
    };
    const equation: DifferentialEquation = {
      id: "Flow",
      colorId: "Token",
      code: "export default Dynamics((token) => ({}));",
      arity: 1,
    };
    const pairwise: DifferentialEquation = {
      id: "Pull",
      colorId: "Token",
      code: "return [{ x: 1 }, { x: -1 }];",
      arity: 2,
    };
    const definition = sdcpn({
      places: [place("Root")],
      transitions: [
        transition("Send", {
          inputArcs: [{ placeId: "Root", weight: 1, type: "standard" }],
          outputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "Worker",
                portPlaceId: "PortIn",
              },
              weight: 2,
            },
          ],
        }),
      ],
      componentInstances: [componentInstance("Worker", "Processor")],
      components: [
        component("Processor", {
          types: [color],
          differentialEquations: [equation, pairwise],
          places: [
            place("PortIn", {
              isPort: true,
              colorId: "Token",
              dynamicsEnabled: true,
              dynamics: [
                { differentialEquationId: "Flow" },
                { differentialEquationId: "Pull" },
              ],
            }),
          ],
          transitions: [
            transition("Process", {
              inputArcs: [{ placeId: "PortIn", weight: 1, type: "standard" }],
            }),
          ],
        }),
      ],
    });

    const result = flatten({
      definition,
      initialMarking: { Root: 1 },
    });

    expect(result.sdcpn.componentInstances).toEqual([]);
    expect(result.sdcpn.components).toEqual([]);
    expect(result.sdcpn.types.map(({ id }) => id)).toEqual(["Worker::Token"]);
    expect(result.sdcpn.differentialEquations).toMatchObject([
      { id: "Worker::Flow", colorId: "Worker::Token" },
      { id: "Worker::Pull", colorId: "Worker::Token", arity: 2 },
    ]);
    expect(result.sdcpn.places).toMatchObject([
      { id: "Root" },
      {
        id: "Worker::PortIn",
        colorId: "Worker::Token",
        dynamics: [
          { differentialEquationId: "Worker::Flow" },
          { differentialEquationId: "Worker::Pull" },
        ],
      },
    ]);
    expect(result.sdcpn.places[0]).not.toHaveProperty("dynamics");
    expect(result.sdcpn.transitions).toMatchObject([
      {
        id: "Send",
        outputArcs: [{ placeId: "Worker::PortIn", weight: 2 }],
      },
      {
        id: "Worker::Process",
        inputArcs: [{ placeId: "Worker::PortIn", weight: 1, type: "standard" }],
      },
    ]);
    expect(
      result.arcPlaceNameOverrides.get(
        getArcPlaceNameOverrideKey({
          transitionId: "Send",
          placeId: "Worker::PortIn",
        }),
      ),
    ).toBe("Worker::PortIn");
  });

  it("flattens multiple instances of the same component with distinct parameter values", () => {
    const definition = sdcpn({
      componentInstances: [
        componentInstance("Fast", "Worker", {
          parameterValues: { rate: "5", enabled: "false" },
        }),
        componentInstance("Slow", "Worker"),
      ],
      components: [
        component("Worker", {
          places: [place("Slot")],
          transitions: [transition("Tick")],
          parameters: [
            parameter("rate", { defaultValue: "3" }),
            parameter("enabled", {
              type: "boolean",
              defaultValue: "true",
            }),
          ],
        }),
      ],
    });

    const result = flatten({ definition });

    expect(result.sdcpn.places.map(({ id }) => id).sort()).toEqual([
      "Fast::Slot",
      "Slow::Slot",
    ]);
    expect(result.sdcpn.transitions.map(({ id }) => id).sort()).toEqual([
      "Fast::Tick",
      "Slow::Tick",
    ]);
    expect(result.sdcpn.parameters.map(({ id }) => id).sort()).toEqual([
      "Fast::enabled",
      "Fast::rate",
      "Slow::enabled",
      "Slow::rate",
    ]);
    expect(result.placeParameterValues.get("Fast::Slot")).toEqual({
      rate: 5,
      enabled: false,
    });
    expect(result.transitionParameterValues.get("Fast::Tick")).toEqual({
      rate: 5,
      enabled: false,
    });
    expect(result.placeParameterValues.get("Slow::Slot")).toEqual({
      rate: 3,
      enabled: true,
    });
  });

  it("flattens nested component instances into nested scoped IDs", () => {
    const definition = sdcpn({
      componentInstances: [componentInstance("Outer", "OuterComponent")],
      components: [
        component("OuterComponent", {
          places: [place("OuterPlace")],
          componentInstances: [componentInstance("Inner", "InnerComponent")],
        }),
        component("InnerComponent", {
          places: [place("Leaf")],
          transitions: [transition("LeafTransition")],
        }),
      ],
    });

    const result = flatten({ definition });

    expect(result.sdcpn.places.map(({ id }) => id).sort()).toEqual([
      "Outer::Inner::Leaf",
      "Outer::OuterPlace",
    ]);
    expect(result.sdcpn.transitions.map(({ id }) => id)).toEqual([
      "Outer::Inner::LeafTransition",
    ]);
  });

  it("throws when an instance references a missing component", () => {
    const definition = sdcpn({
      componentInstances: [componentInstance("Missing", "MissingComponent")],
    });

    expect(() => flatten({ definition })).toThrow(
      "references component ID `MissingComponent` which does not exist",
    );
  });

  it("throws when a component-port arc references a missing component instance", () => {
    const definition = sdcpn({
      transitions: [
        transition("Send", {
          outputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "MissingInstance",
                portPlaceId: "Port",
              },
              weight: 1,
            },
          ],
        }),
      ],
    });

    expect(() => flatten({ definition })).toThrow(
      "component instance ID `MissingInstance`",
    );
  });

  it("throws when a component-port arc references a missing component port", () => {
    const definition = sdcpn({
      transitions: [
        transition("Send", {
          outputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "Worker",
                portPlaceId: "MissingPort",
              },
              weight: 1,
            },
          ],
        }),
      ],
      componentInstances: [componentInstance("Worker", "WorkerComponent")],
      components: [component("WorkerComponent", { places: [place("Port")] })],
    });

    expect(() => flatten({ definition })).toThrow(
      "port place ID `MissingPort`",
    );
  });

  it("throws when a component-port arc references a non-port place", () => {
    const definition = sdcpn({
      transitions: [
        transition("Send", {
          outputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "Worker",
                portPlaceId: "Internal",
              },
              weight: 1,
            },
          ],
        }),
      ],
      componentInstances: [componentInstance("Worker", "WorkerComponent")],
      components: [
        component("WorkerComponent", { places: [place("Internal")] }),
      ],
    });

    expect(() => flatten({ definition })).toThrow(
      "only places marked `isPort` can be used as component ports",
    );
  });

  it("throws when component references form a cycle", () => {
    const definition = sdcpn({
      componentInstances: [componentInstance("Outer", "OuterComponent")],
      components: [
        component("OuterComponent", {
          componentInstances: [componentInstance("Inner", "InnerComponent")],
        }),
        component("InnerComponent", {
          componentInstances: [componentInstance("Again", "OuterComponent")],
        }),
      ],
    });

    expect(() => flatten({ definition })).toThrow(
      "Component cycle detected: `OuterComponent` -> `InnerComponent` -> `OuterComponent`",
    );
  });

  it("throws when IDs contain the component scope separator", () => {
    const definition = sdcpn({
      componentInstances: [componentInstance("Worker::One", "WorkerComponent")],
      components: [component("WorkerComponent", { places: [place("Slot")] })],
    });

    expect(() => flatten({ definition })).toThrow("scope separator `::`");
  });

  it("throws when duplicate component instance IDs produce duplicate flattened IDs", () => {
    const definition = sdcpn({
      componentInstances: [
        componentInstance("Worker", "WorkerComponent"),
        componentInstance("Worker", "WorkerComponent"),
      ],
      components: [component("WorkerComponent", { places: [place("Slot")] })],
    });

    expect(() => flatten({ definition })).toThrow(
      "duplicate places ID `Worker::Slot`",
    );
  });
});

describe("flattenComponentInstancesForSimulation with fusions", () => {
  const machine = () =>
    component("Machine", {
      places: [place("In", { isPort: true }), place("Out", { isPort: true })],
      transitions: [
        transition("Work", {
          inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Out", weight: 1 }],
        }),
      ],
    });

  it("fuses a root place with an instance port, keeping the root place's id", () => {
    const definition = sdcpn({
      places: [place("Buffer")],
      transitions: [
        transition("Feed", {
          outputArcs: [{ placeId: "Buffer", weight: 1 }],
        }),
      ],
      componentInstances: [componentInstance("M1", "Machine")],
      components: [machine()],
      fusions: [
        {
          id: "Belt",
          members: [
            { kind: "place", placeId: "Buffer" },
            {
              kind: "componentPort",
              componentInstanceId: "M1",
              portPlaceId: "In",
            },
          ],
        },
      ],
    });

    const result = flatten({ definition, initialMarking: { Buffer: 2 } });

    expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
      "Buffer",
      "M1::Out",
    ]);
    expect(
      result.sdcpn.transitions.find(({ id }) => id === "M1::Work")!.inputArcs,
    ).toEqual([{ placeId: "Buffer", weight: 1, type: "standard" }]);
    expect(result.initialMarking).toEqual({ Buffer: 2 });
    expect(result.placeParameterValues.has("M1::In")).toBe(false);
  });

  it("gives a fused place its anchor's marking over a merged port's, in either order", () => {
    const definition = sdcpn({
      places: [place("Buffer")],
      componentInstances: [componentInstance("M1", "Machine")],
      components: [machine()],
      fusions: [
        {
          id: "F1",
          members: [
            { kind: "place", placeId: "Buffer" },
            {
              kind: "componentPort",
              componentInstanceId: "M1",
              portPlaceId: "In",
            },
          ],
        },
      ],
    });
    const markingOf = (initialMarking: InitialMarking) =>
      flatten({ definition, initialMarking }).initialMarking;

    expect(markingOf({ "M1::In": 5, Buffer: 3 })).toEqual({ Buffer: 3 });
    expect(markingOf({ Buffer: 3, "M1::In": 5 })).toEqual({ Buffer: 3 });
    // Without one on the anchor, the port's marking is the fused place's.
    expect(markingOf({ "M1::In": 5 })).toEqual({ Buffer: 5 });
  });

  it("fuses two instance ports into one shared place", () => {
    const definition = sdcpn({
      componentInstances: [
        componentInstance("M1", "Machine"),
        componentInstance("M2", "Machine"),
      ],
      components: [machine()],
      fusions: [
        {
          id: "Conveyor",
          members: [
            {
              kind: "componentPort",
              componentInstanceId: "M1",
              portPlaceId: "Out",
            },
            {
              kind: "componentPort",
              componentInstanceId: "M2",
              portPlaceId: "In",
            },
          ],
        },
      ],
    });

    const result = flatten({ definition });

    // With no anchor, the shared place keeps the id of the fusion's first port.
    expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
      "M1::In",
      "M1::Out",
      "M2::Out",
    ]);
    expect(
      result.sdcpn.transitions.find(({ id }) => id === "M2::Work")!.inputArcs,
    ).toEqual([{ placeId: "M1::Out", weight: 1, type: "standard" }]);
  });

  it("applies fusions declared inside a component to the nested instances", () => {
    const definition = sdcpn({
      componentInstances: [componentInstance("Line1", "Line")],
      components: [
        machine(),
        component("Line", {
          places: [place("Feed", { isPort: true })],
          componentInstances: [componentInstance("M1", "Machine")],
          fusions: [
            {
              id: "F1",
              members: [
                { kind: "place", placeId: "Feed" },
                {
                  kind: "componentPort",
                  componentInstanceId: "M1",
                  portPlaceId: "In",
                },
              ],
            },
          ],
        }),
      ],
    });

    const result = flatten({ definition });

    expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
      "Line1::Feed",
      "Line1::M1::Out",
    ]);
    expect(
      result.sdcpn.transitions.find(({ id }) => id === "Line1::M1::Work")!
        .inputArcs[0]!.placeId,
    ).toBe("Line1::Feed");
  });

  it("rejects a fusion member that is not a port", () => {
    const definition = sdcpn({
      places: [place("Buffer")],
      componentInstances: [componentInstance("M1", "Machine")],
      components: [
        component("Machine", { places: [place("Hidden", { isPort: false })] }),
      ],
      fusions: [
        {
          id: "F1",
          members: [
            { kind: "place", placeId: "Buffer" },
            {
              kind: "componentPort",
              componentInstanceId: "M1",
              portPlaceId: "Hidden",
            },
          ],
        },
      ],
    });

    expect(() => flatten({ definition })).toThrow(
      /Fusion `F1` references component place `Hidden`, but only places marked `isPort`/,
    );
  });

  it("rejects a fusion that holds two places of its net", () => {
    const definition = sdcpn({
      places: [place("First"), place("Second")],
      fusions: [
        {
          id: "F1",
          members: [
            { kind: "place", placeId: "First" },
            { kind: "place", placeId: "Second" },
          ],
        },
      ],
      // An instance, so flattening does not take its shortcut.
      componentInstances: [componentInstance("M1", "Machine")],
      components: [machine()],
    });

    expect(() => flatten({ definition })).toThrow(
      /Fusion `F1` holds more than one place of its net/,
    );
  });

  it("rejects a fusion of a net with no instance, which has nothing to take a shortcut past", () => {
    const definition = sdcpn({
      places: [place("First"), place("Second")],
      fusions: [
        {
          id: "F1",
          members: [
            { kind: "place", placeId: "First" },
            { kind: "place", placeId: "Second" },
          ],
        },
      ],
    });

    expect(() => flatten({ definition })).toThrow(
      /Fusion `F1` holds more than one place of its net/,
    );
  });

  it("rejects two fusions of one net that share a member", () => {
    const port = {
      kind: "componentPort" as const,
      componentInstanceId: "M1",
      portPlaceId: "In",
    };
    const definition = sdcpn({
      places: [place("First"), place("Second")],
      componentInstances: [componentInstance("M1", "Machine")],
      components: [machine()],
      fusions: [
        {
          id: "F1",
          members: [{ kind: "place", placeId: "First" }, port],
        },
        {
          id: "F2",
          members: [{ kind: "place", placeId: "Second" }, port],
        },
      ],
    });

    expect(() => flatten({ definition })).toThrow(
      /Fusion `F2` shares a member with another fusion of its net/,
    );
  });

  it("keeps the id of an anchor inside a component that is no port", () => {
    const definition = sdcpn({
      componentInstances: [componentInstance("Line1", "Line")],
      components: [
        machine(),
        component("Line", {
          places: [place("Feed")],
          componentInstances: [componentInstance("M1", "Machine")],
          fusions: [
            {
              id: "Belt",
              members: [
                { kind: "place", placeId: "Feed" },
                {
                  kind: "componentPort",
                  componentInstanceId: "M1",
                  portPlaceId: "In",
                },
              ],
            },
          ],
        }),
      ],
    });

    const result = flatten({ definition });

    expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
      "Line1::Feed",
      "Line1::M1::Out",
    ]);
  });

  describe("dynamics on a fused port", () => {
    /** A bath whose port cools at the bath's own rate. */
    const bath = () =>
      component("Bath", {
        types: [
          {
            id: "Part",
            iconSlug: "circle",
            displayColor: "#000",
            elements: [{ id: "temperature", type: "real" }],
          },
        ],
        differentialEquations: [
          { id: "Cool", colorId: "Part", code: "", arity: 1 },
        ],
        parameters: [parameter("rate", { defaultValue: "2" })],
        places: [
          place("Pool", {
            isPort: true,
            colorId: "Part",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "Cool" }],
          }),
        ],
      });
    const poolOf = (instanceId: string) => ({
      kind: "componentPort" as const,
      componentInstanceId: instanceId,
      portPlaceId: "Pool",
    });

    it("runs a port's equations on the root place fused with it, with the instance's parameter values", () => {
      const definition = sdcpn({
        types: [
          {
            id: "Part",
            iconSlug: "circle",
            displayColor: "#000",
            elements: [{ id: "temperature", type: "real" }],
          },
        ],
        places: [place("Tank", { colorId: "Part" })],
        componentInstances: [
          componentInstance("B1", "Bath", { parameterValues: { rate: "5" } }),
        ],
        components: [bath()],
        fusions: [
          {
            id: "F1",
            members: [{ kind: "place", placeId: "Tank" }, poolOf("B1")],
          },
        ],
      });

      const result = flatten({
        definition,
        rootParameterValues: { rate: 99 },
      });

      expect(result.sdcpn.places.find(({ id }) => id === "Tank")).toMatchObject(
        {
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "B1::Cool" }],
        },
      );
      expect(result.placeParameterValues.get("Tank")).toEqual({ rate: 5 });
    });

    it("lets two instances of one component share a fused port that runs dynamics", () => {
      const definition = sdcpn({
        componentInstances: [
          componentInstance("B1", "Bath"),
          componentInstance("B2", "Bath"),
        ],
        components: [bath()],
        fusions: [{ id: "F1", members: [poolOf("B1"), poolOf("B2")] }],
      });

      const result = flatten({ definition });

      expect(result.sdcpn.places).toMatchObject([
        { id: "B1::Pool", dynamics: [{ differentialEquationId: "B1::Cool" }] },
      ]);
    });

    it("refuses the ports of two components that each define an equation under one id", () => {
      const kiln: Component = {
        ...bath(),
        id: "Kiln",
        differentialEquations: [
          {
            id: "Cool",
            colorId: "Part",
            code: "return { temperature: 1 };",
            arity: 1,
          },
        ],
      };
      const definition = sdcpn({
        componentInstances: [
          componentInstance("B1", "Bath"),
          componentInstance("K1", "Kiln"),
        ],
        components: [bath(), kiln],
        fusions: [{ id: "F1", members: [poolOf("B1"), poolOf("K1")] }],
      });

      expect(() => flatten({ definition })).toThrow(
        /Fusion `F1` joins places `B1::Pool` and `K1::Pool` that run different differential equations/,
      );
    });

    it("refuses a root place and a port whose component defines an equation under the id of the root's", () => {
      const definition = sdcpn({
        types: bath().types,
        differentialEquations: [
          {
            id: "Cool",
            colorId: "Part",
            code: "return { temperature: 1 };",
            arity: 1,
          },
        ],
        places: [
          place("Tank", {
            colorId: "Part",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "Cool" }],
          }),
        ],
        componentInstances: [componentInstance("B1", "Bath")],
        components: [bath()],
        fusions: [
          {
            id: "F1",
            members: [{ kind: "place", placeId: "Tank" }, poolOf("B1")],
          },
        ],
      });

      expect(() => flatten({ definition })).toThrow(
        /Fusion `F1` joins places `Tank` and `B1::Pool` that run different differential equations/,
      );
    });
  });

  describe("interfaces", () => {
    /** A stage signature: In consumed, Out produced, a rate parameter. */
    const stage = component("Stage", {
      interface: true,
      places: [
        place("In", { isPort: true, portDirection: "in" }),
        place("Out", { isPort: true, portDirection: "out" }),
      ],
      parameters: [parameter("rate")],
    });

    /** An implementation of the stage, with its ports, its parameter and a transition of its own. */
    const implementation = (id: string) =>
      component(id, {
        implements: ["Stage"],
        places: [place("In", { isPort: true }), place("Out", { isPort: true })],
        transitions: [
          transition(`${id}Work`, {
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
          }),
        ],
        parameters: [parameter("rate", { defaultValue: "1" })],
      });

    it("runs the document's default implementation for an instance of an interface", () => {
      const definition = sdcpn({
        transitions: [
          transition("Feed", {
            outputArcs: [
              {
                endpoint: {
                  kind: "componentPort",
                  componentInstanceId: "S1",
                  portPlaceId: "In",
                },
                weight: 1,
              },
            ],
          }),
        ],
        componentInstances: [componentInstance("S1", "Stage")],
        components: [stage, implementation("Fast")],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
      });

      const result = flatten({ definition });

      expect(result.sdcpn.components).toEqual([]);
      expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
        "S1::In",
        "S1::Out",
      ]);
      expect(result.sdcpn.transitions).toMatchObject([
        { id: "Feed", outputArcs: [{ placeId: "S1::In", weight: 1 }] },
        {
          id: "S1::FastWork",
          inputArcs: [{ placeId: "S1::In", weight: 1, type: "standard" }],
        },
      ]);
    });

    it("lets an instance choose its implementation over the document's default", () => {
      const definition = sdcpn({
        componentInstances: [
          componentInstance("S1", "Stage"),
          componentInstance("S2", "Stage", { implementation: { id: "Slow" } }),
        ],
        components: [stage, implementation("Fast"), implementation("Slow")],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
      });

      const result = flatten({ definition });

      expect(result.sdcpn.transitions.map(({ id }) => id)).toEqual([
        "S1::FastWork",
        "S2::SlowWork",
      ]);
    });

    it("throws for an instance of an interface with nothing bound", () => {
      const definition = sdcpn({
        componentInstances: [componentInstance("S1", "Stage")],
        components: [stage, implementation("Fast")],
      });

      expect(() => flatten({ definition })).toThrow(/no implementation to run/);
    });

    it("fuses through an interface port onto the implementation's port of the same id", () => {
      const definition = sdcpn({
        places: [place("Buffer")],
        componentInstances: [componentInstance("S1", "Stage")],
        components: [stage, implementation("Fast")],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
        fusions: [
          {
            id: "F1",
            members: [
              { kind: "place", placeId: "Buffer" },
              {
                kind: "componentPort",
                componentInstanceId: "S1",
                portPlaceId: "In",
              },
            ],
          },
        ],
      });

      const result = flatten({ definition });

      expect(result.sdcpn.places.map(({ id }) => id)).toEqual([
        "Buffer",
        "S1::Out",
      ]);
      expect(
        result.sdcpn.transitions.find(({ id }) => id === "S1::FastWork")!
          .inputArcs,
      ).toEqual([{ placeId: "Buffer", weight: 1, type: "standard" }]);
    });

    it("gives the implementation's parameter the value the instance sets for the interface's of the same id", () => {
      const definition = sdcpn({
        componentInstances: [
          componentInstance("S1", "Stage", {
            parameterValues: { rate: "5" },
          }),
        ],
        components: [stage, implementation("Fast")],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
      });

      const result = flatten({ definition });

      expect(result.sdcpn.parameters.map(({ id }) => id)).toEqual(["S1::rate"]);
      expect(result.transitionParameterValues.get("S1::FastWork")).toEqual({
        rate: 5,
      });
    });

    it("runs an instance that sets no value at the interface's default, not the implementation's", () => {
      const definition = sdcpn({
        componentInstances: [componentInstance("S1", "Stage")],
        components: [
          {
            ...stage,
            parameters: [parameter("rate", { defaultValue: "5" })],
          },
          implementation("Fast"),
        ],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
      });

      expect(
        flatten({ definition }).transitionParameterValues.get("S1::FastWork"),
      ).toEqual({ rate: 5 });
    });

    it("throws when the implementation's port holds another token type than the interface's", () => {
      const colour = (id: string, type: "real" | "integer") => ({
        id,
        iconSlug: "circle",
        displayColor: "#000",
        elements: [{ id: "x", type }],
      });
      const typed = (
        base: Component,
        colorId: string,
        type: "real" | "integer",
      ) =>
        component(base.id, {
          ...base,
          types: [colour(colorId, type)],
          places: base.places.map((port) => ({ ...port, colorId })),
        });
      const definition = sdcpn({
        componentInstances: [componentInstance("S1", "Stage")],
        components: [
          typed(stage, "Reals", "real"),
          typed(implementation("Fast"), "Integers", "integer"),
        ],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
      });

      expect(() => flatten({ definition })).toThrow(
        /`S1` cannot run `Fast`: Port In of Fast holds a different token type/,
      );
    });

    it("throws when an implementation runs inside itself, naming the components", () => {
      const nested = component("Fast", {
        ...implementation("Fast"),
        componentInstances: [componentInstance("Again", "Stage")],
      });
      const definition = sdcpn({
        componentInstances: [componentInstance("S1", "Stage")],
        components: [stage, nested],
        implementations: [
          { interface: { id: "Stage" }, component: { id: "Fast" } },
        ],
      });

      expect(() => flatten({ definition })).toThrow(
        "Component cycle detected: `Fast` -> `Fast`",
      );
    });

    it("throws when the implementation lacks a port of the interface", () => {
      const partial = component("Partial", {
        implements: ["Stage"],
        places: [place("In", { isPort: true })],
      });
      const definition = sdcpn({
        transitions: [
          transition("Drain", {
            inputArcs: [
              {
                endpoint: {
                  kind: "componentPort",
                  componentInstanceId: "S1",
                  portPlaceId: "Out",
                },
                weight: 1,
                type: "standard",
              },
            ],
          }),
        ],
        componentInstances: [
          componentInstance("S1", "Stage", {
            implementation: { id: "Partial" },
          }),
        ],
        components: [stage, partial],
      });

      expect(() => flatten({ definition })).toThrow(
        /`S1` cannot run `Partial`: Partial has no port Out/,
      );
    });

    it("checks an implementation once for its instance, however many fusions reach its ports", () => {
      const indices = Array.from({ length: 1000 }, (_, index) => index);
      const ports = () =>
        indices.map((index) => place(`P${index}`, { isPort: true }));
      const definition = sdcpn({
        places: indices.map((index) => place(`Root${index}`)),
        componentInstances: [componentInstance("W1", "Wide")],
        components: [
          component("Wide", { interface: true, places: ports() }),
          component("Impl", { implements: ["Wide"], places: ports() }),
        ],
        implementations: [
          { interface: { id: "Wide" }, component: { id: "Impl" } },
        ],
        fusions: indices.map((index) => ({
          id: `F${index}`,
          members: [
            { kind: "place", placeId: `Root${index}` },
            {
              kind: "componentPort",
              componentInstanceId: "W1",
              portPlaceId: `P${index}`,
            },
          ],
        })),
      });

      const started = Date.now();
      const result = flatten({ definition });
      const elapsedMs = Date.now() - started;

      expect(result.sdcpn.places.map(({ id }) => id)).toEqual(
        indices.map((index) => `Root${index}`),
      );
      // One check takes milliseconds; one for every fusion takes several
      // seconds.
      expect(elapsedMs).toBeLessThan(2_000);
    });

    it("runs many instances off a long list of defaults, with one read of the list", () => {
      const size = 10_000;
      const definition = sdcpn({
        componentInstances: Array.from({ length: size }, (_, index) =>
          componentInstance(`S${index}`, "Stage"),
        ),
        components: [stage, implementation("Fast")],
        implementations: [
          ...Array.from({ length: 25 * size }, (_, index) => ({
            interface: { id: `Other${index}` },
            component: { id: "Fast" },
          })),
          { interface: { id: "Stage" }, component: { id: "Fast" } },
          // Of two entries for one interface the first applies.
          { interface: { id: "Stage" }, component: { id: "Gone" } },
        ],
      });

      const started = Date.now();
      const result = flatten({ definition });
      const elapsedMs = Date.now() - started;

      expect(result.sdcpn.transitions).toHaveLength(size);
      expect(result.sdcpn.transitions[0]?.id).toBe("S0::FastWork");
      // One read of the list takes milliseconds; a search of it for every
      // instance takes several seconds.
      expect(elapsedMs).toBeLessThan(1_000);
    });

    it("checks what runs once for the instances bound alike, however many", () => {
      // Five thousand ports of one id on the interface, which all stand for
      // the implementation's one: nothing but the check grows with them.
      const wide = component("Wide", {
        interface: true,
        places: Array.from({ length: 5_000 }, () =>
          place("In", { isPort: true }),
        ),
      });
      const narrow = component("Narrow", {
        implements: ["Wide"],
        places: [place("In", { isPort: true })],
      });
      const instances = 2_000;
      const definition = sdcpn({
        componentInstances: Array.from({ length: instances }, (_, index) =>
          componentInstance(`S${index}`, "Wide"),
        ),
        components: [wide, narrow],
        implementations: [
          { interface: { id: "Wide" }, component: { id: "Narrow" } },
        ],
      });

      const started = Date.now();
      const result = flatten({ definition });
      const elapsedMs = Date.now() - started;

      expect(result.sdcpn.places).toHaveLength(instances);
      // A check of the interface's ports for every instance takes several
      // seconds.
      expect(elapsedMs).toBeLessThan(1_000);
    });

    it("reads an interface's token types once, however many instances of it run", () => {
      const size = 10_000;
      const weight = { id: "weight", type: "real" } as const;
      const color = (id: string): Color => ({
        id,
        iconSlug: "circle",
        displayColor: "#000",
        elements: [weight],
      });
      const typed = component("Typed", {
        interface: true,
        types: Array.from({ length: size }, (_, index) =>
          color(`Type${index}`),
        ),
        places: [place("In", { isPort: true, colorId: `Type${size - 1}` })],
      });
      const small = component("Small", {
        implements: ["Typed"],
        types: [color("Load")],
        places: [place("In", { isPort: true, colorId: "Load" })],
      });
      const instances = 5_000;
      const definition = sdcpn({
        componentInstances: Array.from({ length: instances }, (_, index) =>
          componentInstance(`S${index}`, "Typed", {
            implementation: { id: "Small" },
          }),
        ),
        components: [typed, small],
      });

      const started = Date.now();
      const result = flatten({ definition });
      const elapsedMs = Date.now() - started;

      expect(result.sdcpn.places).toHaveLength(instances);
      // A read of the interface's token types for every instance takes
      // several seconds.
      expect(elapsedMs).toBeLessThan(1_000);
    });
  });
});
