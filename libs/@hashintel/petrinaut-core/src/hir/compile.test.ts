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

  it("compiles a text compared with an attribute of a token that is a string", () => {
    const base = net("SUM(FILTER(Queue, .kind = 'contract'), .qty)");
    const { artifacts, failures } = compileHirArtifacts({
      ...base,
      types: [
        {
          id: "order",
          name: "Order",
          iconSlug: "circle",
          displayColor: "#000000",
          elements: [
            { id: "kind", name: "kind", type: "string" },
            { id: "qty", name: "qty", type: "real" },
          ],
        },
      ],
      places: base.places.map((place) =>
        place.name === "Queue" ? { ...place, colorId: "order" } : place,
      ),
    });
    expect(failures).toEqual([]);
    expect(artifacts.metrics.total?.placeNames).toEqual(["Queue"]);
  });
});

describe("compileHirArtifacts with constraints", () => {
  const net = (expressions: Record<string, string>): SDCPN => ({
    types: [
      {
        id: "customer",
        name: "Customer",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [{ id: "wait", name: "wait", type: "real" }],
      },
    ],
    differentialEquations: [
      {
        id: "waiting",
        name: "Waiting",
        colorId: "customer",
        code: "return { wait: 1 };",
        arity: 1,
      },
    ],
    parameters: [],
    places: [
      {
        id: "queue",
        name: "Queue",
        colorId: "customer",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "waiting" }],
        x: 0,
        y: 0,
      },
      {
        id: "served",
        name: "Served",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    ],
    transitions: [],
    constraints: Object.entries(expressions).map(([id, expression]) => ({
      id,
      name: id,
      expression,
    })),
  });

  it("carries the HIR of each comparison only when includeHir is set", () => {
    const firstAtom = (options?: { includeHir: boolean }) => {
      const bounded = compileHirArtifacts(
        net({ bounded: "Served <= 10" }),
        undefined,
        options,
      ).artifacts.constraints?.bounded;
      return bounded?.compiled ? bounded.atoms[0] : undefined;
    };
    expect(firstAtom({ includeHir: true })?.hir?.surface).toBe("metric");
    expect(firstAtom()).toMatchObject({ holdsAtZero: true });
    expect(firstAtom()?.hir).toBeUndefined();
  });

  it("compiles each comparison as a margin, with the formula over them", () => {
    const { artifacts, failures } = compileHirArtifacts(
      net({
        bounded: "Served <= 10",
        both: "ALWAYS[0, 5](Served < 10) and not EVENTUALLY(Served = 4)",
      }),
    );
    expect(failures).toEqual([]);

    const bounded = artifacts.constraints?.bounded;
    expect(bounded).toMatchObject({
      compiled: true,
      atoms: [{ holdsAtZero: true, shape: "discrete", placeNames: ["Served"] }],
      formula: { kind: "atom", atom: 0 },
    });

    expect(artifacts.constraints?.both).toMatchObject({
      compiled: true,
      atoms: [
        { holdsAtZero: false, shape: "discrete" },
        { holdsAtZero: true, shape: "discrete" },
      ],
      formula: {
        kind: "and",
        operands: [
          {
            kind: "always",
            window: { from: 0, to: 5 },
            operand: { kind: "atom", atom: 0 },
          },
          {
            kind: "not",
            operand: {
              kind: "eventually",
              window: null,
              operand: { kind: "atom", atom: 1 },
            },
          },
        ],
      },
    });
  });

  it("marks a comparison that reads a value moving between events", () => {
    const { artifacts } = compileHirArtifacts(
      net({ patient: "MAX(Queue, .wait) < 30" }),
    );
    expect(artifacts.constraints?.patient).toMatchObject({
      compiled: true,
      atoms: [{ holdsAtZero: false, shape: "continuous" }],
    });
  });

  it("takes the shape from the places as they run", () => {
    // `Tank` declares no dynamics, and is fused with a port that has some.
    const base = net({ level: "MAX(Tank, .wait, 0) < 30" });
    const { artifacts, failures } = compileHirArtifacts({
      ...base,
      places: [
        ...base.places,
        {
          id: "tank",
          name: "Tank",
          colorId: "customer",
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
      metrics: [
        {
          id: "level",
          name: "Level",
          code: "return state.places.Tank.tokens.reduce((sum, token) => sum + token.wait, 0);",
        },
      ],
      components: [
        {
          id: "drain",
          name: "Drain",
          types: base.types,
          differentialEquations: base.differentialEquations,
          parameters: [],
          places: [
            {
              id: "in",
              name: "In",
              colorId: "customer",
              isPort: true,
              dynamicsEnabled: true,
              dynamics: [{ differentialEquationId: "waiting" }],
              x: 0,
              y: 0,
            },
          ],
          transitions: [],
          componentInstances: [],
        },
      ],
      componentInstances: [
        {
          id: "drain-1",
          name: "drain1",
          component: { id: "drain" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
      fusions: [
        {
          id: "level",
          members: [
            { kind: "place", placeId: "tank" },
            {
              kind: "componentPort",
              componentInstanceId: "drain-1",
              portPlaceId: "in",
            },
          ],
        },
      ],
    });
    expect(failures).toEqual([]);
    expect(artifacts.constraints?.level).toMatchObject({
      compiled: true,
      atoms: [{ shape: "continuous" }],
    });
    expect(artifacts.metrics.level?.shape).toBe("continuous");
  });

  it("keeps a constraint that does not check out of the failures of the net", () => {
    const { artifacts, failures } = compileHirArtifacts(
      net({ unknown: "Backlog < 4", number: "Served + 1", draft: " " }),
    );
    expect(failures).toEqual([]);
    expect(artifacts.constraints?.unknown).toEqual({
      compiled: false,
      reason: expect.stringContaining("Backlog") as string,
    });
    expect(artifacts.constraints?.number).toMatchObject({ compiled: false });
    expect(artifacts.constraints).not.toHaveProperty("draft");
  });

  it("keeps a constraint id that names a member of Object as its own entry", () => {
    const { artifacts } = compileHirArtifacts(
      net({ ["__proto__"]: "Served <= 10" }),
    );
    expect(Object.keys(artifacts.constraints ?? {})).toEqual(["__proto__"]);
  });

  /**
   * A metric that adds up `rows` rows of fifty counts each, and `comparisons`
   * constraints that each read it.
   */
  const readingOneMetric = (rows: number, comparisons: number): SDCPN => {
    const sumOf = (values: string[]) => values.join(" + ");
    const rowNames = Array.from({ length: rows }, (_, row) => `row${row}`);
    const counts = Array.from(
      { length: 50 },
      () => "state.places.Served.count",
    );
    return {
      ...net(
        Object.fromEntries(
          Array.from({ length: comparisons }, (_, index) => [
            `c${index}`,
            `Sum < ${index}`,
          ]),
        ),
      ),
      metrics: [
        {
          id: "sum",
          name: "Sum",
          code: [
            ...rowNames.map((name) => `const ${name} = ${sumOf(counts)};`),
            `return ${sumOf(rowNames)};`,
          ].join("\n"),
        },
      ],
    };
  };

  it("compiles every comparison that reads one small metric", () => {
    const { artifacts, failures } = compileHirArtifacts(readingOneMetric(1, 4));
    expect(failures).toEqual([]);
    expect(
      Object.values(artifacts.constraints ?? {}).map(
        ({ compiled }) => compiled,
      ),
    ).toEqual([true, true, true, true]);
  });

  it("stops binding a large metric into the comparisons that read it at the limit", () => {
    const comparisons = 60;
    const started = Date.now();
    const { artifacts, failures } = compileHirArtifacts(
      readingOneMetric(40, comparisons),
    );
    const elapsedMs = Date.now() - started;

    expect(failures).toEqual([]);
    expect(artifacts.metrics.sum).toBeDefined();
    expect(artifacts.constraints?.c0).toMatchObject({ compiled: true });
    expect(artifacts.constraints?.[`c${comparisons - 1}`]).toEqual({
      compiled: false,
      reason: expect.stringContaining(
        "more of those copies than one net may compile",
      ) as string,
    });
    // Each comparison takes its own copy of the metric: without a limit the
    // copies grow with the number of comparisons.
    expect(elapsedMs).toBeLessThan(2_000);
  });

  it("leaves the places as written where the components expand past the limit", () => {
    // Each component holds two instances of the next: 2^25 places in all.
    const depth = 25;
    const base = net({ bounded: "Served <= 10" });
    const started = Date.now();
    const { artifacts, failures } = compileHirArtifacts({
      ...base,
      componentInstances: [
        {
          id: "top",
          name: "top",
          component: { id: "level0" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
      components: Array.from({ length: depth }, (_, index) => ({
        id: `level${index}`,
        name: `level${index}`,
        types: [],
        differentialEquations: [],
        parameters: [],
        transitions: [],
        places: [
          {
            id: `inner${index}`,
            name: `Inner${index}`,
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        componentInstances:
          index + 1 < depth
            ? ["left", "right"].map((side) => ({
                id: `${side}${index}`,
                name: `${side}${index}`,
                component: { id: `level${index + 1}` },
                parameterValues: {},
                x: 0,
                y: 0,
              }))
            : [],
      })),
    });
    const elapsedMs = Date.now() - started;

    expect(failures).toEqual([]);
    expect(artifacts.constraints?.bounded).toMatchObject({
      compiled: true,
      atoms: [{ shape: "discrete" }],
    });
    expect(elapsedMs).toBeLessThan(1_000);
  });
});
