/**
 * What the reduction and the summary read of a settled experiment run: the
 * fields of Petrinaut's `ExperimentRecord` that describe its series and, for
 * an optimisation, the points it tried. A record is one as it stands, and so
 * is a stored copy.
 */
import type { PluginExperiments } from "@hashintel/petrinaut/ui/plugin";

/** Petrinaut's record of one experiment, as `api.experiments.records` holds it. */
export type ExperimentRecord = ReturnType<
  PluginExperiments["records"]["get"]
>[number];

export type MetricFrame = ExperimentRecord["metricFrames"][number];
export type DistributionFrame = Extract<
  MetricFrame,
  { outputType: "distribution" }
>;
export type ScalarFrame = Extract<MetricFrame, { outputType: "scalar" }>;
export type DistributionBin = DistributionFrame["bins"][number];
export type ParameterAxis = ExperimentRecord["parameterAxes"][number];
export type SweepState = NonNullable<ExperimentRecord["sweep"]>;

export type RunSource = {
  readonly id: string;
  readonly name: string;
  readonly clock: ExperimentRecord["clock"];
  readonly dt: number;
  readonly maxTime: number;
  readonly runCount: number;
  /** Of an authored spec, only what names the metric and its output's kind. */
  readonly metricSpecs: readonly {
    readonly id: string;
    readonly label: string;
    readonly runOutput?: { readonly type: "scalar" | "distribution" };
  }[];
  readonly metricFrames: readonly MetricFrame[];
  readonly parameterAxes: readonly ParameterAxis[];
  readonly sweep: SweepState | null;
};

/** `value` to `digits` significant digits; zero and non-finite values as they are. */
export const roundTo = (value: number, digits: number): number =>
  value === 0 || !Number.isFinite(value)
    ? value
    : Number(value.toPrecision(digits));

/** The source's frames by metric id, each metric's in the order they came. */
export const framesByMetric = (
  frames: readonly MetricFrame[],
): Map<string, MetricFrame[]> => {
  const byMetric = new Map<string, MetricFrame[]>();
  for (const frame of frames) {
    const metricFrames = byMetric.get(frame.metricId) ?? [];
    metricFrames.push(frame);
    byMetric.set(frame.metricId, metricFrames);
  }
  return byMetric;
};
