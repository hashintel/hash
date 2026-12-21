/**
 * Coverage gate: every example model must compile fully through the HIR —
 * there is no fallback compiler anymore, so any lowering failure here means
 * a shipped model cannot simulate.
 */
import { describe, expect, it } from "vitest";

import {
  cafeQueue,
  deploymentPipelineSDCPN,
  dronePatrol,
  planetsAndSatellites,
  probabilisticSatellitesSDCPN,
  productionMachines,
  satellitesWithAttraction,
  sirModel,
  supplyChainWithDisruption,
  supplyChainProfit,
} from "../examples/index";
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  getTransitionLogicAvailability,
} from "../extensions/extensions";
import { buildSimulation } from "../simulation/engine/build-simulation";
import { compileHirArtifacts } from "./compile";

import type { SDCPN } from "../types/sdcpn";

const EXAMPLES: [string, SDCPN][] = [
  ["production-with-machine-failure", productionMachines.petriNetDefinition],
  ["deployment-pipeline", deploymentPipelineSDCPN.petriNetDefinition],
  ["satellites-launcher", probabilisticSatellitesSDCPN.petriNetDefinition],
  ["satellites-attraction", satellitesWithAttraction.petriNetDefinition],
  ["planets-and-satellites", planetsAndSatellites.petriNetDefinition],
  ["sir-model", sirModel.petriNetDefinition],
  ["cafe-queue", cafeQueue.petriNetDefinition],
  ["drone-patrol", dronePatrol.petriNetDefinition],
  [
    "supply-chain-with-disruption",
    supplyChainWithDisruption.petriNetDefinition,
  ],
  ["supply-chain-profit", supplyChainProfit.petriNetDefinition],
];

describe("compileHirArtifacts on example models", () => {
  it.each(EXAMPLES)("compiles every item of %s", (_name, sdcpn) => {
    const { failures } = compileHirArtifacts(sdcpn);
    expect(
      failures.map((failure) => ({
        item: `${failure.itemType}:${failure.itemId}`,
        message: failure.diagnostics[0]?.message,
      })),
    ).toEqual([]);
  });

  it.each(EXAMPLES)(
    "compiles every lambda, kernel and dynamics of %s to the buffer ABI",
    (_name, sdcpn) => {
      const { artifacts, failures } = compileHirArtifacts(sdcpn);
      expect(failures).toEqual([]);
      expect(artifacts.version).toBe(4);
      expect(artifacts.fingerprint).toMatch(/^[0-9a-f]{16}$/);

      const colorById = new Map(
        [
          ...sdcpn.types,
          ...(sdcpn.components ?? []).flatMap((component) => component.types),
        ].map((color) => [color.id, color]),
      );

      const missing: string[] = [];
      const nets = [
        { net: sdcpn, component: null },
        ...(sdcpn.components ?? []).map((component) => ({
          net: component,
          component,
        })),
      ];
      for (const { net, component } of nets) {
        const differentialEquations = component
          ? component.differentialEquations
          : sdcpn.differentialEquations;
        const transitions = component
          ? component.transitions
          : sdcpn.transitions;

        for (const de of differentialEquations) {
          const color = de.colorId ? colorById.get(de.colorId) : undefined;
          if (
            color?.elements.some((element) => element.type === "real") &&
            !artifacts.dynamics[de.id]
          ) {
            missing.push(`dynamics:${de.id}`);
          }
        }
        for (const transition of transitions) {
          const availability = getTransitionLogicAvailability(
            transition,
            sdcpn,
            DEFAULT_PETRINAUT_EXTENSIONS,
            net,
          );
          if (
            availability.lambda &&
            transition.lambdaCode.trim() !== "" &&
            !artifacts.lambdas[transition.id]
          ) {
            missing.push(`lambda:${transition.id}`);
          }
          if (
            availability.transitionKernel &&
            !artifacts.kernels[transition.id]
          ) {
            missing.push(`kernel:${transition.id}`);
          }
        }
      }
      // Every declared metric (they use reduce/concat/guard ifs) must
      // compile to a buffer metric program — there is no other metric path.
      for (const metric of sdcpn.metrics ?? []) {
        if (!artifacts.metrics[metric.id]) {
          missing.push(`metric:${metric.id}`);
        }
      }
      expect(missing).toEqual([]);

      // Artifacts carry the buffer-ABI metadata the engine validates against.
      for (const artifact of Object.values(artifacts.lambdas)) {
        expect(typeof artifact.source).toBe("string");
        expect(typeof artifact.inputSlotCount).toBe("number");
      }
      for (const artifact of Object.values(artifacts.kernels)) {
        expect(typeof artifact.source).toBe("string");
        expect(typeof artifact.inputSlotCount).toBe("number");
        expect(typeof artifact.outputByteCount).toBe("number");
      }
      for (const artifact of Object.values(artifacts.dynamics)) {
        expect(typeof artifact.source).toBe("string");
      }
      for (const artifact of Object.values(artifacts.metrics)) {
        expect(typeof artifact.source).toBe("string");
        expect(Array.isArray(artifact.placeNames)).toBe(true);
      }
    },
  );

  it.each(EXAMPLES)("builds a runnable simulation for %s", (_name, sdcpn) => {
    const { artifacts } = compileHirArtifacts(sdcpn);
    const simulation = buildSimulation({
      sdcpn,
      initialMarking: {},
      parameterValues: {},
      seed: 1,
      dt: 0.1,
      maxTime: 1,
      hirArtifacts: artifacts,
    });
    expect(simulation.compiledTransitions.size).toBeGreaterThan(0);
  });
});

describe("compileHirArtifacts with arity dynamics", () => {
  const net = (code: string, arity: number): SDCPN => ({
    types: [
      {
        id: "body",
        name: "Body",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [
          { id: "x", name: "x", type: "real" },
          { id: "v", name: "v", type: "real" },
        ],
      },
    ],
    differentialEquations: [
      { id: "pull", name: "Pull", colorId: "body", code, arity },
    ],
    parameters: [],
    places: [
      {
        id: "space",
        name: "Space",
        colorId: "body",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "pull" }],
        x: 0,
        y: 0,
      },
    ],
    transitions: [],
  });

  it("carries the arity on the artifact", () => {
    const { artifacts, failures } = compileHirArtifacts(
      net(
        `const [a, b] = tokens;
return [{ v: b.x - a.x }, { v: a.x - b.x }];`,
        2,
      ),
    );
    expect(failures).toEqual([]);
    expect(artifacts.dynamics.pull).toMatchObject({ arity: 2 });
    expect(artifacts.dynamics.pull?.source).toContain("for (");
  });

  it("rejects a result with the wrong number of records", () => {
    const { failures } = compileHirArtifacts(
      net(
        `const [a, b] = tokens;
return [{ v: b.x - a.x }];`,
        2,
      ),
    );
    expect(failures).toMatchObject([
      { itemId: "pull", diagnostics: [{ code: "hir:dynamics-return" }] },
    ]);
    expect(failures[0]?.diagnostics[0]?.message).toContain(
      "2 derivative records",
    );
  });

  it("rejects an arity-1 result that is an array", () => {
    const { failures } = compileHirArtifacts(
      net(`return [{ v: token.x }];`, 1),
    );
    expect(failures[0]?.diagnostics[0]?.code).toBe("hir:dynamics-return");
    expect(failures[0]?.diagnostics[0]?.message).toContain(
      "one derivative record",
    );
  });

  it("rejects an index past the tuple", () => {
    const { failures } = compileHirArtifacts(
      net(`return [{ v: tokens[2].x }, { v: 0 }];`, 2),
    );
    expect(failures[0]?.diagnostics[0]?.code).toBe("hir:index-out-of-bounds");
  });
});

describe("compileHirArtifacts with a metric written as an expression", () => {
  const net = (expression: string): SDCPN => ({
    types: [],
    differentialEquations: [],
    parameters: [],
    places: ["Queue", "Served"].map((name) => ({
      id: name.toLowerCase(),
      name,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    })),
    transitions: [],
    metrics: [
      { id: "total", name: "Total", expression },
      { id: "served", name: "Done", expression: "Served" },
    ],
  });

  it("compiles the body the text lowers to", () => {
    const { artifacts, failures } = compileHirArtifacts(net("Queue + Served"));
    expect(failures).toEqual([]);
    expect(artifacts.metrics.total?.placeNames).toEqual(["Queue", "Served"]);
  });

  it("reports a text that does not check, gives it no artifact, and compiles the rest", () => {
    const { artifacts, failures } = compileHirArtifacts(net("Queue + Gone"));
    expect(failures).toEqual([
      {
        itemId: "total",
        itemType: "metric",
        diagnostics: [
          {
            code: "expression:does-not-check",
            message: 'No place, parameter or metric named "Gone".',
            severity: "error",
            span: { start: 8, length: 4 },
          },
        ],
      },
    ]);
    expect(artifacts.metrics.total).toBeUndefined();
    expect(artifacts.metrics.served?.placeNames).toEqual(["Served"]);
  });

  it("gives a blank text the artifact of 0", () => {
    const { artifacts, failures } = compileHirArtifacts(net("  "));
    expect(failures).toEqual([]);
    expect(artifacts.metrics.total?.placeNames).toEqual([]);
  });
});
