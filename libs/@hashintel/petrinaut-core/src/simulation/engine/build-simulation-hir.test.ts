/**
 * End-to-end tests for HIR-compiled artifacts: the engine runs buffer-ABI
 * programs only — identical inputs must produce identical frames (including
 * RNG stream evolution), simulations without artifacts must fail with a
 * per-item error, and stale artifact metadata must be rejected.
 */
import { describe, expect, it } from "vitest";

import { compileHirArtifacts } from "../../hir";
import { decodePlaceTokens } from "../frames/internal-frame.test-helpers";
import { buildSimulation } from "./build-simulation";
import { computeNextFrame } from "./compute-next-frame";

import type { HirArtifacts } from "../../hir-runtime";
import type { SDCPN } from "../../types/sdcpn";
import type { SimulationInput, SimulationInstance } from "./types";

const sdcpn: SDCPN = {
  types: [
    {
      id: "Particle",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [
        { id: "x", type: "real" },
        { id: "v", type: "real" },
        { id: "generation", type: "integer" },
      ],
    },
  ],
  differentialEquations: [
    {
      id: "Oscillator",
      colorId: "Particle",
      arity: 1,
      code: `export default Dynamics(({ x, v }, parameters) => {
  return { x: v, v: -parameters.k * x };
});`,
    },
  ],
  parameters: [
    {
      id: "k",
      name: "Spring constant",
      type: "real",
      defaultValue: "2",
    },
    {
      id: "rate",
      name: "Rate",
      type: "real",
      defaultValue: "5",
    },
  ],
  places: [
    {
      id: "Source",
      colorId: "Particle",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Oscillator" }],
      x: 0,
      y: 0,
    },
    {
      id: "Target",
      colorId: "Particle",
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "Hop",
      lambdaType: "stochastic",
      inputArcs: [{ placeId: "Source", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Target", weight: 1 }],
      lambdaCode: `export default Lambda((input, parameters) => {
  const { x } = input.Source[0];
  if (x > 0) return parameters.rate;
  return 0.5;
});`,
      transitionKernelCode: `export default TransitionKernel((input, parameters) => {
  const noise = Distribution.Gaussian(0, 0.1);
  return {
    Target: [
      {
        x: input.Source[0].x,
        v: noise.map((value) => value + input.Source[0].v),
        generation: input.Source[0].generation + 1,
      },
    ],
  };
});`,
      x: 0,
      y: 0,
    },
  ],
};

function makeInput(hirArtifacts?: SimulationInput["hirArtifacts"]) {
  return {
    sdcpn,
    initialMarking: {
      Source: [
        { x: 1, v: 0, generation: 0 },
        { x: -0.5, v: 2, generation: 0 },
      ],
      Target: [],
    },
    parameterValues: { k: "2", rate: "5" },
    seed: 1234,
    dt: 0.05,
    maxTime: null,
    hirArtifacts,
  } satisfies SimulationInput;
}

function runFrames(instance: SimulationInstance, count: number): number[][] {
  let simulation = instance;
  const frames: number[][] = [];
  for (let step = 0; step < count; step++) {
    const result = computeNextFrame(simulation);
    simulation = result.simulation;
    const frame = simulation.frames[simulation.currentFrameNumber]!;
    frames.push([...new Float64Array(frame)]);
  }
  return frames;
}

describe("buildSimulation with HIR artifacts", () => {
  it("compiles buffer programs for all three surfaces", () => {
    const { artifacts, failures } = compileHirArtifacts(sdcpn);
    expect(failures).toEqual([]);
    expect(artifacts.version).toBe(4);
    expect(artifacts.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(typeof artifacts.dynamics.Oscillator!.source).toBe("string");
    expect(typeof artifacts.lambdas.Hop!.source).toBe("string");
    expect(artifacts.lambdas.Hop!.inputSlotCount).toBe(1);
    expect(typeof artifacts.kernels.Hop!.source).toBe("string");
    expect(artifacts.kernels.Hop!.inputSlotCount).toBe(1);
    // One output token: x(f64) + v(f64) + generation(f64) → 24-byte stride.
    expect(artifacts.kernels.Hop!.outputByteCount).toBe(24);
  });

  it("instantiates buffer programs and scratch for the engine", () => {
    const { artifacts } = compileHirArtifacts(sdcpn);
    const simulation = buildSimulation(makeInput(artifacts));
    const compiled = simulation.compiledTransitions.get("Hop")!;
    expect(typeof compiled.lambdaFn).toBe("function");
    expect(typeof compiled.kernelFn).toBe("function");
    expect(compiled.placeBases).toHaveLength(1);
    expect(compiled.indices).toHaveLength(1);
    expect(compiled.kernelStaging).toHaveLength(24);
  });

  it("produces identical frames for identical inputs (deterministic)", () => {
    const { artifacts } = compileHirArtifacts(sdcpn);

    const firstRun = buildSimulation(makeInput(artifacts));
    const secondRun = buildSimulation(makeInput(artifacts));

    expect(runFrames(firstRun, 50)).toEqual(runFrames(secondRun, 50));
  });

  it("throws a per-item error when artifacts are missing", () => {
    expect(() => buildSimulation(makeInput())).toThrow(/has not been compiled/);
  });

  it("throws when artifact metadata is stale", () => {
    const { artifacts } = compileHirArtifacts(sdcpn);
    const stale: HirArtifacts = {
      ...artifacts,
      lambdas: {
        Hop: { ...artifacts.lambdas.Hop!, inputSlotCount: 99 },
      },
    };
    expect(() => buildSimulation(makeInput(stale))).toThrow(
      /does not match|stale|has not been compiled/i,
    );
  });

  it("rejects artifacts from an unsupported ABI version", () => {
    const { artifacts } = compileHirArtifacts(sdcpn);
    const stale = { ...artifacts, version: 3 } as unknown as HirArtifacts;

    expect(() => buildSimulation(makeInput(stale))).toThrow(
      /unsupported version 3/i,
    );
  });

  it("rejects artifacts compiled for a different same-width layout", () => {
    const { artifacts } = compileHirArtifacts(sdcpn);
    const reorderedSdcpn: SDCPN = {
      ...sdcpn,
      types: sdcpn.types.map((type) => ({
        ...type,
        elements: [...type.elements].reverse(),
      })),
    };

    expect(() =>
      buildSimulation({ ...makeInput(artifacts), sdcpn: reorderedSdcpn }),
    ).toThrow(/do not match the current net/i);
  });
});

/**
 * The root net and the component `Stage` each define a token type, a place,
 * a differential equation and a transition under one id: an id is unique
 * within its net only. `Drift` moves a token up in the root net and down in
 * the component, and `Hop` is closed in the root net and open in the
 * component, where its arc asks for more tokens than its place holds.
 */
const netOf = (drift: number, open: boolean, hopWeight: number) => ({
  types: [
    {
      id: "Particle",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [{ id: "x", type: "real" as const }],
    },
  ],
  differentialEquations: [
    {
      id: "Drift",
      colorId: "Particle",
      arity: 1,
      code: `export default Dynamics((token) => ({ x: ${drift} }));`,
    },
  ],
  parameters: [],
  places: [
    {
      id: "Pool",
      colorId: "Particle",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Drift" }],
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "Hop",
      lambdaType: "predicate" as const,
      inputArcs: [
        { placeId: "Pool", weight: hopWeight, type: "standard" as const },
      ],
      outputArcs: [],
      lambdaCode: `export default Lambda(() => ${open});`,
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
});

const twoNets: SDCPN = {
  ...netOf(1, false, 1),
  componentInstances: [
    {
      id: "Stage1",
      component: { id: "Stage" },
      parameterValues: {},
      x: 0,
      y: 0,
    },
  ],
  components: [{ id: "Stage", ...netOf(-3, true, 5) }],
};

describe("items of one id in two nets", () => {
  it("compiles the code of each net under a key of its own", () => {
    const { artifacts, failures } = compileHirArtifacts(twoNets);

    expect(failures).toEqual([]);
    expect(Object.keys(artifacts.dynamics).sort()).toEqual([
      "Drift",
      "Stage::Drift",
    ]);
    expect(Object.keys(artifacts.lambdas).sort()).toEqual([
      "Hop",
      "Stage::Hop",
    ]);
    expect(artifacts.dynamics.Drift!.source).not.toBe(
      artifacts.dynamics["Stage::Drift"]!.source,
    );
  });

  it("runs each item with the code of its own net", () => {
    const { artifacts } = compileHirArtifacts(twoNets);
    const built = buildSimulation({
      sdcpn: twoNets,
      initialMarking: { Pool: [{ x: 0 }], "Stage1::Pool": [{ x: 0 }] },
      parameterValues: {},
      seed: 1,
      dt: 0.5,
      maxTime: null,
      hirArtifacts: artifacts,
    });

    const lambdaOf = (transitionId: string) =>
      built.compiledTransitions
        .get(transitionId)
        ?.lambdaFn(
          new Float64Array(0),
          new BigUint64Array(0),
          new Uint8Array(0),
          new Int32Array(0),
          new Int32Array(0),
          new Float64Array(0),
        );
    expect(lambdaOf("Hop")).toBe(false);
    expect(lambdaOf("Stage1::Hop")).toBe(true);

    const { simulation } = computeNextFrame(built);
    const frame = simulation.frames[simulation.currentFrameNumber]!;
    expect(decodePlaceTokens(simulation.frameLayout, frame, "Pool")).toEqual([
      { x: 0.5 },
    ]);
    expect(
      decodePlaceTokens(simulation.frameLayout, frame, "Stage1::Pool"),
    ).toEqual([{ x: -1.5 }]);
  });

  it("names the net of an item whose code does not compile", () => {
    const broken: SDCPN = {
      ...twoNets,
      components: [
        {
          ...twoNets.components![0]!,
          differentialEquations: [
            {
              id: "Drift",
              colorId: "Particle",
              arity: 1,
              code: "export default Dynamics((token) => ({ y: 1 }));",
            },
          ],
        },
      ],
    };

    expect(
      compileHirArtifacts(broken).failures.map(
        ({ itemId, componentId, itemType }) => ({
          itemId,
          componentId,
          itemType,
        }),
      ),
    ).toEqual([
      {
        itemId: "Drift",
        componentId: "Stage",
        itemType: "differential-equation",
      },
    ]);
  });
});
