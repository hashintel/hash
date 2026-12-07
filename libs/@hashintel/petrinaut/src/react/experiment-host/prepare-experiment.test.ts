import { expect, it } from "vitest";

import { sirModel } from "@hashintel/petrinaut-core/examples";

import { prepareExperiment } from "./prepare-experiment";

const sirDefinition = sirModel.petriNetDefinition;

it.each(["simulate", "optimize"] as const)(
  "retains selected metric distributions for %s requests",
  (mode) => {
    const { input } = prepareExperiment(
      {
        name: "SIR experiment",
        scenarioId: "SeasonalFlu",
        scenarioParameterValues:
          mode === "optimize"
            ? { infected_ratio: { mode: "range", min: 0.01, max: 0.1 } }
            : {},
        runCount: 100_000,
        seed: 42,
        dt: 1,
        maxTime: 10,
        metricIds: ["InfectedFraction"],
        execution:
          mode === "optimize"
            ? {
                mode,
                objectiveMetricId: "InfectedFraction",
                direction: "minimize",
                steps: 3,
                runsPerStep: 8,
              }
            : { mode },
      },
      sirDefinition,
      sirModel.title,
    );
    expect(input.runCount).toBe(100_000);
    expect(input.metricSpecs).toEqual([
      {
        id: "InfectedFraction",
        label: "InfectedFraction",
        kind: "expression",
        code: sirDefinition.metrics![0]!.code,
        sampleRuns: "all",
        runOutput: { type: "distribution" },
      },
    ]);
  },
);

it("selects one scenario and objective from a model with several scenarios and metrics", () => {
  const definition = structuredClone(sirDefinition);
  definition.metrics = [
    ...(definition.metrics ?? []),
    {
      id: "SusceptibleCount",
      code: "return state.places.Susceptible.count;",
    },
  ];
  const { input, optimization } = prepareExperiment(
    {
      name: "SIR optimization",
      scenarioId: "SeasonalFlu",
      scenarioParameterValues: {
        population: { mode: "fixed", value: 100 },
        infected_ratio: { mode: "range", min: 0.01, max: 0.1 },
      },
      runCount: 25,
      seed: 42,
      dt: 1,
      maxTime: 10,
      metricIds: ["InfectedFraction", "SusceptibleCount"],
      execution: {
        mode: "optimize",
        objectiveMetricId: "InfectedFraction",
        direction: "minimize",
        steps: 3,
        runsPerStep: 8,
      },
    },
    definition,
    sirModel.title,
  );

  expect(input.metricSpecs.map((metric) => metric.id)).toEqual([
    "InfectedFraction",
    "SusceptibleCount",
  ]);
  expect(
    optimization?.model.definition.scenarios?.map((scenario) => scenario.id),
  ).toEqual(["SeasonalFlu"]);
  expect(
    optimization?.model.definition.metrics?.map((metric) => metric.id),
  ).toEqual(["InfectedFraction"]);
  expect(definition.scenarios).toHaveLength(4);
  expect(definition.metrics).toHaveLength(2);
});
