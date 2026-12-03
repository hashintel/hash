import { describe, expect, test } from "vitest";

import {
  gateLibrary,
  logistics,
  tankLibrary,
} from "../composition/libraries.test-helpers";
import { createJsonDocHandle } from "../handle";
import { createPetrinaut } from "../instance/instance";
import {
  componentInstanceSchema,
  componentSchema,
  maxComponentIconLength,
} from "../schemas/entity-schemas";
import { mutationActionInputSchemas } from "./action-schemas";
import { createPetrinautActions, updatePrunesReferences } from "./actions";

import type { ArcEndpoint, Component, SDCPN } from "../types/sdcpn";

const emptySDCPN: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const cloneSDCPN = (sdcpn: SDCPN): SDCPN =>
  // `structuredClone` is available as a global in both Node and DOM, but we will need to
  // configure TypeScript `types` to be at the intersection of both to avoid DOM dependencies in core.
  // For now we define the type inline to avoid that issue in tests, which run in Node but still need to clone SDCPN documents.
  (
    globalThis as typeof globalThis & {
      structuredClone: <Value>(value: Value) => Value;
    }
  ).structuredClone(sdcpn);

const createInstance = (initial: SDCPN = emptySDCPN) =>
  createPetrinaut({
    document: createJsonDocHandle({ initial: cloneSDCPN(initial) }),
  });

const callActionWithUnknownInput = <Input>(
  action: (input: Input) => void,
  input: unknown,
): void => {
  action(input as Input);
};

describe("Petrinaut core actions", () => {
  test("adds and updates places", () => {
    const instance = createInstance();

    instance.mutations.addPlace({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    instance.mutations.updatePlace({
      placeId: "Queue",
      update: {
        description: "Customers waiting",
        capacity: 4,
      },
    });
    instance.mutations.updatePlacePosition({
      placeId: "Queue",
      position: { x: 12, y: 24 },
    });

    expect(instance.definition.get().places).toEqual([
      {
        id: "Queue",
        description: "Customers waiting",
        capacity: 4,
        colorId: null,
        dynamicsEnabled: false,
        x: 12,
        y: 24,
      },
    ]);
  });

  test("refuses to add an entity under an id its net already has, whatever its kind", () => {
    const instance = createInstance();
    const { mutations } = instance;
    const place = {
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const transition = {
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate" as const,
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    };
    const taken = (id: string) =>
      `ID \`${id}\` already exists in the target net. An ID is unique among all the entities of its net.`;

    mutations.addPlace({ id: "Queue", ...place });
    mutations.addParameter({
      id: "rate",
      name: "Rate",
      type: "real",
      defaultValue: "1",
    });
    mutations.addMetric({ id: "throughput", code: "return 0;" });

    expect(() => mutations.addPlace({ id: "Queue", ...place })).toThrow(
      taken("Queue"),
    );
    expect(() =>
      mutations.addTransition({ id: "Queue", ...transition }),
    ).toThrow(taken("Queue"));
    expect(() =>
      mutations.addType({
        id: "Queue",
        iconSlug: "circle",
        displayColor: "#34a0fa",
        elements: [],
      }),
    ).toThrow(taken("Queue"));
    expect(() =>
      mutations.addDifferentialEquation({
        id: "Queue",
        colorId: null,
        code: "return {};",
        arity: 1,
      }),
    ).toThrow(taken("Queue"));
    expect(() =>
      mutations.addMetric({ id: "rate", code: "return 0;" }),
    ).toThrow(taken("rate"));
    expect(() =>
      mutations.addScenario({
        id: "throughput",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      }),
    ).toThrow(taken("throughput"));
    expect(() =>
      mutations.addParameter({
        id: "throughput",
        name: "Throughput",
        type: "real",
        defaultValue: "1",
      }),
    ).toThrow(taken("throughput"));

    // An id differs by its case, and one net's ids are not another's.
    mutations.addTransition({ id: "Rate", ...transition });
    mutations.addComponent({
      id: "Stage",
      places: [{ id: "Queue", ...place }],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    });
    mutations.addPlace({ id: "Rate", ...place, targetComponentId: "Stage" });
    expect(() =>
      mutations.addPlace({ id: "Queue", ...place, targetComponentId: "Stage" }),
    ).toThrow(taken("Queue"));

    const definition = instance.definition.get();
    expect(definition.places.map(({ id }) => id)).toEqual(["Queue"]);
    expect(definition.transitions.map(({ id }) => id)).toEqual(["Rate"]);
    expect(definition.components?.[0]?.places.map(({ id }) => id)).toEqual([
      "Queue",
      "Rate",
    ]);
  });

  test("removing a place also removes connected arcs", () => {
    const instance = createInstance({
      ...emptySDCPN,
      places: [
        {
          id: "Input",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "Output",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Move",
          inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Output", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "export default Lambda(() => true);",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
    });

    instance.mutations.removePlace({ placeId: "Input" });

    const definition = instance.definition.get();
    expect(definition.places.map((place) => place.id)).toEqual(["Output"]);
    expect(definition.transitions[0]!.inputArcs).toEqual([]);
    expect(definition.transitions[0]!.outputArcs).toEqual([
      { placeId: "Output", weight: 1 },
    ]);
  });

  test("updates arc endpoints granularly", () => {
    const instance = createInstance({
      ...emptySDCPN,
      places: [
        {
          id: "Input",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "Output",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 0,
        },
        {
          id: "NewInput",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 100,
        },
        {
          id: "NewOutput",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 100,
        },
      ],
      transitions: [
        {
          id: "Move",
          inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Output", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "export default Lambda(() => true);",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
    });

    instance.mutations.updateArcPlace({
      transitionId: "Move",
      arcDirection: "input",
      oldPlaceId: "Input",
      newPlaceId: "NewInput",
    });
    instance.mutations.updateArcPlace({
      transitionId: "Move",
      arcDirection: "output",
      oldPlaceId: "Output",
      newPlaceId: "NewOutput",
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      inputArcs: [{ placeId: "NewInput", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "NewOutput", weight: 1 }],
    });
  });

  test("adds and updates read input arcs", () => {
    const instance = createInstance({
      ...emptySDCPN,
      places: [
        {
          id: "Input",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
        {
          id: "Output",
          colorId: null,
          dynamicsEnabled: false,
          x: 100,
          y: 0,
        },
        {
          id: "RejectedOutput",
          colorId: null,
          dynamicsEnabled: false,
          x: 200,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Move",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "export default Lambda(() => true);",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
    });

    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "input",
      placeId: "Input",
      weight: 2,
      type: "read",
    });
    instance.mutations.updateArcType({
      transitionId: "Move",
      placeId: "Input",
      type: "standard",
    });
    instance.mutations.updateArcType({
      transitionId: "Move",
      placeId: "Input",
      type: "read",
    });
    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "output",
      placeId: "Output",
      weight: 3,
    });

    expect(() =>
      callActionWithUnknownInput(instance.mutations.addArc, {
        transitionId: "Move",
        arcDirection: "output",
        placeId: "RejectedOutput",
        weight: 1,
        type: "read",
      }),
    ).toThrow();

    expect(instance.definition.get().transitions[0]).toMatchObject({
      inputArcs: [{ placeId: "Input", weight: 2, type: "read" }],
      outputArcs: [{ placeId: "Output", weight: 3 }],
    });
  });

  test("loads default transition kernel code when adding a typed output arc", () => {
    const instance = createInstance({
      ...emptySDCPN,
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [{ id: "mass", type: "real" }],
        },
      ],
      places: [
        {
          id: "Output",
          colorId: "Particle",
          dynamicsEnabled: false,
          x: 100,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Move",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
    });

    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "output",
      placeId: "Output",
      weight: 2,
    });

    const transitionKernelCode =
      instance.definition.get().transitions[0]!.transitionKernelCode;

    expect(transitionKernelCode).not.toContain("export default");
    expect(transitionKernelCode).toContain("return {");
    expect(transitionKernelCode).toContain("Output: [");
    expect(transitionKernelCode.match(/mass: 0/g)).toHaveLength(2);
  });

  test("loads default transition kernel code for typed component-port outputs", () => {
    const instance = createInstance({
      ...emptySDCPN,
      transitions: [
        {
          id: "Move",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
      componentInstances: [
        {
          id: "ReusableInstance",
          component: { id: "ReusableComponent" },
          parameterValues: {},
          x: 100,
          y: 100,
        },
      ],
      components: [
        {
          id: "ReusableComponent",
          places: [
            {
              id: "PortOutput",
              colorId: "Particle",
              dynamicsEnabled: false,
              isPort: true,
              x: 100,
              y: 0,
            },
          ],
          transitions: [],
          types: [
            {
              id: "Particle",
              iconSlug: "circle",
              displayColor: "#34a0fa",
              elements: [{ id: "mass", type: "real" }],
            },
          ],
          differentialEquations: [],
          parameters: [],
          componentInstances: [],
        },
      ],
    });

    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "output",
      endpoint: {
        kind: "componentPort",
        componentInstanceId: "ReusableInstance",
        portPlaceId: "PortOutput",
      },
      weight: 1,
    });

    const transitionKernelCode =
      instance.definition.get().transitions[0]!.transitionKernelCode;

    expect(transitionKernelCode).not.toContain("export default");
    expect(transitionKernelCode).toContain("return {");
    expect(transitionKernelCode).toContain("PortOutput: [");
    expect(transitionKernelCode).toContain("mass: 0");
  });

  test("does not replace existing transition kernel code when adding a typed output arc", () => {
    const existingKernelCode =
      "export default TransitionKernel(() => ({ Output: [{ mass: 42 }] }));";
    const instance = createInstance({
      ...emptySDCPN,
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [{ id: "mass", type: "real" }],
        },
      ],
      places: [
        {
          id: "Output",
          colorId: "Particle",
          dynamicsEnabled: false,
          x: 100,
          y: 0,
        },
        {
          id: "OtherOutput",
          colorId: "Particle",
          dynamicsEnabled: false,
          x: 200,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Move",
          inputArcs: [],
          outputArcs: [{ placeId: "Output", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: existingKernelCode,
          x: 50,
          y: 0,
        },
      ],
    });

    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "output",
      placeId: "OtherOutput",
      weight: 1,
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      transitionKernelCode: existingKernelCode,
    });
  });

  /**
   * A net of `transitionCount` transitions that write a kernel into the
   * coloured place `Output1`, all but the last, which writes into the
   * coloured place `Output2`.
   */
  const netOfKernels = (transitionCount: number): SDCPN => ({
    ...emptySDCPN,
    types: [
      {
        id: "Particle",
        iconSlug: "circle",
        displayColor: "#34a0fa",
        elements: [{ id: "mass", type: "real" }],
      },
    ],
    places: ["Output1", "Output2"].map((id) => ({
      id,
      colorId: "Particle",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    })),
    transitions: Array.from({ length: transitionCount }, (_, index) => ({
      id: `Move${index}`,
      inputArcs: [],
      outputArcs: [
        {
          placeId: index === transitionCount - 1 ? "Output2" : "Output1",
          weight: 1,
        },
      ],
      lambdaType: "predicate" as const,
      lambdaCode: "",
      transitionKernelCode: "export default TransitionKernel(() => ({}));",
      x: 0,
      y: 0,
    })),
  });

  test("settles every transition of the net when a place loses its colour", () => {
    const instance = createInstance(netOfKernels(3));

    instance.mutations.updatePlace({
      placeId: "Output1",
      update: { colorId: null },
    });

    expect(
      instance.definition
        .get()
        .transitions.map(
          ({ transitionKernelCode }) => transitionKernelCode !== "",
        ),
    ).toEqual([false, false, true]);
  });

  test("a change of a place reads the places of the net as often for 250 transitions as for 2", () => {
    const placeListReadsToDescribe = (transitionCount: number): number => {
      const { places, ...rest } = netOfKernels(transitionCount);
      let placeListReads = 0;
      const sdcpn = Object.defineProperty(rest, "places", {
        enumerable: true,
        get: () => {
          placeListReads += 1;
          return places;
        },
      }) as SDCPN;

      createPetrinautActions((change) => change(sdcpn)).updatePlace({
        placeId: "Output1",
        update: { description: "Described" },
      });

      expect(places[0]!.description).toBe("Described");
      return placeListReads;
    };

    expect(placeListReadsToDescribe(250)).toBe(placeListReadsToDescribe(2));
  });

  test("adds, validates, and cleans up component-port arcs", () => {
    const instance = createInstance({
      ...emptySDCPN,
      transitions: [
        {
          id: "Move",
          inputArcs: [],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "export default Lambda(() => true);",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
      componentInstances: [
        {
          id: "ReusableInstance",
          component: { id: "ReusableComponent" },
          parameterValues: {},
          x: 100,
          y: 100,
        },
      ],
      components: [
        {
          id: "ReusableComponent",
          places: [
            {
              id: "InputPort",
              colorId: null,
              dynamicsEnabled: false,
              isPort: true,
              x: 0,
              y: 0,
            },
            {
              id: "OutputPort",
              colorId: null,
              dynamicsEnabled: false,
              isPort: true,
              x: 100,
              y: 0,
            },
            {
              id: "Internal",
              colorId: null,
              dynamicsEnabled: false,
              x: 200,
              y: 0,
            },
          ],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
          componentInstances: [],
        },
      ],
    });

    const inputEndpoint = {
      kind: "componentPort" as const,
      componentInstanceId: "ReusableInstance",
      portPlaceId: "OutputPort",
    };
    const outputEndpoint = {
      kind: "componentPort" as const,
      componentInstanceId: "ReusableInstance",
      portPlaceId: "InputPort",
    };

    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "output",
      endpoint: outputEndpoint,
      weight: 2,
    });
    instance.mutations.addArc({
      transitionId: "Move",
      arcDirection: "input",
      endpoint: inputEndpoint,
      weight: 1,
      type: "read",
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      inputArcs: [{ endpoint: inputEndpoint, weight: 1, type: "read" }],
      outputArcs: [{ endpoint: outputEndpoint, weight: 2 }],
    });

    expect(() =>
      instance.mutations.addArc({
        transitionId: "Move",
        arcDirection: "output",
        endpoint: {
          kind: "componentPort",
          componentInstanceId: "ReusableInstance",
          portPlaceId: "Internal",
        },
        weight: 1,
      }),
    ).toThrow("only places marked `isPort` can be used as component ports");

    instance.mutations.removePlace({
      targetComponentId: "ReusableComponent",
      placeId: "InputPort",
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      inputArcs: [{ endpoint: inputEndpoint, weight: 1, type: "read" }],
      outputArcs: [],
    });

    instance.mutations.removeComponentInstance({
      instanceId: "ReusableInstance",
    });

    expect(instance.definition.get().componentInstances).toEqual([]);
    expect(instance.definition.get().transitions[0]).toMatchObject({
      inputArcs: [],
      outputArcs: [],
    });
  });

  test("adds, updates, removes, and moves type elements granularly", () => {
    const instance = createInstance({
      ...emptySDCPN,
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [
            { id: "mass", type: "real" },
            { id: "velocity", type: "real" },
          ],
        },
      ],
    });

    instance.mutations.addTypeElement({
      typeId: "Particle",
      element: { id: "charge", type: "integer" },
    });
    instance.mutations.updateTypeElement({
      typeId: "Particle",
      elementId: "mass",
      update: { type: "integer" },
    });
    instance.mutations.renameEntity({
      kind: "typeElement",
      ownerId: "Particle",
      id: "mass",
      to: "mass_kg",
    });
    expect(() =>
      instance.mutations.addTypeElement({
        typeId: "Particle",
        element: { id: "velocity", type: "integer" },
      }),
    ).toThrow(
      "Token attribute ID `velocity` already exists in token type `Particle`.",
    );
    instance.mutations.moveTypeElement({
      typeId: "Particle",
      elementId: "charge",
      toIndex: 1,
    });
    instance.mutations.removeTypeElement({
      typeId: "Particle",
      elementId: "velocity",
    });

    expect(instance.definition.get().types[0]!.elements).toEqual([
      { id: "mass_kg", type: "integer" },
      { id: "charge", type: "integer" },
    ]);
  });

  test("deleteItemsByIds removes referenced types and equations", () => {
    const instance = createInstance({
      ...emptySDCPN,
      places: [
        {
          id: "Dynamic",
          colorId: "Particle",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "Motion" }],
          x: 0,
          y: 0,
        },
      ],
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [],
        },
      ],
      differentialEquations: [
        {
          arity: 1,
          id: "Motion",
          colorId: "Particle",
          code: "export default Dynamics((token) => ({}));",
        },
      ],
    });

    instance.mutations.deleteItemsByIds({
      items: [
        { type: "type", id: "Particle" },
        { type: "differentialEquation", id: "Motion" },
      ],
    });

    const definition = instance.definition.get();
    expect(definition.types).toEqual([]);
    expect(definition.differentialEquations).toEqual([]);
    expect(definition.places[0]!.colorId).toBeNull();
    expect(definition.places[0]!.dynamics).toEqual([]);
  });

  test("deleteItemsByIds removes a metric from the document, whichever net it aims at", () => {
    const instance = createInstance();
    instance.mutations.addComponent({
      id: "ReusableComponent",
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
      componentInstances: [],
    });
    instance.mutations.addMetric({ id: "kept", code: "return 0;" });
    instance.mutations.addMetric({ id: "deleted", code: "return 1;" });

    instance.mutations.deleteItemsByIds({
      items: [{ type: "metric", id: "deleted" }],
      targetComponentId: "ReusableComponent",
    });

    expect(
      instance.definition.get().metrics?.map((metric) => metric.id),
    ).toEqual(["kept"]);
  });

  test("composes further equations into a place and validates their colour", () => {
    const instance = createInstance();
    instance.mutations.addType({
      id: "Particle",
      iconSlug: "circle",
      displayColor: "#34a0fa",
      elements: [{ id: "x", type: "real" }],
    });
    instance.mutations.addType({
      id: "Other",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ id: "y", type: "real" }],
    });
    instance.mutations.addDifferentialEquation({
      id: "Drift",
      colorId: "Particle",
      code: "return { x: 1 };",
      arity: 1,
    });
    instance.mutations.addDifferentialEquation({
      id: "Pull",
      colorId: "Particle",
      code: "return [{ x: 1 }, { x: -1 }];",
      arity: 2,
    });
    instance.mutations.addDifferentialEquation({
      id: "OtherPull",
      colorId: "Other",
      code: "return [{ y: 1 }, { y: -1 }];",
      arity: 2,
    });
    instance.mutations.addPlace({
      id: "Space",
      colorId: "Particle",
      dynamicsEnabled: true,
      dynamics: [
        { differentialEquationId: "Drift" },
        { differentialEquationId: "Pull" },
      ],
      x: 0,
      y: 0,
    });

    expect(instance.definition.get().places[0]).toMatchObject({
      dynamics: [
        { differentialEquationId: "Drift" },
        { differentialEquationId: "Pull" },
      ],
    });
    expect(instance.definition.get().differentialEquations[1]).toMatchObject({
      id: "Pull",
      arity: 2,
    });

    expect(() =>
      instance.mutations.updatePlace({
        placeId: "Space",
        update: { dynamics: [{ differentialEquationId: "OtherPull" }] },
      }),
    ).toThrow(/colorId/);
    expect(() =>
      instance.mutations.updatePlace({
        placeId: "Space",
        update: { dynamics: [{ differentialEquationId: "Missing" }] },
      }),
    ).toThrow(/does not exist/);
    expect(() =>
      instance.mutations.updateDifferentialEquation({
        equationId: "Pull",
        update: { arity: 0 },
      }),
    ).toThrow();

    instance.mutations.removeDifferentialEquation({ equationId: "Pull" });
    expect(instance.definition.get().places[0]).toMatchObject({
      dynamics: [{ differentialEquationId: "Drift" }],
    });

    instance.mutations.removeDifferentialEquation({ equationId: "Drift" });
    expect(instance.definition.get().places[0]).toMatchObject({
      dynamics: [],
    });
  });

  test("does not mutate readonly instances", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({ initial: cloneSDCPN(emptySDCPN) }),
      readonly: true,
    });

    instance.mutations.addPlace({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    expect(instance.definition.get().places).toEqual([]);
  });

  test("honors disabled extension capabilities", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: cloneSDCPN(emptySDCPN),
        capabilities: {
          disabledExtensions: [
            "colors",
            "stochasticity",
            "dynamics",
            "parameters",
          ],
        },
      }),
    });

    instance.mutations.addType({
      id: "Particle",
      iconSlug: "circle",
      displayColor: "#34a0fa",
      elements: [],
    });
    instance.mutations.addDifferentialEquation({
      arity: 1,
      id: "Motion",
      colorId: "Particle",
      code: "export default Dynamics((token) => ({}));",
    });
    instance.mutations.addPlace({
      id: "Dynamic",
      colorId: "Particle",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Motion" }],
      visualizerCode: "return <Visualizer.Svg />;",
      x: 0,
      y: 0,
    });
    instance.mutations.addTransition({
      id: "Move",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "export default Lambda(() => 1);",
      transitionKernelCode: "export default TransitionKernel(() => ({}));",
      x: 0,
      y: 0,
    });
    instance.mutations.addParameter({
      id: "rate",
      name: "Rate",
      type: "real",
      defaultValue: "1",
    });

    const definition = instance.definition.get();
    expect(definition.types).toEqual([]);
    expect(definition.differentialEquations).toEqual([]);
    expect(definition.parameters).toEqual([]);
    expect(definition.places[0]).toMatchObject({
      colorId: null,
      dynamicsEnabled: false,
    });
    expect(definition.places[0]).not.toHaveProperty("visualizerCode");
    expect(definition.transitions[0]).toMatchObject({
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
    });
  });

  test("keeps predicate lambda code when stochasticity is disabled but coloured inputs exist", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: cloneSDCPN({
          ...emptySDCPN,
          types: [
            {
              id: "Particle",
              iconSlug: "circle",
              displayColor: "#34a0fa",
              elements: [{ id: "mass", type: "real" }],
            },
          ],
          places: [
            {
              id: "Input",
              colorId: "Particle",
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
        }),
        capabilities: {
          disabledExtensions: ["stochasticity"],
        },
      }),
    });

    instance.mutations.addTransition({
      id: "Move",
      inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "export default Lambda((input) => input.Input[0].mass > 0);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      lambdaType: "predicate",
      lambdaCode: "export default Lambda((input) => input.Input[0].mass > 0);",
    });
  });

  test("clears predicate lambda code when stochasticity is disabled and no coloured standard/read input exists", () => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: cloneSDCPN({
          ...emptySDCPN,
          places: [
            {
              id: "Input",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
        }),
        capabilities: {
          disabledExtensions: ["stochasticity"],
        },
      }),
    });

    instance.mutations.addTransition({
      id: "Move",
      inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "export default Lambda(() => true);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      lambdaType: "predicate",
      lambdaCode: "",
    });
  });

  test("validates add action inputs before mutating", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.addPlace({
        id: "",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      }),
    ).toThrow();

    expect(instance.definition.get().places).toEqual([]);
  });

  test("validates callback-updated entities", () => {
    const instance = createInstance();

    instance.mutations.addPlace({
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });

    expect(() =>
      instance.mutations.updatePlace({
        placeId: "Queue",
        update: {
          capacity: -1,
        },
      }),
    ).toThrow();
    expect(instance.definition.get().places[0]).not.toHaveProperty("capacity");
  });

  test("rejects over-wide update action payloads", () => {
    const instance = createInstance();

    expect(() =>
      callActionWithUnknownInput(instance.mutations.updatePlace, {
        placeId: "Queue",
        update: { id: "Backlog" },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updatePlace, {
        placeId: "Queue",
        update: { x: 10 },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateTransition, {
        transitionId: "Serve",
        update: { inputArcs: [] },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateTransition, {
        transitionId: "Serve",
        update: { y: 10 },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateType, {
        typeId: "Particle",
        update: { elements: [] },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateTypeElement, {
        typeId: "Particle",
        elementId: "mass",
        update: { id: "weight" },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(
        instance.mutations.updateDifferentialEquation,
        {
          equationId: "Motion",
          update: { id: "Drift" },
        },
      ),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateParameter, {
        parameterId: "rate",
        update: { id: "speed" },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateScenario, {
        scenarioId: "baseline",
        update: { id: "stress" },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateMetric, {
        metricId: "throughput",
        update: { id: "latency" },
      }),
    ).toThrow();
  });

  test("no update takes an id or a name, except the label of a parameter", () => {
    const refuses = (
      action: keyof typeof mutationActionInputSchemas,
      input: Record<string, unknown>,
    ) => !mutationActionInputSchemas[action].safeParse(input).success;

    // Each input is taken once the field in question is left out.
    const updates: [
      keyof typeof mutationActionInputSchemas,
      Record<string, unknown>,
      string[],
    ][] = [
      ["updatePlace", { placeId: "Queue" }, ["id", "name"]],
      ["updateTransition", { transitionId: "Serve" }, ["id", "name"]],
      ["updateType", { typeId: "Particle" }, ["id", "name"]],
      [
        "updateTypeElement",
        { typeId: "Particle", elementId: "mass" },
        ["id", "name", "elementId"],
      ],
      ["updateDifferentialEquation", { equationId: "Motion" }, ["id", "name"]],
      ["updateParameter", { parameterId: "rate" }, ["id", "variableName"]],
      ["updateScenario", { scenarioId: "baseline" }, ["id", "name"]],
      ["updateMetric", { metricId: "throughput" }, ["id", "name"]],
      ["updateComponent", { componentId: "Stage" }, ["id", "name"]],
      ["updateComponentInstance", { instanceId: "Stage1" }, ["id", "name"]],
      ["updateFusion", { fusionId: "Belt" }, ["id", "name"]],
    ];

    for (const [action, target, refusedFields] of updates) {
      expect(refuses(action, { ...target, update: {} }), action).toBe(false);
      for (const field of refusedFields) {
        expect(
          refuses(action, { ...target, update: { [field]: "Renamed" } }),
          `${action} ${field}`,
        ).toBe(true);
      }
    }

    expect(
      refuses("updateParameter", {
        parameterId: "rate",
        update: { name: "Arrival rate" },
      }),
    ).toBe(false);
  });

  test("validates granular arc and type element action inputs", () => {
    const instance = createInstance({
      ...emptySDCPN,
      transitions: [
        {
          id: "Move",
          inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "export default Lambda(() => true);",
          transitionKernelCode: "",
          x: 50,
          y: 0,
        },
      ],
      types: [
        {
          id: "Particle",
          iconSlug: "circle",
          displayColor: "#34a0fa",
          elements: [{ id: "mass", type: "real" }],
        },
      ],
    });

    expect(() =>
      instance.mutations.updateArcPlace({
        transitionId: "Move",
        arcDirection: "input",
        oldPlaceId: "Input",
        newPlaceId: "",
      }),
    ).toThrow();
    expect(() =>
      instance.mutations.addTypeElement({
        typeId: "Particle",
        element: { id: "", type: "real" },
      }),
    ).toThrow();
    expect(() =>
      instance.mutations.moveTypeElement({
        typeId: "Particle",
        elementId: "mass",
        toIndex: -1,
      }),
    ).toThrow();

    expect(instance.definition.get().transitions[0]!.inputArcs).toEqual([
      { placeId: "Input", weight: 1, type: "standard" },
    ]);
    expect(instance.definition.get().types[0]!.elements).toEqual([
      { id: "mass", type: "real" },
    ]);
  });

  test("holds the id of each kind to its case in action inputs", () => {
    const instance = createInstance();
    const place = { colorId: null, dynamicsEnabled: false, x: 0, y: 0 };
    const transition = {
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate" as const,
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    };

    expect(() =>
      instance.mutations.addPlace({ id: "invalid place name", ...place }),
    ).toThrow(/The ID of a place is written in PascalCase/u);
    expect(() =>
      instance.mutations.addTransition({ id: "Display Name", ...transition }),
    ).toThrow(/The ID of a transition is written in PascalCase/u);
    expect(() =>
      instance.mutations.addParameter({
        id: "ArrivalRate",
        name: "Arrival rate",
        type: "real",
        defaultValue: "1",
      }),
    ).toThrow(/The ID of a parameter is written in snake_case/u);
    expect(() =>
      instance.mutations.addType({
        id: "Job",
        iconSlug: "circle",
        displayColor: "#34a0fa",
        elements: [{ id: "Priority", type: "integer" }],
      }),
    ).toThrow(/The ID of a dimension is written in snake_case/u);
    expect(() =>
      instance.mutations.addPlace({ id: "A".repeat(33), ...place }),
    ).toThrow(/32 characters at most/u);
    expect(() =>
      instance.mutations.addMetric({ id: "true", code: "return 0;" }),
    ).toThrow(/is a word code reads as something else/u);

    expect(() =>
      instance.mutations.addTransition({ id: "DisplayName", ...transition }),
    ).not.toThrow();
    expect(() =>
      instance.mutations.addParameter({
        id: "arrival_rate",
        name: "Arrival rate (per hour)",
        type: "real",
        defaultValue: "1",
      }),
    ).not.toThrow();

    const definition = instance.definition.get();
    expect(definition.places).toEqual([]);
    expect(definition.types).toEqual([]);
    expect(definition.transitions.map(({ id }) => id)).toEqual(["DisplayName"]);
    expect(definition.parameters.map(({ id }) => id)).toEqual(["arrival_rate"]);
  });

  test("preserves scenario-specific validation in action inputs", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.addScenario({
        id: "baseline",
        scenarioParameters: [
          { type: "real", id: "launch_rate", default: 1 },
          { type: "integer", id: "launch_rate", default: 2 },
        ],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      }),
    ).toThrow();

    expect(() =>
      instance.mutations.addScenario({
        id: "baseline",
        scenarioParameters: [{ type: "real", id: "LaunchRate", default: 1 }],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      }),
    ).toThrow();
  });

  test("adds optional root collections when they are initially absent", () => {
    const instance = createInstance();

    instance.mutations.addScenario({
      id: "baseline",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    });
    instance.mutations.addMetric({
      id: "throughput",
      code: "return 0;",
    });
    instance.mutations.addComponent({
      id: "ReusableComponent",
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
      componentInstances: [],
    });

    expect(instance.definition.get().scenarios).toEqual([
      {
        id: "baseline",
        scenarioParameters: [],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ]);
    expect(instance.definition.get().metrics).toEqual([
      {
        id: "throughput",
        code: "return 0;",
      },
    ]);
    expect(instance.definition.get().components).toEqual([
      {
        id: "ReusableComponent",
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
        componentInstances: [],
      },
    ]);
  });

  test("targets place mutations at a component when targetComponentId is provided", () => {
    const instance = createInstance();

    instance.mutations.addComponent({
      id: "ReusableComponent",
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
      componentInstances: [],
    });
    instance.mutations.addPlace({
      targetComponentId: "ReusableComponent",
      id: "Input",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    instance.mutations.updatePlace({
      targetComponentId: "ReusableComponent",
      placeId: "Input",
      update: { isPort: true },
    });

    const definition = instance.definition.get();
    expect(definition.places).toEqual([]);
    expect(definition.components?.[0]?.places).toEqual([
      {
        id: "Input",
        colorId: null,
        dynamicsEnabled: false,
        isPort: true,
        x: 0,
        y: 0,
      },
    ]);
  });

  test("names an id as written in errors about it", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.addArc({
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queu",
        weight: 1,
      }),
    ).toThrow("Arc references place ID `queu` which does not exist");
  });
});

describe("Petrinaut core fusion actions", () => {
  const portPlace = (id: string) => ({
    id,
    colorId: null,
    dynamicsEnabled: false,
    isPort: true,
    x: 0,
    y: 0,
  });

  const composed = (): SDCPN => ({
    // Lists of its own: tests push onto them.
    ...cloneSDCPN(emptySDCPN),
    places: [
      {
        id: "Buffer",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    components: [
      {
        id: "Machine",
        places: [portPlace("In"), portPlace("Out")],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    ],
    componentInstances: [
      {
        id: "M1",
        component: { id: "Machine" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
      {
        id: "M2",
        component: { id: "Machine" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
  });

  const port = (instanceId: string, portPlaceId: string) => ({
    kind: "componentPort" as const,
    componentInstanceId: instanceId,
    portPlaceId,
  });

  test("adds a fusion and merges fusions that share a member", () => {
    const instance = createInstance(composed());

    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    instance.mutations.addFusion({
      id: "Link",
      members: [port("M1", "In"), port("M2", "In")],
    });

    expect(instance.definition.get().fusions).toEqual([
      {
        id: "Link",
        members: [
          port("M1", "In"),
          port("M2", "In"),
          { kind: "place", placeId: "Buffer" },
        ],
      },
    ]);
  });

  test("gives a fusion added without an id `FusionN`, with the lowest number free in its net", () => {
    const instance = createInstance(composed());
    const ids = () => instance.definition.get().fusions?.map(({ id }) => id);

    instance.mutations.addFusion({
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    instance.mutations.addFusion({
      members: [port("M1", "Out"), port("M2", "In")],
    });
    expect(ids()).toEqual(["Fusion1", "Fusion2"]);

    instance.mutations.removeFusion({ fusionId: "Fusion1" });
    instance.mutations.addFusion({
      members: [{ kind: "place", placeId: "Buffer" }, port("M2", "Out")],
    });
    expect(ids()).toEqual(["Fusion2", "Fusion1"]);
  });

  test("gives a fusion that absorbs another the number the other leaves free", () => {
    const instance = createInstance(composed());

    instance.mutations.addFusion({
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    instance.mutations.addFusion({
      members: [port("M1", "In"), port("M2", "In")],
    });

    expect(instance.definition.get().fusions?.map(({ id }) => id)).toEqual([
      "Fusion1",
    ]);
  });

  test("keeps the id a fusion is added with, and numbers around it and around the other ids of the net", () => {
    const definition = composed();
    definition.places.push({ ...definition.places[0]!, id: "Fusion2" });
    const instance = createInstance(definition);

    instance.mutations.addFusion({
      id: "Fusion1",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    instance.mutations.addFusion({
      members: [port("M1", "Out"), port("M2", "In")],
    });

    expect(instance.definition.get().fusions?.map(({ id }) => id)).toEqual([
      "Fusion1",
      "Fusion3",
    ]);
  });

  test("refuses a fusion under an id its net already has", () => {
    const instance = createInstance(composed());
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });

    for (const id of ["Joint", "Buffer", "M2"]) {
      expect(() =>
        instance.mutations.addFusion({
          id,
          members: [port("M1", "Out"), port("M2", "In")],
        }),
      ).toThrow(`ID \`${id}\` already exists in the target net.`);
    }
    expect(instance.definition.get().fusions).toHaveLength(1);
  });

  test("adds and removes members, dropping a fusion left with one", () => {
    const instance = createInstance(composed());

    instance.mutations.addFusion({
      id: "Joint",
      members: [port("M1", "Out"), port("M2", "In")],
    });
    instance.mutations.addFusionMember({
      fusionId: "Joint",
      member: { kind: "place", placeId: "Buffer" },
    });
    expect(instance.definition.get().fusions?.[0]?.members).toHaveLength(3);

    instance.mutations.removeFusionMember({
      fusionId: "Joint",
      member: port("M2", "In"),
    });
    instance.mutations.removeFusionMember({
      fusionId: "Joint",
      member: { kind: "place", placeId: "Buffer" },
    });
    expect(instance.definition.get().fusions).toBeUndefined();
  });

  test("replaces a member in one change, keeping a fusion of two", () => {
    const instance = createInstance(composed());
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });

    instance.mutations.replaceFusionMember({
      fusionId: "Joint",
      member: port("M1", "In"),
      replacement: port("M2", "In"),
    });

    expect(instance.definition.get().fusions).toEqual([
      {
        id: "Joint",
        members: [{ kind: "place", placeId: "Buffer" }, port("M2", "In")],
      },
    ]);
    instance.handle.history!.undo();
    expect(instance.definition.get().fusions?.[0]?.members).toEqual([
      { kind: "place", placeId: "Buffer" },
      port("M1", "In"),
    ]);
  });

  test("replaces a member with one of another fusion, which it absorbs", () => {
    const instance = createInstance(composed());
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    instance.mutations.addFusion({
      id: "Link",
      members: [port("M1", "Out"), port("M2", "In")],
    });

    instance.mutations.replaceFusionMember({
      fusionId: "Joint",
      member: port("M1", "In"),
      replacement: port("M2", "In"),
    });

    expect(instance.definition.get().fusions).toEqual([
      {
        id: "Joint",
        members: [
          { kind: "place", placeId: "Buffer" },
          port("M1", "Out"),
          port("M2", "In"),
        ],
      },
    ]);
  });

  test("refuses to replace a member the fusion does not hold, or with a second anchor", () => {
    const definition = composed();
    definition.places.push({ ...definition.places[0]!, id: "Store" });
    const instance = createInstance(definition);
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });

    expect(() =>
      instance.mutations.replaceFusionMember({
        fusionId: "Joint",
        member: port("M2", "In"),
        replacement: port("M2", "Out"),
      }),
    ).toThrow("does not hold the member to replace");
    // Replacing a member with one the fusion holds would be a removal.
    expect(() =>
      instance.mutations.replaceFusionMember({
        fusionId: "Joint",
        member: port("M1", "In"),
        replacement: { kind: "place", placeId: "Buffer" },
      }),
    ).toThrow("already holds the replacement");
    expect(instance.definition.get().fusions?.[0]?.members).toHaveLength(2);
    expect(() =>
      instance.mutations.replaceFusionMember({
        fusionId: "Joint",
        member: port("M1", "In"),
        replacement: { kind: "place", placeId: "Store" },
      }),
    ).toThrow();
    expect(() =>
      instance.mutations.replaceFusionMember({
        fusionId: "Missing",
        member: port("M1", "In"),
        replacement: port("M2", "In"),
      }),
    ).toThrow("does not exist in the target net");

    // The anchor itself gives way to another place.
    instance.mutations.replaceFusionMember({
      fusionId: "Joint",
      member: { kind: "place", placeId: "Buffer" },
      replacement: { kind: "place", placeId: "Store" },
    });
    expect(instance.definition.get().fusions?.[0]?.members).toEqual([
      port("M1", "In"),
      { kind: "place", placeId: "Store" },
    ]);
  });

  test("rejects a port that does not exist, a place that is not a port, a member twice and a second anchor", () => {
    const definition = composed();
    definition.places.push({ ...definition.places[0]!, id: "Store" });
    definition.components![0]!.places.push({
      ...portPlace("Hidden"),
      isPort: false,
    });
    const instance = createInstance(definition);
    const buffer = { kind: "place" as const, placeId: "Buffer" };

    expect(() =>
      instance.mutations.addFusion({
        id: "Joint",
        members: [buffer, port("M1", "Missing")],
      }),
    ).toThrow(/Fusion references .* which does not exist/);
    expect(() =>
      instance.mutations.addFusion({
        id: "Joint",
        members: [buffer, port("M1", "Hidden")],
      }),
    ).toThrow(/isPort/);
    expect(() =>
      instance.mutations.addFusion({ id: "Joint", members: [buffer, buffer] }),
    ).toThrow(/names each place or port once/);
    expect(() =>
      instance.mutations.addFusion({
        id: "Joint",
        members: [buffer, { kind: "place", placeId: "Store" }],
      }),
    ).toThrow(/at most one place of its own net/);
    expect(instance.definition.get().fusions).toBeUndefined();
  });

  test("describes a fusion, clears the description, and gives it another id through renameEntity alone", () => {
    const instance = createInstance(composed());
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    const fusion = () => instance.definition.get().fusions?.[0];

    instance.mutations.updateFusion({
      fusionId: "Joint",
      update: { description: "Between the two machines" },
    });
    expect(fusion()).toMatchObject({
      id: "Joint",
      description: "Between the two machines",
    });

    instance.mutations.updateFusion({
      fusionId: "Joint",
      update: { description: undefined },
    });
    expect(fusion()).not.toHaveProperty("description");

    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateFusion, {
        fusionId: "Joint",
        update: { name: "Belt" },
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.updateFusion, {
        fusionId: "Joint",
        update: { id: "Belt" },
      }),
    ).toThrow();

    instance.mutations.renameEntity({
      kind: "fusion",
      id: "Joint",
      to: "Belt",
    });
    expect(fusion()).toEqual({
      id: "Belt",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });

    for (const to of ["", "  ", "belt", "Conveyor Belt"]) {
      expect(() =>
        instance.mutations.renameEntity({ kind: "fusion", id: "Belt", to }),
      ).toThrow(/The ID of a fusion/u);
    }
    expect(fusion()?.id).toBe("Belt");
  });

  test("gives another id to a fusion the document was loaded with one member of", () => {
    const instance = createInstance({
      ...composed(),
      fusions: [{ id: "F1", members: [port("M1", "In")] }],
    });

    instance.mutations.renameEntity({ kind: "fusion", id: "F1", to: "Belt" });

    expect(instance.definition.get().fusions?.[0]).toEqual({
      id: "Belt",
      members: [port("M1", "In")],
    });
  });

  test("updates and renames a component the document was loaded with a one-member fusion in", () => {
    const definition = composed();
    definition.components![0]!.fusions = [
      { id: "F1", members: [{ kind: "place", placeId: "In" }] },
    ];
    const instance = createInstance(definition);

    instance.mutations.updateComponent({
      componentId: "Machine",
      update: { description: "Presses what it is fed" },
    });
    instance.mutations.renameEntity({
      kind: "component",
      id: "Machine",
      to: "Press",
    });

    expect(instance.definition.get().components?.[0]).toMatchObject({
      id: "Press",
      description: "Presses what it is fed",
      fusions: [{ id: "F1", members: [{ placeId: "In" }] }],
    });
    expect(
      instance.definition
        .get()
        .componentInstances?.map(({ component }) => component),
    ).toEqual([{ id: "Press" }, { id: "Press" }]);
  });

  describe("a one-member fusion the document was loaded with", () => {
    /**
     * `Lone` holds `M1.In` alone. `Belt` fuses the buffer with `M2.In` and
     * `M2.Out`. Nothing names the place `Store` or the instance `M3`.
     */
    const loaded = (): SDCPN => {
      const definition = composed();
      definition.places.push({
        ...definition.places[0]!,
        id: "Store",
      });
      definition.componentInstances!.push({
        ...definition.componentInstances![0]!,
        id: "M3",
      });
      definition.fusions = [
        { id: "Lone", members: [port("M1", "In")] },
        {
          id: "Belt",
          members: [
            { kind: "place", placeId: "Buffer" },
            port("M2", "In"),
            port("M2", "Out"),
          ],
        },
      ];
      return definition;
    };

    type Mutations = ReturnType<typeof createInstance>["mutations"];
    type Edit = (mutations: Mutations) => void;

    const fusionIdsAfter = (edit: Edit) => {
      const instance = createInstance(loaded());
      edit(instance.mutations);
      return instance.definition.get().fusions?.map(({ id }) => id);
    };

    test.each<[string, Edit]>([
      [
        "an unrelated place is removed",
        (mutations) => mutations.removePlace({ placeId: "Store" }),
      ],
      [
        "an unrelated instance is removed",
        (mutations) => mutations.removeComponentInstance({ instanceId: "M3" }),
      ],
      [
        "unrelated items are deleted by id",
        (mutations) =>
          mutations.deleteItemsByIds({
            items: [
              { type: "place", id: "Store" },
              { type: "componentInstance", id: "M3" },
            ],
          }),
      ],
      [
        "another fusion loses a member",
        (mutations) =>
          mutations.removeFusionMember({
            fusionId: "Belt",
            member: port("M2", "Out"),
          }),
      ],
      [
        "a member it does not hold is taken out of it",
        (mutations) =>
          mutations.removeFusionMember({
            fusionId: "Lone",
            member: port("M2", "In"),
          }),
      ],
    ])("stays when %s", (_case, edit) => {
      expect(fusionIdsAfter(edit)).toEqual(["Lone", "Belt"]);
    });

    test.each<[string, Edit]>([
      [
        "another fusion is removed",
        (mutations) => mutations.removeFusion({ fusionId: "Belt" }),
      ],
      [
        "another fusion is deleted by id",
        (mutations) =>
          mutations.deleteItemsByIds({
            items: [{ type: "fusion", id: "Belt" }],
          }),
      ],
      [
        "an edit takes another fusion below two members",
        (mutations) => mutations.removeComponentInstance({ instanceId: "M2" }),
      ],
    ])("stays alone when %s", (_case, edit) => {
      expect(fusionIdsAfter(edit)).toEqual(["Lone"]);
    });

    test.each<[string, Edit]>([
      [
        "its member is taken out of it",
        (mutations) =>
          mutations.removeFusionMember({
            fusionId: "Lone",
            member: port("M1", "In"),
          }),
      ],
      [
        "the instance of its member is removed",
        (mutations) => mutations.removeComponentInstance({ instanceId: "M1" }),
      ],
    ])("goes when %s", (_case, edit) => {
      expect(fusionIdsAfter(edit)).toEqual(["Belt"]);
    });
  });

  test("removing a place, an instance or a port takes it out of its fusions", () => {
    const instance = createInstance(composed());
    instance.mutations.addFusion({
      id: "Joint",
      members: [
        { kind: "place", placeId: "Buffer" },
        port("M1", "In"),
        port("M2", "In"),
      ],
    });

    instance.mutations.removePlace({ placeId: "Buffer" });
    expect(instance.definition.get().fusions?.[0]?.members).toEqual([
      port("M1", "In"),
      port("M2", "In"),
    ]);

    instance.mutations.removeComponentInstance({ instanceId: "M2" });
    expect(instance.definition.get().fusions).toBeUndefined();

    instance.mutations.addFusion({
      id: "Link",
      members: [port("M1", "In"), port("M1", "Out")],
    });
    instance.mutations.updatePlace({
      placeId: "In",
      targetComponentId: "Machine",
      update: { isPort: false },
    });
    expect(instance.definition.get().fusions).toBeUndefined();
  });

  test("an instance pointed at another component leaves the fusions and arcs on its old ports", () => {
    const definition = composed();
    definition.components!.push({
      ...definition.components![0]!,
      id: "Press",
      places: [portPlace("PressIn")],
    });
    definition.transitions.push({
      id: "Feed",
      inputArcs: [],
      outputArcs: [{ endpoint: port("M1", "In"), weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });
    const instance = createInstance(definition);
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "Out")],
    });

    instance.mutations.updateComponentInstance({
      instanceId: "M1",
      update: { component: { id: "Press" } },
    });

    const document = instance.definition.get();
    expect(document.fusions).toBeUndefined();
    expect(document.transitions[0]?.outputArcs).toEqual([]);
  });

  test("a place that is no port is added without a direction", () => {
    const instance = createInstance(composed());

    instance.mutations.addPlace({
      id: "Plain",
      colorId: null,
      dynamicsEnabled: false,
      portDirection: "in",
      x: 0,
      y: 0,
    });
    const added = instance.definition.get().places.at(-1);
    expect(added?.id).toBe("Plain");
    expect(added).not.toHaveProperty("portDirection");
  });

  test("unmarking a port clears its direction", () => {
    const instance = createInstance(composed());

    instance.mutations.updatePlace({
      placeId: "In",
      targetComponentId: "Machine",
      update: { portDirection: "in" },
    });
    expect(
      instance.definition.get().components?.[0]?.places[0]?.portDirection,
    ).toBe("in");

    instance.mutations.updatePlace({
      placeId: "In",
      targetComponentId: "Machine",
      update: { isPort: false },
    });
    expect(
      instance.definition.get().components?.[0]?.places[0]?.portDirection,
    ).toBeUndefined();
  });

  test("deleting items by id removes fusions and their dangling members", () => {
    const instance = createInstance(composed());
    instance.mutations.addFusion({
      id: "Joint",
      members: [{ kind: "place", placeId: "Buffer" }, port("M1", "In")],
    });
    instance.mutations.addFusion({
      id: "Link",
      members: [port("M1", "Out"), port("M2", "In")],
    });

    instance.mutations.deleteItemsByIds({
      items: [
        { type: "fusion", id: "Joint" },
        { type: "componentInstance", id: "M2" },
      ],
    });

    expect(instance.definition.get().fusions).toBeUndefined();
    expect(instance.definition.get().componentInstances).toHaveLength(1);
  });

  describe("updates that take arcs and fusion memberships with them", () => {
    /** `M1.In` takes an arc and `M1.Out` is fused; nothing names a port of `M2`. */
    const wired = (): SDCPN => {
      const definition = composed();
      definition.components!.push({
        ...definition.components![0]!,
        id: "Press",
        places: [portPlace("PressIn")],
      });
      definition.transitions.push({
        id: "Feed",
        inputArcs: [],
        outputArcs: [{ endpoint: port("M1", "In"), weight: 1 }],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      });
      definition.fusions = [
        {
          id: "F1",
          members: [{ kind: "place", placeId: "Buffer" }, port("M1", "Out")],
        },
      ];
      return definition;
    };

    const references = (document: SDCPN): number =>
      document.transitions.reduce(
        (count, { inputArcs, outputArcs }) =>
          count + inputArcs.length + outputArcs.length,
        0,
      ) +
      (document.fusions ?? []).reduce(
        (count, { members }) => count + members.length,
        0,
      );

    const unmark = (placeId: string, update: object = { isPort: false }) =>
      ({
        action: "updatePlace",
        input: { placeId, targetComponentId: "Machine", update },
      }) as const;
    const repoint = (instanceId: string, update: object) =>
      ({
        action: "updateComponentInstance",
        input: { instanceId, update },
      }) as const;

    test.each([
      ["unmarking a port an arc reaches", unmark("In"), true],
      ["unmarking a port a fusion holds", unmark("Out"), true],
      [
        "clearing the mark of such a port",
        unmark("In", { isPort: undefined }),
        true,
      ],
      ["describing such a port", unmark("In", { description: "Inlet" }), false],
      ["marking it a port again", unmark("In", { isPort: true }), false],
      [
        "pointing a wired instance at another component",
        repoint("M1", { component: { id: "Press" } }),
        true,
      ],
      [
        "pointing it at the component it has",
        repoint("M1", { component: { id: "Machine" } }),
        false,
      ],
      [
        "describing a wired instance",
        repoint("M1", { description: "Mill" }),
        false,
      ],
      [
        "pointing an instance nothing names at another component",
        repoint("M2", { component: { id: "Press" } }),
        false,
      ],
    ])("%s", (_case, { action, input }, prunes) => {
      const instance = createInstance(wired());
      const before = instance.definition.get();

      expect(updatePrunesReferences(before, action, input)).toBe(prunes);

      // What the check says is what the mutation then does.
      const mutate = instance.mutations[action] as (input: unknown) => void;
      mutate(input);
      expect(references(instance.definition.get()) < references(before)).toBe(
        prunes,
      );
    });

    test("unmarking a port nothing outside its component names takes nothing", () => {
      const definition = wired();
      definition.transitions = [];
      delete definition.fusions;
      const { action, input } = unmark("In");

      expect(updatePrunesReferences(definition, action, input)).toBe(false);
    });

    test("an update of a place of the root net, or of what is not there, takes nothing", () => {
      const document = createInstance(wired()).definition.get();

      expect(
        updatePrunesReferences(document, "updatePlace", {
          placeId: "Buffer",
          update: { isPort: false },
        }),
      ).toBe(false);
      expect(
        updatePrunesReferences(document, "updatePlace", {
          placeId: "In",
          targetComponentId: "Missing",
          update: { isPort: false },
        }),
      ).toBe(false);
      expect(
        updatePrunesReferences(document, "updateComponentInstance", {
          instanceId: "Missing",
          update: { component: { id: "Press" } },
        }),
      ).toBe(false);
      expect(updatePrunesReferences(document, "removePlace", {})).toBe(false);
    });
  });
});

describe("Petrinaut core interface actions", () => {
  const port = (id: string) => ({
    id,
    colorId: null,
    dynamicsEnabled: false,
    isPort: true,
    x: 0,
    y: 0,
  });

  const stageComponent = (
    id: string,
    extra: Partial<Component> = {},
  ): Component => ({
    id,
    places: [port("In"), port("Out")],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    ...extra,
  });

  const defaultOf = (interfaceId: string, componentId: string) => ({
    interface: { id: interfaceId },
    component: { id: componentId },
  });

  const withInterface = (): SDCPN => ({
    ...emptySDCPN,
    components: [
      stageComponent("Stage", { interface: true }),
      stageComponent("Fast", { implements: ["Stage"] }),
      stageComponent("Slow", { implements: ["Stage"] }),
      stageComponent("Other"),
    ],
    componentInstances: [
      {
        id: "S1",
        component: { id: "Stage" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
  });

  test("sets and clears the document's default implementation", () => {
    const instance = createInstance(withInterface());

    instance.mutations.setImplementation({
      interfaceId: "Stage",
      implementationId: "Fast",
    });
    expect(instance.definition.get().implementations).toEqual([
      defaultOf("Stage", "Fast"),
    ]);

    instance.mutations.setImplementation({
      interfaceId: "Stage",
      implementationId: null,
    });
    expect(instance.definition.get().implementations).toBeUndefined();
  });

  test("refuses a default that is not an implementation of the interface", () => {
    const instance = createInstance(withInterface());

    expect(() =>
      instance.mutations.setImplementation({
        interfaceId: "Stage",
        implementationId: "Other",
      }),
    ).toThrow(/does not implement/);
    expect(() =>
      instance.mutations.setImplementation({
        interfaceId: "Fast",
        implementationId: "Slow",
      }),
    ).toThrow(/not an interface/);
  });

  test("holds a default and an instance's choice to the one rule", () => {
    const base = withInterface();
    const instance = createInstance({
      ...base,
      components: [
        ...(base.components ?? []),
        stageComponent("Draft", { interface: true, implements: ["Stage"] }),
      ],
    });

    // An interface runs nothing, whatever it says it implements.
    expect(() =>
      instance.mutations.setImplementation({
        interfaceId: "Stage",
        implementationId: "Draft",
      }),
    ).toThrow(/which is an interface itself/);
    expect(() =>
      instance.mutations.updateComponentInstance({
        instanceId: "S1",
        update: { implementation: { id: "Draft" } },
      }),
    ).toThrow(/which is an interface itself/);
    // An instance of a component has nothing to choose.
    expect(() =>
      instance.mutations.addComponentInstance({
        id: "O1",
        component: { id: "Other" },
        implementation: { id: "Fast" },
        parameterValues: {},
        x: 0,
        y: 0,
      }),
    ).toThrow(/is not an interface/);
  });

  test("an instance loaded with a choice that cannot run is still edited, and its choice repaired", () => {
    const loaded = withInterface();
    const instance = createInstance({
      ...loaded,
      componentInstances: loaded.componentInstances?.map((existing) => ({
        ...existing,
        implementation: { id: "Other" },
      })),
    });

    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { description: "Described" },
    });
    expect(instance.definition.get().componentInstances?.[0]).toMatchObject({
      description: "Described",
      implementation: { id: "Other" },
    });
    // Naming the component it already has makes no choice either.
    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { component: { id: "Stage" } },
    });
    expect(
      instance.definition.get().componentInstances?.[0]?.implementation,
    ).toEqual({ id: "Other" });
    // Making the same choice again is held to the rule.
    expect(() =>
      instance.mutations.updateComponentInstance({
        instanceId: "S1",
        update: { implementation: { id: "Other" } },
      }),
    ).toThrow(/does not implement/);
    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { implementation: { id: "Fast" } },
    });
    expect(
      instance.definition.get().componentInstances?.[0]?.implementation,
    ).toEqual({ id: "Fast" });
  });

  test("a component that stops being an interface is implemented by none", () => {
    const instance = createInstance(withInterface());

    instance.mutations.updateComponent({
      componentId: "Stage",
      update: { interface: undefined },
    });
    for (const id of ["Fast", "Slow"]) {
      expect(
        instance.definition
          .get()
          .components?.find((component) => component.id === id),
      ).not.toHaveProperty("implements");
    }
  });

  test("an instance pointed at another component lets go of its implementation", () => {
    const instance = createInstance(withInterface());
    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { implementation: { id: "Fast" } },
    });

    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { component: { id: "Other" } },
    });
    expect(instance.definition.get().componentInstances?.[0]).toMatchObject({
      component: { id: "Other" },
    });
    expect(
      instance.definition.get().componentInstances?.[0],
    ).not.toHaveProperty("implementation");
  });

  test("a change to one component leaves the defaults of the others as they are", () => {
    const instance = createInstance({
      ...withInterface(),
      // Loaded as is: `other` does not say it implements the stage.
      implementations: [defaultOf("Stage", "Other")],
    });
    const patches: unknown[] = [];
    instance.handle.subscribe((event) =>
      patches.push(...(event.patches ?? [])),
    );

    instance.mutations.updateComponent({
      componentId: "Slow",
      update: { description: "Slower" },
    });
    expect(instance.definition.get().implementations).toEqual([
      defaultOf("Stage", "Other"),
    ]);
    expect(JSON.stringify(patches)).not.toContain("implementations");

    instance.mutations.setImplementation({
      interfaceId: "Stage",
      implementationId: "Fast",
    });
    expect(JSON.stringify(patches)).toContain("implementations");
  });

  test("setting a default leaves one entry for the interface, whatever was loaded", () => {
    const instance = createInstance({
      ...withInterface(),
      components: [
        ...(withInterface().components ?? []),
        stageComponent("Gate", { interface: true }),
        stageComponent("Barrier", { implements: ["Gate"] }),
      ],
      implementations: [
        defaultOf("Stage", "Fast"),
        defaultOf("Gate", "Barrier"),
        defaultOf("Stage", "Slow"),
      ],
    });

    instance.mutations.setImplementation({
      interfaceId: "Stage",
      implementationId: "Slow",
    });
    expect(instance.definition.get().implementations).toEqual([
      defaultOf("Gate", "Barrier"),
      defaultOf("Stage", "Slow"),
    ]);

    instance.mutations.setImplementation({
      interfaceId: "Stage",
      implementationId: null,
    });
    expect(instance.definition.get().implementations).toEqual([
      defaultOf("Gate", "Barrier"),
    ]);
  });

  test("describing a component keeps the stale bindings a document was loaded with, and renaming it carries them", () => {
    const loaded = withInterface();
    // Loaded as is: `other` does not say it implements the stage.
    const instance = createInstance({
      ...loaded,
      implementations: [defaultOf("Stage", "Other")],
      componentInstances: loaded.componentInstances?.map((existing) => ({
        ...existing,
        implementation: { id: "Other" },
      })),
    });

    // The binding names both components: as its implementation, as its
    // interface.
    for (const componentId of ["Other", "Stage"]) {
      instance.mutations.updateComponent({
        componentId,
        update: { description: `${componentId} described` },
      });
    }
    expect(instance.definition.get().implementations).toEqual([
      defaultOf("Stage", "Other"),
    ]);
    expect(
      instance.definition.get().componentInstances?.[0]?.implementation,
    ).toEqual({ id: "Other" });

    for (const componentId of ["Other", "Stage"]) {
      instance.mutations.renameEntity({
        kind: "component",
        id: componentId,
        to: `${componentId}Renamed`,
      });
    }
    expect(instance.definition.get().implementations).toEqual([
      defaultOf("StageRenamed", "OtherRenamed"),
    ]);
    expect(instance.definition.get().componentInstances?.[0]).toMatchObject({
      component: { id: "StageRenamed" },
      implementation: { id: "OtherRenamed" },
    });
  });

  test("refuses a component that implements something that is no interface", () => {
    const instance = createInstance(withInterface());

    expect(() =>
      instance.mutations.updateComponent({
        componentId: "Other",
        update: { implements: ["Missing"] },
      }),
    ).toThrow(/which does not exist/);
    expect(() =>
      instance.mutations.addComponent(
        stageComponent("Another", { implements: ["Fast"] }),
      ),
    ).toThrow(/which is not an interface/);
  });

  test("refuses an interface that implements an interface", () => {
    const instance = createInstance(withInterface());
    const refusal = /an interface cannot implement an interface/;

    expect(() =>
      instance.mutations.addComponent(
        stageComponent("Draft", { interface: true, implements: ["Stage"] }),
      ),
    ).toThrow(refusal);
    expect(() =>
      instance.mutations.updateComponent({
        componentId: "Fast",
        update: { interface: true },
      }),
    ).toThrow(refusal);

    instance.mutations.addComponent(
      stageComponent("Draft", { interface: true }),
    );
    expect(() =>
      instance.mutations.updateComponent({
        componentId: "Draft",
        update: { implements: ["Stage"] },
      }),
    ).toThrow(refusal);

    // One update may turn an implementation into an interface.
    instance.mutations.updateComponent({
      componentId: "Fast",
      update: { interface: true, implements: undefined },
    });
    expect(
      instance.definition.get().components?.find(({ id }) => id === "Fast"),
    ).toMatchObject({ interface: true });
  });

  test("an interface loaded as implementing one is still edited, and repaired", () => {
    const base = withInterface();
    const instance = createInstance({
      ...base,
      components: [
        ...(base.components ?? []),
        stageComponent("Draft", { interface: true, implements: ["Stage"] }),
      ],
    });

    instance.mutations.updateComponent({
      componentId: "Draft",
      update: { description: "A draft" },
    });
    instance.mutations.updateComponent({
      componentId: "Draft",
      update: { implements: undefined },
    });
    expect(
      instance.definition.get().components?.find(({ id }) => id === "Draft"),
    ).not.toHaveProperty("implements");
  });

  test("lets an instance choose and clear its own implementation", () => {
    const instance = createInstance(withInterface());

    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { implementation: { id: "Slow" } },
    });
    expect(
      instance.definition.get().componentInstances?.[0]?.implementation,
    ).toEqual({ id: "Slow" });

    expect(() =>
      instance.mutations.updateComponentInstance({
        instanceId: "S1",
        update: { implementation: { id: "Other" } },
      }),
    ).toThrow(/does not implement/);

    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { implementation: undefined },
    });
    expect(
      instance.definition.get().componentInstances?.[0]?.implementation,
    ).toBeUndefined();
  });

  test("a component that stops implementing an interface, or being one, leaves no binding behind", () => {
    const bound = () => {
      const instance = createInstance(withInterface());
      instance.mutations.setImplementation({
        interfaceId: "Stage",
        implementationId: "Fast",
      });
      instance.mutations.updateComponentInstance({
        instanceId: "S1",
        update: { implementation: { id: "Fast" } },
      });
      return instance;
    };

    const unticked = bound();
    unticked.mutations.updateComponent({
      componentId: "Fast",
      update: { implements: undefined },
    });
    expect(unticked.definition.get().implementations).toBeUndefined();
    expect(
      unticked.definition.get().componentInstances?.[0],
    ).not.toHaveProperty("implementation");
    // The instance can still be edited afterwards.
    unticked.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { description: "Described" },
    });
    expect(unticked.definition.get().componentInstances?.[0]?.description).toBe(
      "Described",
    );

    const demoted = bound();
    demoted.mutations.updateComponent({
      componentId: "Stage",
      update: { interface: undefined },
    });
    expect(demoted.definition.get().implementations).toBeUndefined();
    expect(demoted.definition.get().componentInstances?.[0]).not.toHaveProperty(
      "implementation",
    );
  });

  test("removing a component drops the bindings and implements entries that named it", () => {
    const instance = createInstance(withInterface());
    instance.mutations.setImplementation({
      interfaceId: "Stage",
      implementationId: "Fast",
    });
    instance.mutations.updateComponentInstance({
      instanceId: "S1",
      update: { implementation: { id: "Fast" } },
    });

    instance.mutations.removeComponent({ componentId: "Fast" });
    const definition = instance.definition.get();
    expect(definition.implementations).toBeUndefined();
    expect(definition.componentInstances?.[0]?.implementation).toBeUndefined();

    instance.mutations.removeComponent({ componentId: "Stage" });
    expect(
      instance.definition.get().components?.find(({ id }) => id === "Slow")
        ?.implements,
    ).toBeUndefined();
  });

  test("clearing the interface flag deletes it", () => {
    const instance = createInstance(withInterface());

    instance.mutations.updateComponent({
      componentId: "Stage",
      update: { interface: undefined },
    });
    expect(
      instance.definition.get().components?.find(({ id }) => id === "Stage")
        ?.interface,
    ).toBeUndefined();
  });

  describe("an update that arrives as JSON", () => {
    const fromJson = (json: string): unknown => JSON.parse(json);

    test("clears an instance's choice with null, and keeps it when it names none", () => {
      const instance = createInstance(withInterface());
      const placed = () => instance.definition.get().componentInstances?.[0];
      instance.mutations.updateComponentInstance({
        instanceId: "S1",
        update: { implementation: { id: "Slow" } },
      });

      callActionWithUnknownInput(
        instance.mutations.updateComponentInstance,
        fromJson('{"instanceId":"S1","update":{"description":"Described"}}'),
      );
      expect(placed()).toMatchObject({
        description: "Described",
        implementation: { id: "Slow" },
      });

      callActionWithUnknownInput(
        instance.mutations.updateComponentInstance,
        fromJson('{"instanceId":"S1","update":{"implementation":null}}'),
      );
      expect(placed()).not.toHaveProperty("implementation");
    });

    test("makes an interface an ordinary component again with false", () => {
      const instance = createInstance(withInterface());
      const componentOf = (id: string) =>
        instance.definition
          .get()
          .components?.find((component) => component.id === id);
      instance.mutations.setImplementation({
        interfaceId: "Stage",
        implementationId: "Fast",
      });

      callActionWithUnknownInput(
        instance.mutations.updateComponent,
        fromJson('{"componentId":"Stage","update":{"interface":false}}'),
      );
      expect(componentOf("Stage")).not.toHaveProperty("interface");
      // What rested on the interface goes with the flag, however it is cleared.
      expect(componentOf("Fast")).not.toHaveProperty("implements");
      expect(instance.definition.get().implementations).toBeUndefined();

      callActionWithUnknownInput(
        instance.mutations.updateComponent,
        fromJson('{"componentId":"Other","update":{"interface":true}}'),
      );
      expect(componentOf("Other")).toMatchObject({ interface: true });
    });

    test("is the only place a clear is written: a stored instance or component holds none", () => {
      const [stage] = withInterface().components ?? [];
      const [placed] = withInterface().componentInstances ?? [];

      expect(
        mutationActionInputSchemas.updateComponentInstance.parse(
          fromJson('{"instanceId":"S1","update":{"implementation":null}}'),
        ).update,
      ).toEqual({ implementation: null });
      expect(
        mutationActionInputSchemas.updateComponent.parse(
          fromJson('{"componentId":"Stage","update":{"interface":false}}'),
        ).update,
      ).toEqual({ interface: false });

      expect(
        componentInstanceSchema.safeParse({ ...placed, implementation: null })
          .success,
      ).toBe(false);
      expect(
        mutationActionInputSchemas.addComponentInstance.safeParse({
          ...placed,
          implementation: null,
        }).success,
      ).toBe(false);
      expect(
        componentSchema.safeParse({ ...stage, interface: false }).success,
      ).toBe(false);
    });
  });

  test("a component takes an icon and a colour, and clearing one deletes it", () => {
    const instance = createInstance(withInterface());
    const iconSvg = '<svg viewBox="0 0 24 24"><path d="M4 4h16v16H4z"/></svg>';
    const fast = () =>
      instance.definition.get().components?.find(({ id }) => id === "Fast");

    instance.mutations.updateComponent({
      componentId: "Fast",
      update: { iconSvg, displayColor: "#3b82f6" },
    });
    expect(fast()).toMatchObject({ iconSvg, displayColor: "#3b82f6" });

    instance.mutations.updateComponent({
      componentId: "Fast",
      update: { iconSvg: undefined, displayColor: undefined },
    });
    expect(fast()).not.toHaveProperty("iconSvg");
    expect(fast()).not.toHaveProperty("displayColor");
  });

  test("an icon longer than the limit is refused", () => {
    const instance = createInstance(withInterface());

    expect(() =>
      instance.mutations.updateComponent({
        componentId: "Fast",
        update: { iconSvg: `<svg>${" ".repeat(maxComponentIconLength)}</svg>` },
      }),
    ).toThrow();
  });

  test("an icon that holds anything but shapes is refused, naming the element", () => {
    const instance = createInstance(withInterface());
    // Each group draws the one before it twice: thirty of them ask for a
    // billion shapes.
    const groups = Array.from({ length: 30 }, (_, level) =>
      level === 0
        ? '<g id="g0"><rect width="1" height="1"/></g>'
        : `<g id="g${level}"><use href="#g${level - 1}"/><use href="#g${level - 1}"/></g>`,
    );

    for (const [iconSvg, element] of [
      [`<svg viewBox="0 0 8 8">${groups.join("")}</svg>`, "use"],
      ['<svg><USE href="#a"/></svg>', "USE"],
      [
        '<svg xmlns:s="http://www.w3.org/2000/svg"><s:use href="#a"/></svg>',
        "s:use",
      ],
      ["<svg><defs><clipPath/></defs></svg>", "defs"],
      ["<svg><script>alert(1)</script></svg>", "script"],
    ] as const) {
      expect(() =>
        instance.mutations.updateComponent({
          componentId: "Fast",
          update: { iconSvg },
        }),
      ).toThrow(`\`${element}\``);
    }
  });
});

describe("Petrinaut core import actions", () => {
  const importing = (initial: SDCPN = emptySDCPN, known = true) =>
    createPetrinaut({
      document: createJsonDocHandle({ initial: cloneSDCPN(initial) }),
      resolveImport: () => (known ? logistics : undefined),
      libraries: [logistics.id],
    });

  const belt = { from: logistics.id, id: "Belt" };
  const placed = {
    id: "BeltA",
    component: belt,
    parameterValues: {},
    x: 0,
    y: 0,
  };

  test("placing the first instance of a component of a library adds the import", () => {
    const instance = importing();

    instance.mutations.addComponentInstance(placed);
    instance.mutations.addComponentInstance({ ...placed, id: "BeltB" });

    const { imports, componentInstances, components } =
      instance.definition.get();
    expect(imports).toEqual([{ id: logistics.id }]);
    expect(componentInstances?.map(({ component }) => component)).toEqual([
      belt,
      belt,
    ]);
    // Nothing of the library is copied into the document.
    expect(components).toBeUndefined();
  });

  test("removing the last instance leaves the import in place", () => {
    const instance = importing();
    instance.mutations.addComponentInstance(placed);

    instance.mutations.removeComponentInstance({ instanceId: "BeltA" });

    expect(instance.definition.get().imports).toEqual([{ id: logistics.id }]);
  });

  test("an instance that names no component is refused", () => {
    const { component: _component, ...unnamed } = placed;

    expect(() =>
      callActionWithUnknownInput(
        importing().mutations.addComponentInstance,
        unnamed,
      ),
    ).toThrow("component");
  });

  test("a component its library does not have is refused, and so is one of a library that did not resolve", () => {
    expect(() =>
      importing().mutations.addComponentInstance({
        ...placed,
        component: { from: logistics.id, id: "Crane" },
      }),
    ).toThrow(
      "Component instance `BeltA` references component `Crane` of the import `@hashintel/logistics`, which is not available.",
    );
    expect(() =>
      importing(emptySDCPN, false).mutations.addComponentInstance(placed),
    ).toThrow("which is not available");
  });

  test("an instance whose component is not there to read is still edited, and held to the rule once an update names one", () => {
    const loaded = (component: { from: string; id: string }): SDCPN => ({
      ...emptySDCPN,
      imports: [{ id: logistics.id }],
      componentInstances: [{ ...placed, component }],
    });
    const crane = { from: logistics.id, id: "Crane" };

    for (const [component, instance] of [
      // An import that failed.
      [belt, importing(loaded(belt), false)],
      // A component its library does not have.
      [crane, importing(loaded(crane))],
    ] as const) {
      instance.mutations.updateComponentInstance({
        instanceId: "BeltA",
        update: { description: "Described" },
      });
      instance.mutations.updateComponentInstancePosition({
        instanceId: "BeltA",
        position: { x: 40, y: 80 },
      });
      instance.mutations.updateComponentInstance({
        instanceId: "BeltA",
        update: { parameterValues: { rate: "4" } },
      });
      expect(instance.definition.get().componentInstances).toEqual([
        {
          id: "BeltA",
          description: "Described",
          component,
          parameterValues: { rate: "4" },
          x: 40,
          y: 80,
        },
      ]);

      // Naming the component it already has is held to the rule.
      expect(() =>
        instance.mutations.updateComponentInstance({
          instanceId: "BeltA",
          update: { component },
        }),
      ).toThrow("which is not available");
      expect(() =>
        instance.mutations.updateComponentInstance({
          instanceId: "BeltA",
          update: { component: crane },
        }),
      ).toThrow(
        "Component instance `BeltA` references component `Crane` of the import `@hashintel/logistics`, which is not available.",
      );
      expect(() =>
        instance.mutations.updateComponentInstance({
          instanceId: "BeltA",
          update: { component: { id: "Nowhere" } },
        }),
      ).toThrow("references component ID `Nowhere` which does not exist");
    }
  });

  test("parameter values are keyed by the component's parameters", () => {
    const instance = importing();

    instance.mutations.addComponentInstance({
      ...placed,
      parameterValues: { rate: "4" },
    });
    expect(
      instance.definition.get().componentInstances?.[0]?.parameterValues,
    ).toEqual({ rate: "4" });

    expect(() =>
      instance.mutations.addComponentInstance({
        ...placed,
        id: "BeltB",
        parameterValues: { speed: "4" },
      }),
    ).toThrow("unknown component parameter ID");
  });

  test("a fusion joins a place with a port of a component of an import, by the port's id", () => {
    const instance = importing({
      ...emptySDCPN,
      places: [
        {
          id: "Stock",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });
    instance.mutations.addComponentInstance(placed);

    instance.mutations.addFusion({
      id: "Feed",
      members: [
        { kind: "place", placeId: "Stock" },
        {
          kind: "componentPort",
          componentInstanceId: "BeltA",
          portPlaceId: "In",
        },
      ],
    });

    expect(instance.definition.get().fusions?.[0]?.members[1]).toEqual({
      kind: "componentPort",
      componentInstanceId: "BeltA",
      portPlaceId: "In",
    });
    expect(() =>
      instance.mutations.addFusionMember({
        fusionId: "Feed",
        member: {
          kind: "componentPort",
          componentInstanceId: "BeltA",
          portPlaceId: "Spill",
        },
      }),
    ).toThrow("does not exist in component `Belt`");
  });

  test("pointing an instance at a component of an import drops its wiring and its choice, and adds the import", () => {
    const stage: Component = {
      id: "Stage",
      places: [
        {
          id: "In",
          colorId: null,
          dynamicsEnabled: false,
          isPort: true,
          x: 0,
          y: 0,
        },
      ],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    };
    const initial: SDCPN = {
      ...emptySDCPN,
      places: [
        {
          id: "Stock",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      components: [stage],
      componentInstances: [
        {
          id: "Worker",
          component: { id: "Stage" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "Feed",
          members: [
            { kind: "place", placeId: "Stock" },
            {
              kind: "componentPort",
              componentInstanceId: "Worker",
              portPlaceId: "In",
            },
          ],
        },
      ],
    };
    const instance = importing(initial);
    const update = { instanceId: "Worker", update: { component: belt } };

    expect(
      updatePrunesReferences(
        instance.definition.get(),
        "updateComponentInstance",
        update,
      ),
    ).toBe(true);
    instance.mutations.updateComponentInstance(update);

    const definition = instance.definition.get();
    expect(definition.componentInstances?.[0]).toEqual({
      id: "Worker",
      component: belt,
      parameterValues: {},
      x: 0,
      y: 0,
    });
    expect(definition.fusions).toBeUndefined();
    expect(definition.imports).toEqual([{ id: logistics.id }]);
  });

  test("an instance of an interface of an import chooses a component of the import to run", () => {
    const instance = importing();
    instance.mutations.addComponentInstance({
      ...placed,
      id: "ScaleA",
      component: { from: logistics.id, id: "Scale" },
    });

    instance.mutations.updateComponentInstance({
      instanceId: "ScaleA",
      update: { implementation: belt },
    });
    expect(
      instance.definition.get().componentInstances?.[0]?.implementation,
    ).toEqual(belt);

    expect(() =>
      instance.mutations.updateComponentInstance({
        instanceId: "ScaleA",
        update: { implementation: { from: logistics.id, id: "Scale" } },
      }),
    ).toThrow("which is an interface itself");
  });

  test("choosing a component of a library as an instance's implementation adds the import", () => {
    const stage: Component = {
      id: "Stage",
      interface: true,
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    };
    const held = {
      id: "StageA",
      component: { id: "Stage" },
      parameterValues: {},
      x: 0,
      y: 0,
    };

    const placing = importing({ ...emptySDCPN, components: [stage] });
    placing.mutations.addComponentInstance({ ...held, implementation: belt });
    expect(placing.definition.get().imports).toEqual([{ id: logistics.id }]);

    const choosing = importing({
      ...emptySDCPN,
      components: [stage],
      componentInstances: [held],
    });
    choosing.mutations.updateComponentInstance({
      instanceId: "StageA",
      update: { implementation: belt },
    });
    expect(choosing.definition.get().imports).toEqual([{ id: logistics.id }]);
  });

  test("a transition's default kernel takes each port's token type from its own library, whatever ids two libraries share", () => {
    const north = gateLibrary("@hashintel/north", {
      id: "weight",
      type: "real",
    });
    const south = gateLibrary("@hashintel/south", {
      id: "count",
      type: "integer",
    });
    const instance = createPetrinaut({
      document: createJsonDocHandle({ initial: cloneSDCPN(emptySDCPN) }),
      resolveImport: (id) =>
        [north, south].find((library) => library.id === id),
      libraries: [north.id, south.id],
    });
    for (const [id, library] of [
      ["North", north],
      ["South", south],
    ] as const) {
      instance.mutations.addComponentInstance({
        ...placed,
        id,
        component: { from: library.id, id: "Gate" },
      });
    }

    instance.mutations.addTransition({
      id: "Sort",
      inputArcs: [],
      outputArcs: ["North", "South"].map((componentInstanceId) => ({
        endpoint: {
          kind: "componentPort" as const,
          componentInstanceId,
          portPlaceId: "In",
        },
        weight: 1,
      })),
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    });

    const code = instance.definition
      .get()
      .transitions.find(({ id }) => id === "Sort")?.transitionKernelCode;
    expect(code).toContain("{ weight: ");
    expect(code).toContain("{ count: ");
  });

  test("a transition's default kernel takes a port's token type from the body of its library, and a place's from the document, when both write one id for a type", () => {
    const tanks = tankLibrary("@hashintel/tanks", {
      id: "level",
      type: "real",
    });
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        initial: cloneSDCPN({
          ...emptySDCPN,
          // The id the body of `tank` writes for its type, with other fields.
          types: [
            {
              id: "Fluid",
              iconSlug: "circle",
              displayColor: "#000",
              elements: [{ id: "count", type: "integer" }],
            },
          ],
          places: [
            {
              id: "Shelf",
              colorId: "Fluid",
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
        }),
      }),
      resolveImport: () => tanks,
      libraries: [tanks.id],
    });
    instance.mutations.addComponentInstance({
      ...placed,
      id: "TankA",
      component: { from: tanks.id, id: "Tank" },
    });

    const kernelOnto = (id: string, endpoint: ArcEndpoint) => {
      instance.mutations.addTransition({
        id,
        inputArcs: [],
        outputArcs: [{ endpoint, weight: 1 }],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      });
      return instance.definition
        .get()
        .transitions.find((transition) => transition.id === id)
        ?.transitionKernelCode;
    };

    expect(
      kernelOnto("Pour", {
        kind: "componentPort",
        componentInstanceId: "TankA",
        portPlaceId: "In",
      }),
    ).toContain("In: [\n    { level: ");
    expect(kernelOnto("Stack", { kind: "place", placeId: "Shelf" })).toContain(
      "Shelf: [\n    { count: ",
    );
  });

  test("a transition keeps the code written for a port of a component whose library is not there to read", () => {
    const initial: SDCPN = {
      ...emptySDCPN,
      imports: [{ id: logistics.id }],
      transitions: [
        {
          id: "Load",
          inputArcs: [],
          outputArcs: [
            {
              endpoint: {
                kind: "componentPort",
                componentInstanceId: "BeltA",
                portPlaceId: "In",
              },
              weight: 1,
            },
          ],
          lambdaType: "predicate",
          lambdaCode: "return true;",
          transitionKernelCode: "return { In: [{}] };",
          x: 0,
          y: 0,
        },
      ],
      componentInstances: [placed],
    };
    const instance = importing(initial, false);

    expect(instance.definition.get().transitions[0]).toMatchObject({
      transitionKernelCode: "return { In: [{}] };",
    });
    instance.mutations.updateTransition({
      transitionId: "Load",
      update: { description: "Fills the belt" },
    });
    expect(instance.definition.get().transitions[0]).toMatchObject({
      description: "Fills the belt",
      transitionKernelCode: "return { In: [{}] };",
    });
  });
});

describe("Petrinaut core renameEntity", () => {
  /** A net where code, arcs, a scenario and a metric name every entity. */
  const queueing = (): SDCPN => ({
    places: [
      {
        id: "Queue",
        colorId: "Job",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "Age" }],
        x: 0,
        y: 0,
      },
      {
        id: "Served",
        colorId: "Job",
        dynamicsEnabled: false,
        x: 200,
        y: 0,
      },
    ],
    transitions: [
      {
        id: "Serve",
        inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Served", weight: 1 }],
        lambdaType: "stochastic",
        lambdaCode: "return input.Queue[0].priority * parameters.service_rate;",
        transitionKernelCode:
          "return { Served: [{ priority: input.Queue[0].priority, waited: 0 }] };",
        x: 100,
        y: 0,
      },
    ],
    types: [
      {
        id: "Job",
        iconSlug: "circle",
        displayColor: "#34a0fa",
        elements: [
          { id: "priority", type: "integer" },
          { id: "waited", type: "real" },
        ],
      },
    ],
    differentialEquations: [
      {
        id: "Age",
        colorId: "Job",
        code: "return { waited: parameters.service_rate };",
        arity: 1,
      },
    ],
    parameters: [
      {
        id: "service_rate",
        name: "Service rate",
        type: "real",
        defaultValue: "1",
      },
    ],
    metrics: [{ id: "backlog", code: "return state.places.Queue.count;" }],
    scenarios: [
      {
        id: "baseline",
        scenarioParameters: [{ type: "real", id: "speed", default: 2 }],
        parameterOverrides: { service_rate: "scenario.speed * 2" },
        initialState: {
          type: "per_place",
          content: {
            Queue: [
              [1, 0],
              [2, 0],
            ],
            Served: [],
          },
        },
      },
    ],
  });

  test("gives a place another id, and its arcs, the code that reads it and the scenarios follow", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({
      kind: "place",
      id: "Queue",
      to: "Backlog",
    });

    const definition = instance.definition.get();
    expect(definition.places.map(({ id }) => id)).toEqual([
      "Backlog",
      "Served",
    ]);
    expect(definition.transitions[0]).toMatchObject({
      inputArcs: [{ placeId: "Backlog", weight: 1, type: "standard" }],
      lambdaCode: "return input.Backlog[0].priority * parameters.service_rate;",
      transitionKernelCode:
        "return { Served: [{ priority: input.Backlog[0].priority, waited: 0 }] };",
    });
    expect(definition.metrics?.[0]?.code).toBe(
      "return state.places.Backlog.count;",
    );
    expect(definition.scenarios?.[0]?.initialState.content).toEqual({
      Backlog: [
        [1, 0],
        [2, 0],
      ],
      Served: [],
    });
    // What does not name the place is as it was.
    const untouched = queueing();
    expect(definition.places[0]).toEqual({
      ...untouched.places[0],
      id: "Backlog",
    });
    expect(definition.types).toEqual(untouched.types);
    expect(definition.differentialEquations).toEqual(
      untouched.differentialEquations,
    );
  });

  test("gives the place a kernel writes to another id, and the key of its record follows", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({
      kind: "place",
      id: "Served",
      to: "Done",
    });

    expect(instance.definition.get().transitions[0]).toMatchObject({
      outputArcs: [{ placeId: "Done", weight: 1 }],
      transitionKernelCode:
        "return { Done: [{ priority: input.Queue[0].priority, waited: 0 }] };",
    });
  });

  test("is one change of the document: one undo takes the id and everything that followed it back", () => {
    const instance = createInstance(queueing());
    const changes: unknown[] = [];
    instance.handle.subscribe((event) => changes.push(event));

    instance.mutations.renameEntity({
      kind: "place",
      id: "Queue",
      to: "Backlog",
    });
    expect(changes).toHaveLength(1);

    expect(instance.handle.history!.undo()).toBe(true);
    expect(instance.definition.get()).toEqual(queueing());
  });

  test("writes the id and what names it, and nothing else", () => {
    const instance = createInstance(queueing());
    const paths: string[] = [];
    instance.handle.subscribe((event) =>
      paths.push(...(event.patches ?? []).map(({ path }) => path.join("/"))),
    );

    instance.mutations.renameEntity({
      kind: "transition",
      id: "Serve",
      to: "Dispatch",
    });

    expect(paths).toEqual(["transitions/0/id"]);
  });

  test("gives a parameter another id, and code and the overrides of a scenario follow, its label kept", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({
      kind: "parameter",
      id: "service_rate",
      to: "mu",
    });

    const definition = instance.definition.get();
    expect(definition.parameters).toEqual([
      { id: "mu", name: "Service rate", type: "real", defaultValue: "1" },
    ]);
    expect(definition.transitions[0]?.lambdaCode).toBe(
      "return input.Queue[0].priority * parameters.mu;",
    );
    expect(definition.differentialEquations[0]?.code).toBe(
      "return { waited: parameters.mu };",
    );
    expect(definition.scenarios?.[0]?.parameterOverrides).toEqual({
      mu: "scenario.speed * 2",
    });
  });

  test("gives a token type and a differential equation another id, and what refers to each follows", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({ kind: "type", id: "Job", to: "Order" });
    instance.mutations.renameEntity({
      kind: "differentialEquation",
      id: "Age",
      to: "Wait",
    });

    const definition = instance.definition.get();
    expect(definition.types[0]?.id).toBe("Order");
    expect(definition.places.map(({ colorId }) => colorId)).toEqual([
      "Order",
      "Order",
    ]);
    expect(definition.differentialEquations[0]).toMatchObject({
      id: "Wait",
      colorId: "Order",
    });
    expect(definition.places[0]?.dynamics).toEqual([
      { differentialEquationId: "Wait" },
    ]);
  });

  test("gives a token attribute another id within its type, and code that reads it follows", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({
      kind: "typeElement",
      ownerId: "Job",
      id: "waited",
      to: "wait_time",
    });

    const definition = instance.definition.get();
    expect(definition.types[0]?.elements).toEqual([
      { id: "priority", type: "integer" },
      { id: "wait_time", type: "real" },
    ]);
    expect(definition.transitions[0]?.transitionKernelCode).toBe(
      "return { Served: [{ priority: input.Queue[0].priority, wait_time: 0 }] };",
    );
    expect(definition.differentialEquations[0]?.code).toBe(
      "return { wait_time: parameters.service_rate };",
    );
    // A row of a scenario holds values by position, so it is as it was.
    expect(definition.scenarios?.[0]?.initialState.content).toEqual(
      queueing().scenarios?.[0]?.initialState.content,
    );
  });

  test("gives a metric, a scenario and a scenario parameter another id", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({
      kind: "metric",
      id: "backlog",
      to: "queue_length",
    });
    instance.mutations.renameEntity({
      kind: "scenario",
      id: "baseline",
      to: "rush_hour",
    });
    instance.mutations.renameEntity({
      kind: "scenarioParameter",
      ownerId: "rush_hour",
      id: "speed",
      to: "pace",
    });

    const definition = instance.definition.get();
    expect(definition.metrics?.map(({ id }) => id)).toEqual(["queue_length"]);
    expect(definition.scenarios?.[0]).toMatchObject({
      id: "rush_hour",
      scenarioParameters: [{ type: "real", id: "pace", default: 2 }],
      parameterOverrides: { service_rate: "scenario.pace * 2" },
    });
  });

  /** A component `Machine` placed twice, with a fusion and an arc on its ports. */
  const composed = (): SDCPN => ({
    ...cloneSDCPN(emptySDCPN),
    places: [
      { id: "Buffer", colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
    ],
    transitions: [
      {
        id: "Load",
        inputArcs: [{ placeId: "Buffer", weight: 1, type: "standard" }],
        outputArcs: [
          {
            endpoint: {
              kind: "componentPort",
              componentInstanceId: "M1",
              portPlaceId: "In",
            },
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: "return true;",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
    ],
    components: [
      {
        id: "Machine",
        places: [
          {
            id: "In",
            colorId: null,
            dynamicsEnabled: false,
            isPort: true,
            x: 0,
            y: 0,
          },
          {
            id: "Out",
            colorId: null,
            dynamicsEnabled: false,
            isPort: true,
            x: 200,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Work",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            lambdaType: "predicate",
            lambdaCode: "return true;",
            transitionKernelCode: "",
            x: 100,
            y: 0,
          },
        ],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    ],
    componentInstances: [
      {
        id: "M1",
        component: { id: "Machine" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
      {
        id: "M2",
        component: { id: "Machine" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
    fusions: [
      {
        id: "Handover",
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

  test("gives a component instance another id, and the arcs and fusions on its ports follow", () => {
    const instance = createInstance(composed());

    instance.mutations.renameEntity({
      kind: "componentInstance",
      id: "M1",
      to: "Mill",
    });

    const definition = instance.definition.get();
    expect(definition.componentInstances?.map(({ id }) => id)).toEqual([
      "Mill",
      "M2",
    ]);
    expect(definition.transitions[0]?.outputArcs).toEqual([
      {
        endpoint: {
          kind: "componentPort",
          componentInstanceId: "Mill",
          portPlaceId: "In",
        },
        weight: 1,
      },
    ]);
    expect(definition.fusions?.[0]?.members).toEqual([
      {
        kind: "componentPort",
        componentInstanceId: "Mill",
        portPlaceId: "Out",
      },
      { kind: "componentPort", componentInstanceId: "M2", portPlaceId: "In" },
    ]);
  });

  test("gives a component another id, and its instances follow", () => {
    const instance = createInstance(composed());

    instance.mutations.renameEntity({
      kind: "component",
      id: "Machine",
      to: "Press",
    });

    const definition = instance.definition.get();
    expect(definition.components?.map(({ id }) => id)).toEqual(["Press"]);
    expect(
      definition.componentInstances?.map(({ component }) => component),
    ).toEqual([{ id: "Press" }, { id: "Press" }]);
  });

  test("gives a port of a component another id with targetComponentId, and what names the port in the document follows", () => {
    const instance = createInstance(composed());

    instance.mutations.renameEntity({
      kind: "place",
      id: "In",
      to: "Inlet",
      targetComponentId: "Machine",
    });

    const definition = instance.definition.get();
    const [machine] = definition.components ?? [];
    expect(machine?.places.map(({ id }) => id)).toEqual(["Inlet", "Out"]);
    expect(machine?.transitions[0]?.inputArcs).toEqual([
      { placeId: "Inlet", weight: 1, type: "standard" },
    ]);
    expect(definition.transitions[0]?.outputArcs).toEqual([
      {
        endpoint: {
          kind: "componentPort",
          componentInstanceId: "M1",
          portPlaceId: "Inlet",
        },
        weight: 1,
      },
    ]);
    expect(definition.fusions?.[0]?.members[1]).toEqual({
      kind: "componentPort",
      componentInstanceId: "M2",
      portPlaceId: "Inlet",
    });
    // The place of the document is in another net: it keeps its id.
    expect(definition.places.map(({ id }) => id)).toEqual(["Buffer"]);
  });

  test("looks the entity up in the target net alone", () => {
    const instance = createInstance(composed());

    expect(() =>
      instance.mutations.renameEntity({ kind: "place", id: "In", to: "Inlet" }),
    ).toThrow(
      "Cannot rename `In`: the target net has no entity of kind `place` with that ID.",
    );
    expect(() =>
      instance.mutations.renameEntity({
        kind: "place",
        id: "Buffer",
        to: "Stock",
        targetComponentId: "Machine",
      }),
    ).toThrow("Cannot rename `Buffer`");
    expect(() =>
      instance.mutations.renameEntity({
        kind: "place",
        id: "In",
        to: "Inlet",
        targetComponentId: "Nowhere",
      }),
    ).toThrow("Component ID `Nowhere` does not exist.");
    expect(instance.definition.get()).toEqual(composed());
  });

  test("refuses an id of another kind of entity, and one the entity does not have", () => {
    const instance = createInstance(queueing());

    expect(() =>
      instance.mutations.renameEntity({ kind: "place", id: "Serve", to: "Go" }),
    ).toThrow(
      "Cannot rename `Serve`: the target net has no entity of kind `place` with that ID.",
    );
    expect(() =>
      instance.mutations.renameEntity({
        kind: "typeElement",
        ownerId: "Order",
        id: "waited",
        to: "wait_time",
      }),
    ).toThrow("Type ID `Order` does not exist in the target net.");
    expect(() =>
      instance.mutations.renameEntity({
        kind: "scenarioParameter",
        ownerId: "rush_hour",
        id: "speed",
        to: "pace",
      }),
    ).toThrow("Scenario ID `rush_hour` does not exist.");
    expect(instance.definition.get()).toEqual(queueing());
  });

  test("refuses an id its net already has, whatever the kind of the entity that has it", () => {
    const instance = createInstance(queueing());

    for (const to of ["Served", "Serve", "Job", "Age"]) {
      expect(() =>
        instance.mutations.renameEntity({ kind: "place", id: "Queue", to }),
      ).toThrow(
        `Cannot rename \`Queue\` to \`${to}\`: another entity has that ID already.`,
      );
    }
    for (const to of ["backlog", "baseline"]) {
      expect(() =>
        instance.mutations.renameEntity({
          kind: "parameter",
          id: "service_rate",
          to,
        }),
      ).toThrow("another entity has that ID already");
    }
    expect(() =>
      instance.mutations.renameEntity({
        kind: "typeElement",
        ownerId: "Job",
        id: "waited",
        to: "priority",
      }),
    ).toThrow("another entity has that ID already");
    expect(instance.definition.get()).toEqual(queueing());
  });

  test("lets a token attribute and a scenario parameter take an id the net has: each has a namespace of its own", () => {
    const instance = createInstance(queueing());

    instance.mutations.renameEntity({
      kind: "typeElement",
      ownerId: "Job",
      id: "waited",
      to: "service_rate",
    });
    instance.mutations.renameEntity({
      kind: "scenarioParameter",
      ownerId: "baseline",
      id: "speed",
      to: "backlog",
    });

    const definition = instance.definition.get();
    expect(definition.types[0]?.elements[1]?.id).toBe("service_rate");
    expect(definition.scenarios?.[0]?.scenarioParameters[0]?.id).toBe(
      "backlog",
    );
  });

  test("holds the new id to the case of its kind", () => {
    const instance = createInstance(queueing());

    for (const [kind, id, to] of [
      ["place", "Queue", "backlog"],
      ["place", "Queue", "Back log"],
      ["place", "Queue", ""],
      ["place", "Queue", "A".repeat(33)],
      ["parameter", "service_rate", "ServiceRate"],
      ["metric", "backlog", "true"],
    ] as const) {
      expect(() => instance.mutations.renameEntity({ kind, id, to })).toThrow();
    }
    expect(() =>
      instance.mutations.renameEntity({
        kind: "place",
        id: "Queue",
        to: "queue",
      }),
    ).toThrow("The ID of a place is written in PascalCase");
    expect(instance.definition.get()).toEqual(queueing());
  });

  test("asks for the owner of a token attribute and of a scenario parameter, and for no owner otherwise", () => {
    const instance = createInstance(queueing());

    expect(() =>
      instance.mutations.renameEntity({
        kind: "typeElement",
        id: "waited",
        to: "wait_time",
      }),
    ).toThrow(
      "Provide `ownerId`, the ID of the token type the entity belongs to.",
    );
    expect(() =>
      instance.mutations.renameEntity({
        kind: "scenarioParameter",
        id: "speed",
        to: "pace",
      }),
    ).toThrow(
      "Provide `ownerId`, the ID of the scenario the entity belongs to.",
    );
    expect(() =>
      instance.mutations.renameEntity({
        kind: "place",
        ownerId: "Job",
        id: "Queue",
        to: "Backlog",
      }),
    ).toThrow("Only a token attribute and a scenario parameter have an owner.");
    expect(instance.definition.get()).toEqual(queueing());
  });

  test("takes no targetComponentId for what belongs to the document", () => {
    const instance = createInstance({
      ...queueing(),
      components: composed().components,
    });

    for (const input of [
      { kind: "component", id: "Machine", to: "Press" },
      { kind: "metric", id: "backlog", to: "queue_length" },
      { kind: "scenario", id: "baseline", to: "rush_hour" },
      // The scenario has its new id by the time its parameter is renamed.
      {
        kind: "scenarioParameter",
        ownerId: "rush_hour",
        id: "speed",
        to: "pace",
      },
    ] as const) {
      expect(() =>
        instance.mutations.renameEntity({
          ...input,
          targetComponentId: "Machine",
        }),
      ).toThrow("Omit `targetComponentId` for them.");
      // Null names the document, as it does for every other action.
      instance.mutations.renameEntity({ ...input, targetComponentId: null });
    }
    const definition = instance.definition.get();
    expect(definition.components?.[0]?.id).toBe("Press");
    expect(definition.metrics?.[0]?.id).toBe("queue_length");
    expect(definition.scenarios?.[0]).toMatchObject({
      id: "rush_hour",
      scenarioParameters: [{ id: "pace" }],
    });
  });

  test("takes nothing but the kind, the two ids, the owner and the net", () => {
    const instance = createInstance(queueing());

    expect(() =>
      callActionWithUnknownInput(instance.mutations.renameEntity, {
        kind: "place",
        id: "Queue",
        to: "Backlog",
        name: "Backlog",
      }),
    ).toThrow();
    expect(() =>
      callActionWithUnknownInput(instance.mutations.renameEntity, {
        kind: "arc",
        id: "Queue",
        to: "Backlog",
      }),
    ).toThrow();
  });

  test("changes nothing when the entity has the id already", () => {
    const instance = createInstance(queueing());
    const changes: unknown[] = [];
    instance.handle.subscribe((event) => changes.push(event));

    instance.mutations.renameEntity({
      kind: "place",
      id: "Queue",
      to: "Queue",
    });

    expect(changes).toEqual([]);
    expect(instance.handle.history!.canUndo.get()).toBe(false);
  });

  test("renames nothing of an extension that is disabled", () => {
    const document = createJsonDocHandle({
      initial: cloneSDCPN(queueing()),
      capabilities: { disabledExtensions: ["parameters"] },
    });
    const instance = createPetrinaut({ document });
    const before = instance.definition.get();

    instance.mutations.renameEntity({
      kind: "parameter",
      id: "service_rate",
      to: "mu",
    });

    expect(instance.definition.get()).toBe(before);
  });

  test("repairs an id a document was loaded with that is not one of its kind", () => {
    const loaded = queueing();
    loaded.places[1]!.id = "served orders";
    loaded.transitions[0]!.outputArcs[0]!.placeId = "served orders";
    const instance = createInstance(loaded);

    instance.mutations.renameEntity({
      kind: "place",
      id: "served orders",
      to: "ServedOrders",
    });

    expect(instance.definition.get().places[1]?.id).toBe("ServedOrders");
    expect(instance.definition.get().transitions[0]?.outputArcs).toEqual([
      { placeId: "ServedOrders", weight: 1 },
    ]);
    // The place takes updates again.
    instance.mutations.updatePlace({
      placeId: "ServedOrders",
      update: { description: "Orders that were served" },
    });
    expect(instance.definition.get().places[1]).toMatchObject({
      id: "ServedOrders",
      description: "Orders that were served",
    });
  });

  test("gives a constraint an id of the root net, and carries a rename into its expression", () => {
    const instance = createInstance(queueing());
    instance.mutations.addMetric({
      id: "line_length",
      code: "// expression: Queue.count\nreturn 0;",
    });
    instance.mutations.addConstraint({
      id: "short_queue",
      expression: "Queue.count <= 10 AND line_length < 20",
    });

    expect(() =>
      instance.mutations.addConstraint({ id: "line_length", expression: "" }),
    ).toThrow("ID `line_length` already exists in the target net.");
    expect(() =>
      instance.mutations.addConstraint({ id: "Short queue", expression: "" }),
    ).toThrow("snake_case");

    instance.mutations.renameEntity({ kind: "place", id: "Queue", to: "Line" });
    instance.mutations.renameEntity({
      kind: "metric",
      id: "line_length",
      to: "waiting",
    });
    instance.mutations.renameEntity({
      kind: "constraint",
      id: "short_queue",
      to: "line_stays_short",
    });

    expect(instance.definition.get().constraints).toEqual([
      {
        id: "line_stays_short",
        expression: "Line.count <= 10 AND waiting < 20",
      },
    ]);
    expect(instance.definition.get().metrics?.at(-1)).toEqual({
      id: "waiting",
      code: '// expression: Line.count\nreturn state.places["Line"].count;',
    });
    expect(() =>
      instance.mutations.renameEntity({
        kind: "constraint",
        id: "line_stays_short",
        to: "waiting",
      }),
    ).toThrow("another entity has that ID already");
  });
});
