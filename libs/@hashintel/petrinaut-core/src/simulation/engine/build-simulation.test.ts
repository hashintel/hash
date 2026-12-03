import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../../hir";
import { compileSimulationFrameReader } from "../frames/frame-reader";
import { materializeEngineFrame } from "../frames/internal-frame";
import { decodePlaceTokens } from "../frames/internal-frame.test-helpers";
import { buildSimulation as buildSimulationRaw } from "./build-simulation";

import type { HirCompiledBufferLambda } from "../../hir-runtime";
import type { SimulationInput } from "./types";

/** buildSimulation with HIR artifacts compiled from the input's SDCPN (the
 * engine no longer compiles user code itself). */
function buildSimulation(
  input: SimulationInput,
): ReturnType<typeof buildSimulationRaw> {
  return buildSimulationRaw({
    ...input,
    hirArtifacts:
      input.hirArtifacts ??
      compileHirArtifacts(input.sdcpn, input.extensions).artifacts,
  });
}

/** Calls a buffer-ABI lambda with empty views (for constant lambdas whose
 * result does not depend on token attributes). */
function callLambda(
  lambdaFn: HirCompiledBufferLambda | undefined,
): number | boolean | undefined {
  return lambdaFn?.(
    new Float64Array(0),
    new BigUint64Array(0),
    new Uint8Array(0),
    new Int32Array(0),
    new Int32Array(0),
    new Float64Array(0),
  );
}

describe("buildSimulation", () => {
  it("packs and decodes integer and boolean token attributes", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [
          {
            id: "TypedEntity",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [
              { id: "amount", type: "real" },
              { id: "count", type: "integer" },
              { id: "active", type: "boolean" },
            ],
          },
        ],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "Place1",
            colorId: "TypedEntity",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
      },
      initialMarking: {
        Place1: [
          {
            amount: 1.25,
            count: 2.7,
            active: true,
          },
        ],
      },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    const simulationInstance = buildSimulation(input);
    const engineFrame = simulationInstance.frames[0]!;
    const frame = materializeEngineFrame(
      simulationInstance.frameLayout,
      engineFrame,
    );

    // Packed struct layout: amount (f64) @ 0, count (f64) @ 8, active (u8)
    // @ 16, stride rounded up to 24 bytes.
    expect(frame.buffer).toBeInstanceOf(Uint8Array);
    expect(frame.buffer.byteLength).toBe(24);
    expect(
      new Float64Array(frame.buffer.buffer, frame.buffer.byteOffset, 2),
    ).toEqual(new Float64Array([1.25, 3]));
    expect(frame.buffer[16]).toBe(1);

    const reader = compileSimulationFrameReader(input.sdcpn)(engineFrame, 0, 0);

    expect(reader.getPlaceTokens(input.sdcpn.places[0]!)).toEqual([
      {
        amount: 1.25,
        count: 3,
        active: true,
      },
    ]);
  });

  it("does not compile Lambda code when transition lambdas are unavailable", () => {
    const simulation = buildSimulation({
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "Input",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Move",
            inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "export default Lambda((",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
      },
      extensions: {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      },
      initialMarking: { Input: 1 },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    });

    expect(
      callLambda(simulation.compiledTransitions.get("Move")?.lambdaFn),
    ).toBe(true);
  });

  it("uses an always-firing stochastic Lambda when stochasticity is enabled and Lambda code is empty", () => {
    const simulation = buildSimulation({
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "Input",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Move",
            inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaType: "stochastic",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
      },
      initialMarking: { Input: 1 },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    });

    expect(
      callLambda(simulation.compiledTransitions.get("Move")?.lambdaFn),
    ).toBe(Infinity);
  });

  it("compiles predicate Lambda code when only stochasticity is enabled", () => {
    const simulation = buildSimulation({
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "Input",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Move",
            inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "export default Lambda(() => false);",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
      },
      extensions: {
        colors: false,
        stochasticity: true,
        dynamics: false,
        parameters: true,
        components: true,
      },
      initialMarking: { Input: 1 },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    });

    expect(
      callLambda(simulation.compiledTransitions.get("Move")?.lambdaFn),
    ).toBe(false);
  });

  it("still compiles predicate Lambda code when stochasticity is disabled but coloured inputs exist", () => {
    expect(() =>
      buildSimulation({
        sdcpn: {
          types: [
            {
              id: "Type1",
              iconSlug: "circle",
              displayColor: "#FF0000",
              elements: [{ id: "x", type: "real" }],
            },
          ],
          differentialEquations: [],
          parameters: [],
          places: [
            {
              id: "Input",
              colorId: "Type1",
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
          transitions: [
            {
              id: "Move",
              inputArcs: [{ placeId: "Input", weight: 1, type: "standard" }],
              outputArcs: [],
              lambdaType: "predicate",
              lambdaCode: "export default Lambda((",
              transitionKernelCode: "",
              x: 0,
              y: 0,
            },
          ],
        },
        extensions: {
          colors: true,
          stochasticity: false,
          dynamics: true,
          parameters: true,
          components: true,
        },
        initialMarking: {},
        parameterValues: {},
        seed: 42,
        dt: 0.1,
        maxTime: null,
      }),
    ).toThrow("The Lambda code for `Move` has not been compiled");
  });

  it("does not expose Distribution to transition kernels when stochasticity is disabled", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [
          {
            id: "Type1",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [{ id: "x", type: "real" }],
          },
        ],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "Target",
            colorId: "Type1",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Create",
            inputArcs: [],
            outputArcs: [{ placeId: "Target", weight: 1 }],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: `export default TransitionKernel(() => {
              return { Target: [{ x: Distribution.Uniform(0, 1) }] };
            });`,
            x: 0,
            y: 0,
          },
        ],
      },
      extensions: {
        colors: true,
        stochasticity: false,
        dynamics: true,
        parameters: true,
        components: true,
      },
      initialMarking: {},
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    // Distribution usage is rejected at compile time when stochasticity is
    // disabled — the kernel gets no artifact...
    const { artifacts, failures } = compileHirArtifacts(
      input.sdcpn,
      input.extensions,
    );
    expect(artifacts.kernels.Create).toBeUndefined();
    expect(failures).toMatchObject([
      { itemId: "Create", itemType: "transition-kernel" },
    ]);
    expect(failures[0]!.diagnostics[0]!.message).toMatch(
      /Distribution|stochasticity/,
    );

    // ...so the simulation refuses to start.
    expect(() => buildSimulation(input)).toThrow(/has not been compiled/);
  });

  it("ignores supplied parameter values when parameters are disabled", () => {
    const simulation = buildSimulation({
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [
          {
            id: "rate",
            name: "Rate",
            type: "real",
            defaultValue: "1",
          },
        ],
        places: [],
        transitions: [],
      },
      extensions: {
        colors: true,
        stochasticity: true,
        dynamics: true,
        parameters: false,
        components: true,
      },
      initialMarking: {},
      parameterValues: { rate: "5" },
      seed: 42,
      dt: 0.1,
      maxTime: null,
    });

    expect(simulation.parameterValues).toEqual({});
  });

  it("flattens component-port arcs to the port places of the instance's component", () => {
    const simulation = buildSimulation({
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "RootInput",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Send",
            inputArcs: [{ placeId: "RootInput", weight: 1, type: "standard" }],
            outputArcs: [
              {
                endpoint: {
                  kind: "componentPort",
                  componentInstanceId: "Processor1",
                  portPlaceId: "PortIn",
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
          {
            id: "Receive",
            inputArcs: [
              {
                endpoint: {
                  kind: "componentPort",
                  componentInstanceId: "Processor1",
                  portPlaceId: "PortOut",
                },
                weight: 1,
                type: "standard",
              },
            ],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 200,
            y: 0,
          },
        ],
        componentInstances: [
          {
            id: "Processor1",
            component: { id: "Processor" },
            parameterValues: {},
            x: 100,
            y: 0,
          },
        ],
        components: [
          {
            id: "Processor",
            places: [
              {
                id: "PortIn",
                colorId: null,
                dynamicsEnabled: false,
                isPort: true,
                x: 0,
                y: 0,
              },
              {
                id: "PortOut",
                colorId: null,
                dynamicsEnabled: false,
                isPort: true,
                x: 100,
                y: 0,
              },
            ],
            transitions: [
              {
                id: "Process",
                inputArcs: [{ placeId: "PortIn", weight: 1, type: "standard" }],
                outputArcs: [{ placeId: "PortOut", weight: 1 }],
                lambdaType: "predicate",
                lambdaCode: "",
                transitionKernelCode: "",
                x: 50,
                y: 0,
              },
            ],
            types: [],
            differentialEquations: [],
            parameters: [],
            componentInstances: [],
          },
        ],
      },
      initialMarking: { RootInput: 2 },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    });
    const frame = materializeEngineFrame(
      simulation.frameLayout,
      simulation.frames[0]!,
    );

    expect([...simulation.places.keys()].sort()).toEqual([
      "Processor1::PortIn",
      "Processor1::PortOut",
      "RootInput",
    ]);
    expect([...simulation.transitions.keys()].sort()).toEqual([
      "Processor1::Process",
      "Receive",
      "Send",
    ]);
    expect(simulation.compiledTransitions.get("Send")?.outputPlaces).toEqual([
      {
        placeId: "Processor1::PortIn",
        placeName: "Processor1::PortIn",
        weight: 1,
        elements: null,
        tokenLayout: null,
      },
    ]);
    expect(simulation.compiledTransitions.get("Receive")?.inputPlaces).toEqual([
      {
        placeId: "Processor1::PortOut",
        placeName: "Processor1::PortOut",
        weight: 1,
        arcType: "standard",
        elements: null,
        tokenLayout: null,
      },
    ]);
    expect(frame.places.RootInput?.count).toBe(2);
    expect(frame.places["Processor1::PortIn"]?.count).toBe(0);
    expect(frame.places["Processor1::PortOut"]?.count).toBe(0);
  });

  it("builds a simulation with a single place and initial tokens", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [
          {
            id: "Type1",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [
              { id: "x", type: "real" },
              { id: "y", type: "real" },
            ],
          },
        ],
        differentialEquations: [
          {
            arity: 1,
            id: "DifferentialEquation1",
            colorId: "Type1",
            code: "export default Dynamics((token) => ({}));",
          },
        ],
        parameters: [],
        places: [
          {
            id: "Place1",
            colorId: "Type1",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "DifferentialEquation1" }],
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
      },
      initialMarking: {
        Place1: [
          { x: 1.0, y: 2.0 },
          { x: 3.0, y: 4.0 },
        ],
      },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    const simulationInstance = buildSimulation(input);
    const engineFrame = simulationInstance.frames[0]!;
    const frame = materializeEngineFrame(
      simulationInstance.frameLayout,
      engineFrame,
    );

    // Verify simulation instance properties
    expect(simulationInstance.dt).toBe(0.1);
    expect(simulationInstance.rngState).toBe(42);
    expect(simulationInstance.currentFrameNumber).toBe(0);
    expect(simulationInstance.frames).toHaveLength(1);
    expect(simulationInstance.frames[0]).toBe(engineFrame);

    // Verify initial frame properties
    expect(simulationInstance.currentTime).toBe(0);
    expect(Object.keys(frame.places).length).toBe(1);
    expect(Object.keys(frame.transitions).length).toBe(0);

    // Verify place state
    const p1State = frame.places.Place1;
    expect(p1State).toBeDefined();
    expect(p1State?.count).toBe(2);
    expect(p1State?.byteOffset).toBe(0);
    const p1Type = simulationInstance.places.get("Place1")?.colorId;
    expect(p1Type).toBe("Type1");
    const typeDefinition = input.sdcpn.types.find((tp) => tp.id === p1Type);
    expect(typeDefinition?.elements.length).toBe(2);

    // Verify buffer contains the correct token values
    expect(
      decodePlaceTokens(simulationInstance.frameLayout, engineFrame, "Place1"),
    ).toEqual([
      { x: 1.0, y: 2.0 },
      { x: 3.0, y: 4.0 },
    ]);

    // Verify compiled functions exist
    expect(simulationInstance.differentialEquationFns.has("Place1")).toBe(true);
  });

  it("builds a simulation with multiple places, transitions, and proper buffer layout", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [
          {
            id: "Type1",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [{ id: "x", type: "real" }],
          },
          {
            id: "Type2",
            iconSlug: "square",
            displayColor: "#00FF00",
            elements: [
              { id: "x", type: "real" },
              { id: "y", type: "real" },
            ],
          },
        ],
        differentialEquations: [
          {
            arity: 1,
            id: "DifferentialEquation1",
            colorId: "Type1",
            code: "export default Dynamics((token) => ({}));",
          },
          {
            arity: 1,
            id: "DifferentialEquation2",
            colorId: "Type2",
            code: "export default Dynamics((token) => ({}));",
          },
        ],
        parameters: [],
        places: [
          {
            id: "Place1",
            colorId: "Type1",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "DifferentialEquation1" }],
            x: 0,
            y: 0,
          },
          {
            id: "Place2",
            colorId: "Type2",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "DifferentialEquation2" }],
            x: 100,
            y: 0,
          },
          {
            id: "Place3",
            colorId: "Type1",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "DifferentialEquation1" }],
            x: 200,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Transition1",
            inputArcs: [{ placeId: "Place1", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Place2", weight: 1 }],
            lambdaType: "stochastic",
            lambdaCode: "export default Lambda((tokens) => { return 1.0; });",
            transitionKernelCode:
              "export default TransitionKernel((input) => ({ Place2: [{ x: 1.0, y: 2.0 }] }));",
            x: 50,
            y: 0,
          },
          {
            id: "Transition2",
            inputArcs: [{ placeId: "Place2", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Place3", weight: 1 }],
            lambdaType: "stochastic",
            lambdaCode: "export default Lambda((tokens) => { return 2.0; });",
            transitionKernelCode:
              "export default TransitionKernel((input) => ({ Place3: [{ x: 5.0 }] }));",
            x: 150,
            y: 0,
          },
        ],
      },
      initialMarking: {
        Place1: [{ x: 10.0 }, { x: 20.0 }, { x: 30.0 }],
        Place2: [{ x: 1.0, y: 2.0 }],
        // Place3 has no initial tokens
      },
      parameterValues: {},
      seed: 123,
      dt: 0.05,
      maxTime: null,
    };

    const simulationInstance = buildSimulation(input);
    const engineFrame = simulationInstance.frames[0]!;
    const frame = materializeEngineFrame(
      simulationInstance.frameLayout,
      engineFrame,
    );

    // Verify simulation instance properties
    expect(simulationInstance.dt).toBe(0.05);
    expect(simulationInstance.rngState).toBe(123);

    // Verify all places exist
    expect(Object.keys(frame.places).length).toBe(3);

    // Verify Place1 state (places are sorted by ID, so Place1 comes first)
    const p1State = frame.places.Place1;
    expect(p1State?.count).toBe(3);
    expect(p1State?.byteOffset).toBe(0);
    const p1Type = simulationInstance.places.get("Place1")?.colorId;
    expect(p1Type).toBe("Type1");
    const p1TypeDef = input.sdcpn.types.find((tp) => tp.id === p1Type);
    expect(p1TypeDef?.elements.length).toBe(1);

    // Verify Place2 state (comes after Place1)
    const p2State = frame.places.Place2;
    expect(p2State?.count).toBe(1);
    expect(p2State?.byteOffset).toBe(24); // After Place1's 3 tokens × 8-byte stride
    const p2Type = simulationInstance.places.get("Place2")?.colorId;
    expect(p2Type).toBe("Type2");
    const p2TypeDef = input.sdcpn.types.find((tp) => tp.id === p2Type);
    expect(p2TypeDef?.elements.length).toBe(2);

    // Verify Place3 state (comes after Place2, has no tokens)
    const p3State = frame.places.Place3;
    expect(p3State?.count).toBe(0);
    expect(p3State?.byteOffset).toBe(40); // After Place1's 24 bytes + Place2's 16 bytes
    const p3Type = simulationInstance.places.get("Place3")?.colorId;
    expect(p3Type).toBe("Type1");
    const p3TypeDef = input.sdcpn.types.find((tp) => tp.id === p3Type);
    expect(p3TypeDef?.elements.length).toBe(1);

    // Verify buffer layout: [Place1: {x:10}, {x:20}, {x:30} | Place2: {x:1, y:2}]
    expect(
      decodePlaceTokens(simulationInstance.frameLayout, engineFrame, "Place1"),
    ).toEqual([{ x: 10 }, { x: 20 }, { x: 30 }]);
    expect(
      decodePlaceTokens(simulationInstance.frameLayout, engineFrame, "Place2"),
    ).toEqual([{ x: 1, y: 2 }]);
    expect(
      decodePlaceTokens(simulationInstance.frameLayout, engineFrame, "Place3"),
    ).toEqual([]);

    // Verify transitions exist with initial state
    expect(Object.keys(frame.transitions).length).toBe(2);
    expect(frame.transitions.Transition1?.timeSinceLastFiringMs).toBe(0);
    expect(frame.transitions.Transition2?.timeSinceLastFiringMs).toBe(0);
    expect(frame.transitions.Transition1).not.toHaveProperty("instance");
    expect(simulationInstance.transitions.get("Transition1")?.id).toBe(
      "Transition1",
    );

    // Verify all compiled functions exist
    expect(simulationInstance.differentialEquationFns.size).toBe(3);
    expect(simulationInstance.compiledTransitions.size).toBe(2);

    // Verify compiled functions are callable
    const compiledTransition =
      simulationInstance.compiledTransitions.get("Transition1");
    expect(compiledTransition).toBeDefined();
    expect(typeof compiledTransition?.lambdaFn).toBe("function");

    const kernelTransition =
      simulationInstance.compiledTransitions.get("Transition2");
    expect(kernelTransition).toBeDefined();
    expect(typeof kernelTransition?.kernelFn).toBe("function");
  });

  it("throws error when initialMarking references non-existent place", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [
          {
            id: "Type1",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [{ id: "x", type: "real" }],
          },
        ],
        differentialEquations: [
          {
            arity: 1,
            id: "DifferentialEquation1",
            colorId: "Type1",
            code: "export default Dynamics((token) => ({}));",
          },
        ],
        parameters: [],
        places: [
          {
            id: "Place1",
            colorId: "Type1",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "DifferentialEquation1" }],
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
      },
      initialMarking: {
        p_nonexistent: [{ x: 1.0 }],
      },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    expect(() => buildSimulation(input)).toThrow(
      "Place with ID p_nonexistent in initialMarking does not exist in SDCPN",
    );
  });

  it("throws error when colored initial marking is not token records", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [
          {
            id: "Type1",
            iconSlug: "circle",
            displayColor: "#FF0000",
            elements: [
              { id: "x", type: "real" },
              { id: "y", type: "real" },
            ],
          },
        ],
        differentialEquations: [
          {
            arity: 1,
            id: "DifferentialEquation1",
            colorId: "Type1",
            code: "export default Dynamics((token) => ({}));",
          },
        ],
        parameters: [],
        places: [
          {
            id: "Place1",
            colorId: "Type1", // Type has 2 dimensions
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "DifferentialEquation1" }],
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
      },
      initialMarking: {
        Place1: 2,
      },
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    expect(() => buildSimulation(input)).toThrow(
      "Initial marking for colored place Place1 must be an array of token records",
    );
  });

  it("rejects nets whose ids collide with Object.prototype members", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places: [],
        transitions: [
          {
            id: "constructor",
            inputArcs: [],
            outputArcs: [],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 0,
            y: 0,
          },
        ],
      },
      initialMarking: {},
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    expect(() => buildSimulation(input)).toThrow(
      'reserved JavaScript property names as identifiers: transition id "constructor"',
    );
  });

  it("keeps initial marking reads off the prototype chain", () => {
    const input: SimulationInput = {
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places: [
          {
            id: "Place1",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
      },
      // An own `__proto__` key, as JSON.parse would produce it. The place id
      // "Place1" has no entry, and nothing may leak in from the prototype chain.
      initialMarking: JSON.parse('{"__proto__": 3}') as Record<string, number>,
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    };

    expect(() => buildSimulation(input)).toThrow(
      "Place with ID __proto__ in initialMarking does not exist in SDCPN",
    );
  });

  describe("ids", () => {
    const place = (id: string) => ({
      id,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const inputWith = (
      places: ReturnType<typeof place>[],
    ): SimulationInput => ({
      sdcpn: {
        types: [],
        differentialEquations: [],
        parameters: [],
        places,
        transitions: [],
      },
      initialMarking: {},
      parameterValues: {},
      seed: 42,
      dt: 0.1,
      maxTime: null,
    });

    it("refuses a net in which two entities share an id", () => {
      expect(() =>
        buildSimulation(inputWith([place("Queue"), place("Queue")])),
      ).toThrow(
        "The net cannot run until its IDs are fixed. Place `Queue` shares its ID with another place of the net. Every ID is unique there.",
      );
    });

    it("refuses a net with an id that is not an id of its kind", () => {
      expect(() => buildSimulation(inputWith([place("waiting room")]))).toThrow(
        "The net cannot run until its IDs are fixed. Place `waiting room` of the net: The ID of a place is written in PascalCase",
      );
    });
  });
});
