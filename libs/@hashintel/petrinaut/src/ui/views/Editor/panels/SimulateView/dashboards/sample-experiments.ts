/**
 * Built-in sample experiment data for the dashboard prototype. The samples
 * take their metric names from the open net so a dashboard reads like it
 * belongs to the model; the values are generated, not simulated, and every
 * sample is labelled as such in the UI.
 */
import { buildSampleOptimization } from "./sample-optimization";
import { createRandom, gaussian } from "./sample-random";

import type {
  DashboardExperimentConfig,
  DashboardExperimentSource,
} from "./dashboard-data";
import type {
  MonteCarloUserDefinedDistributionMetricFrame,
  SDCPN,
} from "@hashintel/petrinaut-core";

const SAMPLE_RUN_COUNT = 80;
const SAMPLE_FRAME_COUNT = 60;
const SAMPLE_MAX_TIME = 52;

type SampleShape = {
  start: number;
  end: number;
  spread: number;
  /** Values are counts: rounded and never below zero. */
  integer: boolean;
};

const FALLBACK_METRICS = [
  "Tokens in warehouse",
  "Lost sales",
  "Orders placed",
] as const;

const shapeForIndex = (index: number, scale: number): SampleShape => {
  switch (index % 3) {
    case 0:
      return {
        start: 12 * scale,
        end: 20 * scale,
        spread: 3 * scale,
        integer: true,
      };
    case 1:
      return {
        start: 2 * scale,
        end: 9 * scale,
        spread: 2.5 * scale,
        integer: true,
      };
    default:
      return {
        start: 5 * scale,
        end: 14 * scale,
        spread: 1.5 * scale,
        integer: false,
      };
  }
};

const buildFrames = (
  metrics: readonly { id: string; label: string }[],
  seed: number,
  scale: number,
): MonteCarloUserDefinedDistributionMetricFrame[] => {
  const random = createRandom(seed);
  const frames: MonteCarloUserDefinedDistributionMetricFrame[] = [];
  metrics.forEach((metric, metricIndex) => {
    const shape = shapeForIndex(metricIndex, scale);
    // Each run follows its own offset so the spread grows along time.
    const runOffsets = Array.from(
      { length: SAMPLE_RUN_COUNT },
      () => gaussian(random) * shape.spread,
    );
    for (let frame = 0; frame < SAMPLE_FRAME_COUNT; frame += 1) {
      const progress = frame / (SAMPLE_FRAME_COUNT - 1);
      const mean = shape.start + (shape.end - shape.start) * progress;
      const histogram = new Map<number, number>();
      for (const offset of runOffsets) {
        const raw =
          mean + offset * (0.3 + 0.7 * progress) + gaussian(random) * 0.6;
        const value = shape.integer
          ? Math.max(0, Math.round(raw))
          : Math.max(0, Math.round(raw * 2) / 2);
        histogram.set(value, (histogram.get(value) ?? 0) + 1);
      }
      const bins = [...histogram.entries()].sort(([a], [b]) => a - b);
      frames.push({
        metricId: metric.id,
        label: metric.label,
        frameNumber: frame,
        time: (frame / (SAMPLE_FRAME_COUNT - 1)) * SAMPLE_MAX_TIME,
        runSampleCount: SAMPLE_RUN_COUNT,
        outputType: "distribution",
        bins,
        binExtent: shape.integer
          ? { below: 0.5, above: 0.5 }
          : { below: 0.25, above: 0.25 },
        value: null,
        frameValue: null,
        timeValue: null,
        timeSampleCount: SAMPLE_RUN_COUNT,
      });
    }
  });
  return frames;
};

export const SAMPLE_EXPERIMENT_PREFIX = "sample:";

export const isSampleExperimentId = (id: string): boolean =>
  id.startsWith(SAMPLE_EXPERIMENT_PREFIX);

/** 2 sample experiments over the net's metrics (or 3 generic metrics when it has none). */
/** The set-up a sample experiment reads as, for the experiment data list. */
const sampleConfig = (
  scenarioName: string,
  seed: number,
  metrics: readonly { label: string }[],
  variableChanges: DashboardExperimentConfig["variableChanges"],
): DashboardExperimentConfig => ({
  runCount: SAMPLE_RUN_COUNT,
  maxTime: 100,
  dt: 0.1,
  seed,
  scenarioName,
  variableChanges,
  initialStateChanges: [],
  metrics: metrics.map((metric) => metric.label),
  constraints: [],
});

export const buildSampleExperiments = (
  sdcpn: Pick<SDCPN, "metrics" | "parameters" | "scenarios">,
): DashboardExperimentSource[] => {
  const metrics =
    (sdcpn.metrics ?? []).length > 0
      ? (sdcpn.metrics ?? []).slice(0, 6).map((metric) => ({
          id: metric.id,
          label: metric.name,
        }))
      : FALLBACK_METRICS.map((label, index) => ({
          id: `sample-metric-${index}`,
          label,
        }));
  // The samples run the net's own scenarios so the create panel can resolve
  // an experiment's scenario (and its parameter values) against the net. The
  // base sample takes the scenario declaring the most numeric parameters —
  // the first scenario may declare none, which would leave the compare
  // question's keep-constant list empty.
  const scenarioValuesOf = (scenario: {
    scenarioParameters: readonly { identifier: string; default: unknown }[];
  }): Record<string, number> =>
    Object.fromEntries(
      scenario.scenarioParameters.flatMap((parameter): [string, number][] => {
        const value = Number(parameter.default);
        return Number.isFinite(value) ? [[parameter.identifier, value]] : [];
      }),
    );
  const ranked = (sdcpn.scenarios ?? [])
    .map((scenario) => ({
      name: scenario.name,
      values: scenarioValuesOf(scenario),
    }))
    .sort(
      (left, right) =>
        Object.keys(right.values).length - Object.keys(left.values).length,
    );
  const base = ranked[0] ?? { name: "Baseline", values: {} };
  const baselineScenario = base.name;
  const baselineValues = base.values;
  // The second sample runs a different scenario sharing values with the
  // base, so the compare question always has a matching candidate to add.
  // Without such a scenario in the net, a variant of the base is invented:
  // its first parameter moved, the rest shared.
  const sharedCount = (values: Record<string, number>): number =>
    Object.entries(values).filter(
      ([identifier, value]) => baselineValues[identifier] === value,
    ).length;
  const partnerCandidate =
    ranked
      .slice(1)
      .filter((entry) => sharedCount(entry.values) >= 1)
      .sort(
        (left, right) => sharedCount(right.values) - sharedCount(left.values),
      )[0] ?? null;
  const partner =
    partnerCandidate ??
    (() => {
      const [first] = Object.keys(baselineValues);
      const values = { ...baselineValues };
      if (first !== undefined) {
        const value = baselineValues[first]!;
        values[first] = value === 0 ? 1 : Number((value * 1.5).toPrecision(4));
      }
      return { name: `${baselineScenario} variant`, values };
    })();
  const stressEntry = ranked.find(
    (entry) => entry.name !== baselineScenario && entry.name !== partner.name,
  ) ??
    ranked[1] ?? { name: "Demand surge", values: {} };
  const stressScenario = stressEntry.name;
  const stressValues = {
    ...stressEntry.values,
    ...("demand_multiplier" in stressEntry.values
      ? { demand_multiplier: 1.6 }
      : {}),
  };
  const baseline = Date.UTC(2026, 9, 12, 9, 30);
  return [
    {
      id: `${SAMPLE_EXPERIMENT_PREFIX}baseline`,
      name: `Sample: ${baselineScenario} (80 runs)`,
      scenarioName: baselineScenario,
      runCount: SAMPLE_RUN_COUNT,
      createdAt: baseline,
      isSample: true,
      metrics,
      frames: buildFrames(metrics, 1234, 1),
      optimization: null,
      config: sampleConfig(baselineScenario, 1234, metrics, []),
      parameterValues: baselineValues,
    },
    {
      // A different scenario sharing values with the base, so the compare
      // question's matching pool is never empty.
      id: `${SAMPLE_EXPERIMENT_PREFIX}partner`,
      name: `Sample: ${partner.name} (80 runs)`,
      scenarioName: partner.name,
      runCount: SAMPLE_RUN_COUNT,
      createdAt: baseline + 60 * 60 * 1000,
      isSample: true,
      metrics,
      frames: buildFrames(metrics, 2027, 1.04),
      optimization: null,
      config: sampleConfig(partner.name, 2027, metrics, []),
      parameterValues: partner.values,
    },
    {
      id: `${SAMPLE_EXPERIMENT_PREFIX}stress`,
      name: `Sample: ${stressScenario} (80 runs)`,
      scenarioName: stressScenario,
      runCount: SAMPLE_RUN_COUNT,
      createdAt: baseline + 2 * 60 * 60 * 1000,
      isSample: true,
      metrics,
      frames: buildFrames(metrics, 4002, 1.6),
      optimization: null,
      config: sampleConfig(stressScenario, 4002, metrics, [
        { label: "demand_multiplier", detail: "1 → 1.6" },
      ]),
      parameterValues: stressValues,
    },
    buildSampleOptimization(
      sdcpn,
      metrics,
      baseline + 5 * 60 * 60 * 1000,
      buildFrames(metrics, 7331, 1.25),
      baselineScenario,
      baselineValues,
    ),
  ];
};
