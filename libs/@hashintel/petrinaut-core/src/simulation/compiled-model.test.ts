import { beforeAll, describe, expect, it } from "vitest";

import { bakeryCounter, sirModel } from "../examples";
import { compileHirArtifacts } from "../hir";
import { compilePetrinautModel } from "./compiled-model";

import type { SDCPN } from "../types/sdcpn";
import type { PetrinautCompiledModel } from "./compiled-model";

describe("compilePetrinautModel", () => {
  let model: PetrinautCompiledModel;

  beforeAll(() => {
    model = compilePetrinautModel({ sdcpn: sirModel.petriNetDefinition });
  });

  it("generates a valid seed when one is not supplied", () => {
    const result = model.run({ maxSteps: 0 });

    expect(result.seed).toBeGreaterThanOrEqual(1);
    expect(result.seed).toBeLessThanOrEqual(2_147_483_647);
  });

  it.each([-1, 1.5, 2_147_483_648, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid seed %s",
    (seed) => {
      expect(() => model.run({ maxSteps: 0, seed })).toThrow(
        "Run config seed must be an integer between 0 and 2147483647",
      );
    },
  );

  it("accepts the full seeded RNG range", () => {
    expect(model.run({ maxSteps: 0, seed: 0 }).seed).toBe(0);
    expect(model.run({ maxSteps: 0, seed: 2_147_483_647 }).seed).toBe(
      2_147_483_647,
    );
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects non-finite maxTime %s",
    (maxTime) => {
      expect(() => model.run({ maxTime })).toThrow(
        "Run config maxTime must be a finite non-negative number or null",
      );
    },
  );

  it("rejects negative maxTime", () => {
    expect(() => model.run({ maxTime: -1 })).toThrow(
      "Run config maxTime must be a finite non-negative number or null",
    );
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid dt %s",
    (dt) => {
      expect(() => model.run({ maxTime: 1, dt })).toThrow(
        "Run config dt must be a finite positive number",
      );
    },
  );

  it("requires at least one stopping condition", () => {
    expect(() => Reflect.apply(model.run, model, [])).toThrow(
      "Run config requires either maxTime or maxSteps",
    );
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid maxSteps %s",
    (maxSteps) => {
      expect(() => model.run({ maxSteps })).toThrow(
        "Run config maxSteps must be a non-negative integer",
      );
    },
  );

  it("keeps repeated seeded runs isolated and deterministic", () => {
    const config = {
      initialMarking: {
        place__susceptible: 20,
        place__infected: 2,
        place__recovered: 0,
      },
      parameterValues: { infection_rate: "1.5", recovery_rate: "0.8" },
      metrics: ["InfectedFraction"],
      maxSteps: 10,
      dt: 0.1,
      seed: 4242,
    } as const;

    expect(model.run(config)).toEqual(model.run(config));
  });

  it.each([
    { dt: 1, maxTime: 0.5, expectedFrames: 2 },
    { dt: 0.1, maxTime: 1, expectedFrames: 11 },
  ])(
    "stops exactly at maxTime with dt=$dt",
    ({ dt, maxTime, expectedFrames }) => {
      const result = model.run({
        initialMarking: {
          place__susceptible: 20,
          place__infected: 2,
          place__recovered: 0,
        },
        maxTime,
        dt,
        seed: 42,
      });

      expect(result.completionReason).toBe("maxTime");
      expect(result.finalTime).toBe(maxTime);
      expect(result.frameCount).toBe(expectedFrames);
    },
  );

  it("validates requested metrics before constructing a run", () => {
    expect(() =>
      model.run({
        initialMarking: { missing_place: 1 },
        metrics: ["Missing metric"],
        maxSteps: 0,
      }),
    ).toThrow('Metric "Missing metric" does not exist in the model');
  });

  it("uses the extension-sanitized model for metadata", () => {
    const restrictedModel = compilePetrinautModel({
      sdcpn: {
        places: [
          {
            id: "place",
            name: "Place",
            colorId: "color",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [
          {
            id: "color",
            name: "Color",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "value", name: "value", type: "real" }],
          },
        ],
        differentialEquations: [],
        parameters: [
          {
            id: "parameter",
            name: "parameter",
            title: "Parameter",
            type: "real",
            defaultValue: "1",
          },
        ],
        scenarios: [],
        metrics: [],
      },
      extensions: {
        colors: false,
        stochasticity: true,
        dynamics: false,
        parameters: false,
        components: true,
      },
    });

    expect(restrictedModel.metadata.parameters).toEqual([]);
    expect(
      restrictedModel.metadata.places.every((place) => place.color === null),
    ).toBe(true);
  });

  it("rejects duplicate metric names before runs can overwrite results", () => {
    const metric = sirModel.petriNetDefinition.metrics?.[0];
    expect(metric).toBeDefined();

    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...sirModel.petriNetDefinition,
          metrics: [metric!, { ...metric!, id: "duplicate-metric" }],
        },
      }),
    ).toThrow(
      'Model metric names must be unique because run results are keyed by name: "InfectedFraction"',
    );
  });

  it("rejects duplicate metric ids before HIR artifacts can be overwritten", () => {
    const metric = sirModel.petriNetDefinition.metrics?.[0];
    expect(metric).toBeDefined();

    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...sirModel.petriNetDefinition,
          metrics: [metric!, { ...metric!, name: "Duplicate id" }],
        },
      }),
    ).toThrow(`Model metric ids must be unique: "${metric!.id}"`);
  });

  it("rejects metrics that have no compiled artifact", () => {
    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...sirModel.petriNetDefinition,
          metrics: [{ id: "empty", name: "Empty", code: "" }],
        },
      }),
    ).toThrow(
      'Metric "Empty" has not been compiled. Check the model\'s metric diagnostics.',
    );
  });

  it("returns metric names such as __proto__ as own result properties", () => {
    const protoMetricModel = compilePetrinautModel({
      sdcpn: {
        ...sirModel.petriNetDefinition,
        metrics: [
          {
            id: "proto-metric",
            name: "__proto__",
            code: "return 7;",
          },
        ],
      },
    });

    const result = protoMetricModel.run({
      metrics: ["__proto__"],
      maxSteps: 0,
      seed: 1,
    });
    expect(Object.hasOwn(result.metrics, "__proto__")).toBe(true);
    expect(result.metrics.__proto__).toBe(7);
  });

  it("validates model references before returning a ready runner", () => {
    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          places: [
            {
              id: "place",
              name: "Place",
              colorId: "missing-color",
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
        },
      }),
    ).toThrow(
      "Type with ID missing-color referenced by place place does not exist in SDCPN",
    );
  });

  it("enforces integer parameter types for direct Core callers", () => {
    const integerModel = compilePetrinautModel({
      sdcpn: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [
          {
            id: "count",
            name: "count",
            title: "Count",
            type: "integer",
            defaultValue: "1",
          },
        ],
      },
    });

    expect(() =>
      integerModel.run({
        parameterValues: { count: "1.5" },
        maxSteps: 0,
      }),
    ).toThrow('Parameter "count" must be an integer');
  });

  it.each([-1, 1.5, 4_294_967_296])(
    "rejects invalid uncolored markings for direct Core callers: %s",
    (count) => {
      expect(() =>
        model.run({
          initialMarking: { place__susceptible: count },
          maxSteps: 0,
        }),
      ).toThrow(
        "Initial marking for uncolored place place__susceptible must be an integer between 0 and 4294967295",
      );
    },
  );

  it("returns token counts only for root places advertised by metadata", () => {
    const place = (id: string) => ({
      id,
      name: id,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const componentModel = compilePetrinautModel({
      sdcpn: {
        places: [place("root")],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
        componentInstances: [
          {
            id: "worker",
            name: "Worker",
            component: { id: "worker-component" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        components: [
          {
            id: "worker-component",
            name: "Worker component",
            places: [place("internal")],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
            componentInstances: [],
          },
        ],
      },
    });

    expect(componentModel.metadata.places.map(({ id }) => id)).toEqual([
      "root",
    ]);
    expect(
      componentModel.run({
        initialMarking: { root: 2 },
        maxSteps: 0,
        seed: 1,
      }).finalPlaceTokenCounts,
    ).toEqual({ root: 2 });
  });

  it("accepts record arrays for colors with no elements", () => {
    const emptyColorModel = compilePetrinautModel({
      sdcpn: {
        places: [
          {
            id: "empty-colored-place",
            name: "EmptyColoredPlace",
            colorId: "empty-color",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [
          {
            id: "empty-color",
            name: "EmptyColor",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [],
          },
        ],
        differentialEquations: [],
        parameters: [],
      },
    });

    expect(
      emptyColorModel.run({
        initialMarking: { "empty-colored-place": [{}, {}] },
        maxSteps: 0,
        seed: 1,
      }).finalPlaceTokenCounts,
    ).toEqual({ "empty-colored-place": 2 });
  });
});

describe("simulate", () => {
  const bakery = compilePetrinautModel({
    sdcpn: bakeryCounter.petriNetDefinition,
  });
  const constraintNames = (bakeryCounter.petriNetDefinition.constraints ?? [])
    .map(({ name }) => name)
    .sort();
  const sirMarking = {
    place__susceptible: 20,
    place__infected: 2,
    place__recovered: 0,
  };

  it("says what the run makes of each constraint of the net, by name", () => {
    const run = bakery.simulate({ maxTime: 60, seed: 1234 });

    expect(run.completionReason).toBe("maxTime");
    expect(run.finalTime).toBe(60);
    expect(Object.keys(run.constraints).sort()).toEqual(constraintNames);
    // The oven outpaces the customers, so the tenth loaf is always sold.
    expect(run.constraints.TenSold).toMatchObject({
      status: "monitored",
      verdict: { holds: true },
      approximate: false,
    });
    expect(run.finalPlaceTokenCounts.place__sold).toBeGreaterThanOrEqual(10);
  });

  it("gives the same run for the same seed", () => {
    const config = { maxTime: 30, seed: 4242, metrics: ["ServiceLevel"] };

    expect(bakery.simulate(config)).toEqual(bakery.simulate(config));
  });

  it("steps with JS adaptive at its default error bound when no simulator is named", () => {
    const config = { maxTime: 30, seed: 7 };

    expect(bakery.simulate(config)).toEqual(
      bakery.simulate({
        ...config,
        simulator: { id: "js-adaptive", parameters: { tolerance: 1e-6 } },
      }),
    );
  });

  it("steps with the simulator it is given", () => {
    const run = bakery.simulate({
      simulator: { id: "js-fixed-step", parameters: { dt: 0.01 } },
      maxTime: 20,
      seed: 1234,
    });

    expect(run.finalTime).toBeCloseTo(20, 9);
    expect(Object.keys(run.constraints).sort()).toEqual(constraintNames);
  });

  it("evaluates the metrics asked for on the state the run ends in", () => {
    const run = bakery.simulate({
      maxTime: 30,
      seed: 99,
      metrics: ["ShelfRoom"],
    });

    expect(run.metrics).toEqual({
      ShelfRoom: 6 - run.finalPlaceTokenCounts.place__shelf!,
    });
  });

  it("starts from the initial marking and stops where the net deadlocks", () => {
    const sir = compilePetrinautModel({
      sdcpn: {
        ...sirModel.petriNetDefinition,
        constraints: [
          {
            id: "constraint__all_recover",
            name: "AllRecover",
            expression: "EVENTUALLY(Infected = 0)",
          },
        ],
      },
    });

    const run = sir.simulate({
      initialMarking: sirMarking,
      maxTime: 1_000,
      seed: 3,
    });

    // Nobody is left to infect or to recover, so no transition can fire.
    expect(run.completionReason).toBe("deadlock");
    expect(run.finalTime).toBeLessThan(1_000);
    expect(run.finalPlaceTokenCounts.place__infected).toBe(0);
    expect(run.constraints.AllRecover).toMatchObject({
      status: "monitored",
      verdict: { holds: true },
    });
  });

  it("advances the tokens of an equation that allows it exactly, as a simulation in the editor does", () => {
    const decay: SDCPN = {
      places: [
        {
          id: "cell",
          name: "Cell",
          colorId: "real",
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "decay" }],
          x: 0,
          y: 0,
        },
      ],
      // A transition that never fires keeps the run going to its end.
      transitions: [
        {
          id: "watch",
          name: "Watch",
          inputArcs: [{ placeId: "cell", weight: 1, type: "read" }],
          outputArcs: [],
          lambdaType: "stochastic",
          lambdaCode: "export default Lambda(() => 0);",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
      types: [
        {
          id: "real",
          name: "Real",
          iconSlug: "circle",
          displayColor: "#000",
          elements: [{ id: "x", name: "x", type: "real" }],
        },
      ],
      differentialEquations: [
        {
          id: "decay",
          name: "Decay",
          colorId: "real",
          arity: 1,
          code: "export default Dynamics((token) => ({ x: -token.x }));",
        },
      ],
      parameters: [],
      metrics: [
        {
          id: "metric-level",
          name: "Level",
          code: "return state.places.Cell.tokens[0].x;",
        },
      ],
    };
    const config = {
      initialMarking: { cell: [{ x: 4 }] },
      maxTime: 1,
      seed: 1,
      metrics: ["Level"],
    };

    const run = compilePetrinautModel({ sdcpn: decay }).simulate(config);
    const withTrees = compilePetrinautModel({
      sdcpn: decay,
      hirArtifacts: compileHirArtifacts(decay, undefined, { includeHir: true })
        .artifacts,
    }).simulate(config);

    expect(run.finalTime).toBe(1);
    expect(run.metrics.Level).toBe(withTrees.metrics.Level);
    expect(run.metrics.Level).toBeCloseTo(4 * Math.exp(-1), 12);
  });

  it("returns no constraint for a net that has none", () => {
    const run = compilePetrinautModel({
      sdcpn: sirModel.petriNetDefinition,
    }).simulate({ initialMarking: sirMarking, maxTime: 1, seed: 1 });

    expect(run.constraints).toEqual({});
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects maxTime %s",
    (maxTime) => {
      expect(() => bakery.simulate({ maxTime })).toThrow(
        "Simulation config maxTime must be a finite non-negative number",
      );
    },
  );

  it("rejects a seed outside the range of the generator", () => {
    expect(() => bakery.simulate({ maxTime: 1, seed: -1 })).toThrow(
      "Simulation config seed must be an integer between 0 and 2147483647",
    );
  });

  it("rejects two constraints of one name before a result can be overwritten", () => {
    const [constraint] = bakeryCounter.petriNetDefinition.constraints ?? [];
    expect(constraint).toBeDefined();

    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...bakeryCounter.petriNetDefinition,
          constraints: [constraint!, { ...constraint!, id: "duplicate" }],
        },
      }),
    ).toThrow(
      `Model constraint names must be unique because run results are keyed by name: "${constraint!.name}"`,
    );
  });
});
