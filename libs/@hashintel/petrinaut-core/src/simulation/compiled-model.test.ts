import { beforeAll, describe, expect, it } from "vitest";

import { sirModel } from "../examples";
import { compilePetrinautModel } from "./compiled-model";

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
        Susceptible: 20,
        Infected: 2,
        Recovered: 0,
      },
      parameterValues: { infection_rate: "1.5", recovery_rate: "0.8" },
      metrics: ["infected_fraction"],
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
          Susceptible: 20,
          Infected: 2,
          Recovered: 0,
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
        metrics: ["missing_metric"],
        maxSteps: 0,
      }),
    ).toThrow('Metric "missing_metric" does not exist in the model');
  });

  it("uses the extension-sanitized model for metadata", () => {
    const restrictedModel = compilePetrinautModel({
      sdcpn: {
        places: [
          {
            id: "Place",
            colorId: "Color",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [
          {
            id: "Color",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ id: "value", type: "real" }],
          },
        ],
        differentialEquations: [],
        parameters: [
          {
            id: "parameter",
            name: "Parameter",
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

  it("rejects duplicate metric ids before runs or HIR artifacts can be overwritten", () => {
    const metric = sirModel.petriNetDefinition.metrics?.[0];
    expect(metric).toBeDefined();

    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...sirModel.petriNetDefinition,
          metrics: [metric!, { ...metric!, description: "Duplicate id" }],
        },
      }),
    ).toThrow(
      'Model metric ids must be unique because run results are keyed by id: "infected_fraction"',
    );
  });

  it("rejects metrics that have no compiled artifact", () => {
    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...sirModel.petriNetDefinition,
          metrics: [{ id: "empty", code: "" }],
        },
      }),
    ).toThrow(
      'Metric "empty" has not been compiled. Check the model\'s metric diagnostics.',
    );
  });

  it("refuses a metric id such as __proto__, which run results would be keyed by", () => {
    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          ...sirModel.petriNetDefinition,
          metrics: [
            {
              id: "__proto__",
              code: "return 7;",
            },
          ],
        },
      }),
    ).toThrow(
      'reserved JavaScript property names as identifiers: metric id "__proto__"',
    );
  });

  it("validates model references before returning a ready runner", () => {
    expect(() =>
      compilePetrinautModel({
        sdcpn: {
          places: [
            {
              id: "Place",
              colorId: "MissingColor",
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
      "Type with ID MissingColor referenced by place Place does not exist in SDCPN",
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
            name: "Count",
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
          initialMarking: { Susceptible: count },
          maxSteps: 0,
        }),
      ).toThrow(
        "Initial marking for uncolored place Susceptible must be an integer between 0 and 4294967295",
      );
    },
  );

  it("returns token counts only for root places advertised by metadata", () => {
    const place = (id: string) => ({
      id,
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    const componentModel = compilePetrinautModel({
      sdcpn: {
        places: [place("Root")],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
        componentInstances: [
          {
            id: "Worker",
            component: { id: "WorkerComponent" },
            parameterValues: {},
            x: 0,
            y: 0,
          },
        ],
        components: [
          {
            id: "WorkerComponent",
            places: [place("Internal")],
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
      "Root",
    ]);
    expect(
      componentModel.run({
        initialMarking: { Root: 2 },
        maxSteps: 0,
        seed: 1,
      }).finalPlaceTokenCounts,
    ).toEqual({ Root: 2 });
  });

  it("accepts record arrays for colors with no elements", () => {
    const emptyColorModel = compilePetrinautModel({
      sdcpn: {
        places: [
          {
            id: "EmptyColoredPlace",
            colorId: "EmptyColor",
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [
          {
            id: "EmptyColor",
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
        initialMarking: { EmptyColoredPlace: [{}, {}] },
        maxSteps: 0,
        seed: 1,
      }).finalPlaceTokenCounts,
    ).toEqual({ EmptyColoredPlace: 2 });
  });
});
