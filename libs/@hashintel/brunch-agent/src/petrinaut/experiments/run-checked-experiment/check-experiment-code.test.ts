import { describe, expect, test } from "vitest";

import {
  canonicalizePetrinautIds,
  DEFAULT_PETRINAUT_EXTENSIONS,
  type ImportStates,
  type PetrinautExperimentRequest,
  type Scenario,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import * as examples from "@hashintel/petrinaut-core/examples";

import { checkExperimentCode } from "./check-experiment-code";

const noImports: ImportStates = new Map();

/** The net as the editor holds it: every id canonical, as a request's become. */
const asLoaded = (net: SDCPN): SDCPN =>
  canonicalizePetrinautIds(structuredClone(net));

const sir = examples.sirModel.petriNetDefinition;
const production = examples.productionMachines.petriNetDefinition;

const sirRequest: PetrinautExperimentRequest = {
  name: "Outbreak",
  scenarioId: "scenario__seasonal_flu",
  scenarioParameterValues: {},
  runCount: 2,
  seed: 1,
  dt: 0.1,
  maxTime: 1,
  metricIds: ["metric__infected_fraction"],
  execution: { mode: "simulate" },
};

const check = (net: SDCPN, request: PetrinautExperimentRequest = sirRequest) =>
  checkExperimentCode({
    net: asLoaded(net),
    imports: noImports,
    extensions: DEFAULT_PETRINAUT_EXTENSIONS,
    request,
  });

const withScenario = (
  net: SDCPN,
  change: (scenario: Scenario) => Partial<Scenario>,
): SDCPN => ({
  ...net,
  scenarios: (net.scenarios ?? []).map((scenario) => ({
    ...scenario,
    ...change(scenario),
  })),
});

const withMetricCode = (net: SDCPN, id: string, code: string): SDCPN => ({
  ...net,
  metrics: (net.metrics ?? []).map((metric) => {
    if (metric.id !== id) return metric;
    const { expression: _expression, ...fields } = metric;
    return { ...fields, code };
  }),
});

const sirWithCodeInitialState = (content: string) =>
  withScenario(sir, () => ({ initialState: { type: "code", content } }));

describe("checkExperimentCode", () => {
  test("passes a request whose scenario and metrics compile", () => {
    expect(check(sir)).toEqual({ ok: true });
  });

  test("names a metric with a syntax error, with Petrinaut's message", () => {
    expect(
      check(withMetricCode(sir, "metric__infected_fraction", "return 1 +;")),
    ).toEqual({
      ok: false,
      errors: [
        {
          item: "metric",
          id: expect.any(String) as unknown,
          name: "InfectedFraction",
          label: "Infected Fraction",
          message: "Expression expected.",
        },
      ],
    });
  });

  test("names a metric whose expression does not check, with what it does not check for", () => {
    const drafted: SDCPN = {
      ...sir,
      metrics: (sir.metrics ?? []).map((metric) =>
        metric.id === "metric__infected_fraction"
          ? {
              id: metric.id,
              name: metric.name,
              title: metric.title,
              expression: "Infected + Gone",
            }
          : metric,
      ),
    };
    expect(check(drafted)).toEqual({
      ok: false,
      errors: [
        {
          item: "metric",
          id: expect.any(String) as unknown,
          name: "InfectedFraction",
          label: "Infected Fraction",
          message: 'No place, parameter or metric named "Gone".',
        },
      ],
    });
  });

  test("names a scenario with a syntax error", () => {
    expect(
      check(sirWithCodeInitialState("return { Susceptible: 990, Infected: ;")),
    ).toMatchObject({
      ok: false,
      errors: [
        {
          item: "scenario",
          name: "SeasonalFlu",
          message: expect.stringContaining("Expression expected.") as unknown,
        },
      ],
    });
  });

  test("names a scenario that reads a place the net doesn't have", () => {
    expect(
      check(
        sirWithCodeInitialState(
          "return { Susceptible: 990, Infected: 10, Nope: 3 };",
        ),
      ),
    ).toMatchObject({
      ok: false,
      errors: [
        {
          item: "scenario",
          name: "SeasonalFlu",
          message: expect.stringContaining("`Nope` is not a place") as unknown,
        },
      ],
    });
  });

  test("names a scenario that reads a scenario parameter it doesn't have", () => {
    expect(
      check(
        withScenario(sir, () => ({
          parameterOverrides: { param__infection_rate: "scenario.nope" },
          initialState: { type: "per_place", content: {} },
        })),
      ),
    ).toMatchObject({
      ok: false,
      errors: [
        {
          item: "scenario",
          name: "SeasonalFlu",
          message: expect.stringContaining("nope") as unknown,
        },
      ],
    });
  });

  test("reports a scenario whose compile throws as that scenario's error", () => {
    const result = check(
      withScenario(production, () => ({
        initialState: {
          type: "code",
          content:
            "return { RawMaterial: 10, AvailableMachines: [{ machine_damage_ratio: 'x' }] };",
        },
      })),
      {
        ...sirRequest,
        scenarioId: "scenario__default_production",
        metricIds: ["metric__good_products"],
      },
    );
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          item: "scenario",
          id: expect.any(String) as unknown,
          name: "DefaultProduction",
          label: "Default Production",
          message:
            "Scenario initial state token.machine_damage_ratio must be a finite number.",
        },
      ],
    });
  });

  test("names only the metric that fails when the request lists a good one and a bad one", () => {
    const result = check(
      withMetricCode(
        production,
        "metric__average_machine_damage",
        "return state.places.Nope.count;",
      ),
      {
        ...sirRequest,
        scenarioId: "scenario__default_production",
        metricIds: ["metric__good_products", "metric__average_machine_damage"],
      },
    );
    expect(result).toMatchObject({
      ok: false,
      errors: [{ item: "metric", name: "AverageMachineDamage" }],
    });
    expect(result.ok ? [] : result.errors).toHaveLength(1);
  });

  test("ignores a metric the request doesn't list", () => {
    expect(
      check(withMetricCode(production, "metric__yield", "return 1 +;"), {
        ...sirRequest,
        scenarioId: "scenario__default_production",
        metricIds: ["metric__good_products"],
      }),
    ).toEqual({ ok: true });
  });

  test("leaves a scenario or metric the net doesn't have to the run", () => {
    expect(
      check(sir, {
        ...sirRequest,
        scenarioId: "scenario__nope",
        metricIds: ["metric__nope"],
      }),
    ).toEqual({ ok: true });
  });
});

describe("checkExperimentCode on Petrinaut's examples", () => {
  // No example declares extension settings, so each runs with the defaults.
  // A request names at least one metric; a net with none gets a constant one,
  // so its scenarios are still checked.
  const cases = Object.entries(examples).flatMap(
    ([exampleName, { petriNetDefinition }]) => {
      const net: SDCPN =
        (petriNetDefinition.metrics ?? []).length > 0
          ? petriNetDefinition
          : {
              ...petriNetDefinition,
              metrics: [
                { id: "metric__constant", name: "Constant", code: "return 0;" },
              ],
            };
      return (net.scenarios ?? []).map((scenario) => ({
        exampleName,
        net,
        scenario,
      }));
    },
  );

  test("covers every example that has scenarios", () => {
    expect(new Set(cases.map(({ exampleName }) => exampleName)).size).toBe(
      Object.values(examples).filter(
        ({ petriNetDefinition }) =>
          (petriNetDefinition.scenarios ?? []).length > 0,
      ).length,
    );
  });

  test.each(cases)(
    "passes $exampleName's scenario $scenario.name with the net's metrics",
    ({ net, scenario }) => {
      const metricIds = (net.metrics ?? []).slice(0, 20).map(({ id }) => id);
      expect(
        check(net, {
          ...sirRequest,
          scenarioId: scenario.id,
          scenarioParameterValues: Object.fromEntries(
            scenario.scenarioParameters.map((parameter) => [
              parameter.name,
              {
                mode: "fixed",
                value:
                  parameter.type === "boolean"
                    ? parameter.default !== 0
                    : parameter.default,
              },
            ]),
          ),
          metricIds,
        }),
      ).toEqual({ ok: true });
    },
  );
});

/**
 * Each local the previous one concatenated with itself: Petrinaut's emitter
 * grows about fourfold with every local (13 take seconds), which is why the
 * check runs in a worker with a time limit. A few locals compile quickly.
 */
test("compiles a metric that concatenates its tokens with themselves", () => {
  const planets = examples.planetsAndSatellites.petriNetDefinition;
  const locals = 6;
  const code = [
    "const t0 = state.places.Space.tokens;",
    ...Array.from(
      { length: locals },
      (_, index) => `const t${index + 1} = t${index}.concat(t${index});`,
    ),
    `return t${locals}.reduce((sum, body) => sum + body.mass, 0);`,
  ].join("\n");
  expect(
    check(withMetricCode(planets, "metric__total_mass", code), {
      ...sirRequest,
      scenarioId: "scenario__sun_planets_moon",
      metricIds: ["metric__total_mass"],
    }),
  ).toEqual({ ok: true });
});
