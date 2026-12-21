/**
 * A built-in sample optimisation study for the dashboard prototype, so an
 * optimisation report can be laid out before a study has run in this
 * session. Parameter names come from the open net when it has any; the
 * trials, objective and constraint outcomes are generated, not simulated.
 */
import { createRandom, gaussian } from "./sample-random";

import type { DashboardExperimentSource } from "./dashboard-data";
import type {
  DashboardOptimizationParameter,
  DashboardOptimizationSummary,
  DashboardOptimizationTrial,
} from "./optimization-summary";
import type {
  MonteCarloUserDefinedMetricFrame,
  SDCPN,
} from "@hashintel/petrinaut-core";

const SAMPLE_TRIAL_COUNT = 60;
const SAMPLE_RUNS_PER_TRIAL = 80;

const FALLBACK_PARAMETERS: DashboardOptimizationParameter[] = [
  {
    identifier: "packing_lines",
    name: "Packing lines",
    min: 2,
    max: 9,
    integer: true,
  },
  {
    identifier: "line_speed",
    name: "Line speed",
    min: 80,
    max: 160,
    integer: false,
  },
  {
    identifier: "batch_size",
    name: "Batch size",
    min: 200,
    max: 600,
    integer: true,
  },
];

const SAMPLE_CONSTRAINTS = [
  { id: "constraint-temperature", name: "Production temperature < 28 °C" },
  { id: "constraint-pressure", name: "Reactor pressure < 5 bar" },
];

const titleCase = (identifier: string): string =>
  identifier
    .replace(/[_-]+/g, " ")
    .replace(/^\w/, (first) => first.toUpperCase());

/** Rounds a continuous value to 1/200th of its parameter's range, so samples stay distinct and in range. */
const roundToRange = (
  value: number,
  parameter: DashboardOptimizationParameter,
): number => {
  const step = (parameter.max - parameter.min) / 200;
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/** 3 parameters named after the net's, with sample ranges around their defaults. */
const sampleParameters = (
  sdcpn: Pick<SDCPN, "parameters">,
): DashboardOptimizationParameter[] => {
  const numeric = sdcpn.parameters.filter(
    (parameter) => parameter.type !== "boolean",
  );
  if (numeric.length < 2) {
    return FALLBACK_PARAMETERS;
  }
  return numeric.slice(0, 3).map((parameter, index) => {
    const fallback = FALLBACK_PARAMETERS[index]!;
    const value = Number(parameter.defaultValue);
    const centre = Number.isFinite(value) && value > 0 ? value : fallback.max;
    const integer = parameter.type === "integer";
    const min = integer ? Math.max(1, Math.floor(centre * 0.5)) : centre * 0.5;
    const max = integer
      ? Math.max(min + 2, Math.ceil(centre * 1.5))
      : centre * 1.5;
    return {
      identifier: parameter.variableName,
      name: parameter.name || titleCase(parameter.variableName),
      min,
      max,
      integer,
    };
  });
};

/** A smooth objective over the unit cube with one optimum, plus noise. */
const sampleObjective = (
  normalized: readonly number[],
  random: () => number,
): number => {
  const [a = 0.5, b = 0.5, c = 0.5] = normalized;
  const value =
    72 -
    18 * (a - 0.7) ** 2 -
    10 * (b - 0.55) ** 2 -
    4 * (c - 0.4) ** 2 +
    6 * a * b;
  return Math.round((value + gaussian(random) * 0.6) * 10) / 10;
};

export const buildSampleOptimization = (
  sdcpn: Pick<SDCPN, "parameters">,
  metrics: readonly { id: string; label: string }[],
  createdAt: number,
  /** The sample's metric frames (the best trial's run distribution). */
  frames: readonly MonteCarloUserDefinedMetricFrame[],
  /** The net scenario the sample searched in. */
  scenarioName = "Optimisation",
  /** That scenario's declared parameter values. */
  scenarioValues: Record<string, number> = {},
): DashboardExperimentSource => {
  const random = createRandom(9001);
  const parameters = sampleParameters(sdcpn);
  const parameterDefaults = Object.fromEntries(
    sdcpn.parameters.flatMap((parameter): [string, number][] => {
      const value = Number(parameter.defaultValue);
      return Number.isFinite(value) ? [[parameter.variableName, value]] : [];
    }),
  );
  const parameterValues = {
    ...scenarioValues,
    ...Object.fromEntries(
      parameters.flatMap((parameter): [string, number][] =>
        parameterDefaults[parameter.identifier] === undefined
          ? []
          : [[parameter.identifier, parameterDefaults[parameter.identifier]!]],
      ),
    ),
  };
  const objectiveMetric = metrics[0] ?? {
    id: "sample-metric-0",
    label: "Throughput",
  };
  const trials: DashboardOptimizationTrial[] = [];
  let best: DashboardOptimizationSummary["best"] = null;
  for (let trial = 0; trial < SAMPLE_TRIAL_COUNT; trial += 1) {
    // Early trials explore the whole box; later ones close in on the optimum.
    const focus = Math.min(0.75, trial / SAMPLE_TRIAL_COUNT);
    const normalized = parameters.map((_, index) => {
      const target = [0.7, 0.55, 0.4][index] ?? 0.5;
      const wide = random();
      return Math.min(1, Math.max(0, wide * (1 - focus) + target * focus));
    });
    const values = Object.fromEntries(
      parameters.map((parameter, index) => {
        const raw =
          parameter.min + (parameter.max - parameter.min) * normalized[index]!;
        return [
          parameter.identifier,
          parameter.integer ? Math.round(raw) : roundToRange(raw, parameter),
        ];
      }),
    );
    const pruned = trial > 3 && random() < 0.06;
    const objective = pruned ? null : sampleObjective(normalized, random);
    // Temperature climbs with the second parameter, pressure with the first.
    const temperatureShare = Math.min(
      1,
      Math.max(0, (normalized[1]! - 0.72) * 3 + gaussian(random) * 0.03),
    );
    const pressureShare = Math.min(
      1,
      Math.max(0, (normalized[0]! - 0.85) * 4 + gaussian(random) * 0.02),
    );
    const violatedShare = {
      [SAMPLE_CONSTRAINTS[0]!.id]: Math.round(temperatureShare * 100) / 100,
      [SAMPLE_CONSTRAINTS[1]!.id]: Math.round(pressureShare * 100) / 100,
    };
    // Margin to the pass threshold: the share of runs that may fail (5%) minus the share that did.
    const constraintMargin =
      Math.round((0.05 - Math.max(temperatureShare, pressureShare)) * 100) /
      100;
    trials.push({
      trial,
      objective,
      parameters: values,
      constraintMargin,
      violatedShare,
    });
    if (
      objective !== null &&
      constraintMargin >= 0 &&
      (best === null || objective > best.objective)
    ) {
      best = { trial, objective, parameters: values };
    }
  }
  const importance = parameters.map(
    (_, index) => [0.86, 0.6, 0.63][index] ?? 0.3,
  );
  const importanceTotal = importance.reduce((sum, value) => sum + value, 0);
  return {
    id: "sample:optimization",
    name: "Sample: Line optimisation (60 trials)",
    scenarioName,
    parameterValues,
    runCount: SAMPLE_RUNS_PER_TRIAL,
    createdAt,
    isSample: true,
    metrics,
    frames,
    config: {
      runCount: SAMPLE_RUNS_PER_TRIAL,
      maxTime: 100,
      dt: 0.1,
      seed: 7331,
      scenarioName,
      variableChanges: parameters.map((parameter) => ({
        label: parameter.identifier,
        detail: `searched ${Number(parameter.min.toPrecision(4))} to ${Number(parameter.max.toPrecision(4))}`,
      })),
      initialStateChanges: [],
      metrics: metrics.map((metric) => metric.label),
      constraints: SAMPLE_CONSTRAINTS.map(
        (constraint) => `Metric constraint: ${constraint.name}`,
      ),
    },
    optimization: {
      objectiveMetricId: objectiveMetric.id,
      objectiveLabel: objectiveMetric.label,
      direction: "maximize",
      status: "complete",
      trialCount: SAMPLE_TRIAL_COUNT,
      runsPerTrial: SAMPLE_RUNS_PER_TRIAL,
      passThreshold: 0.95,
      parameters,
      constraints: SAMPLE_CONSTRAINTS,
      trials,
      best,
      importance: Object.fromEntries(
        parameters.map((parameter, index) => [
          parameter.identifier,
          importance[index]! / importanceTotal,
        ]),
      ),
    },
  };
};
