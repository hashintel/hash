import { contourSurfaceKey } from "../../../../../components/contour-surface";
/**
 * The numbers behind the optimisation report's views, computed from an
 * experiment source's optimisation summary and its metric frames: the best
 * trial's stat cells and tables, the baseline-vs-best run distribution, the
 * importance ranking, and the interpolated surfaces over two parameters.
 */
import {
  type DashboardExperimentSource,
  frameValue,
  framesForMetric,
  matchingMetricId,
} from "./dashboard-data";

import type { ContourSurfaceMarker } from "../../../../../components/contour-surface";
import type { SurfaceField } from "../shared/surface-field";
import type {
  DashboardOptimizationParameter,
  DashboardOptimizationSummary,
  DashboardOptimizationTrial,
} from "./optimization-summary";
import type { MonteCarloUserDefinedDistributionMetricFrame } from "@hashintel/petrinaut-core";

type Bins = readonly (readonly [number, number])[];

/** The last frame of a metric that recorded every run, or null. */
export const lastDistributionFrame = (
  source: DashboardExperimentSource,
  metricId: string,
): MonteCarloUserDefinedDistributionMetricFrame | null => {
  const frames = framesForMetric(source, metricId);
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index]!;
    if (frame.outputType === "distribution") {
      return frame;
    }
  }
  return null;
};

// -- Best configuration ---------------------------------------------------------

export type BestConfiguration = {
  trial: number;
  objectiveLabel: string;
  /** Median over the best trial's runs when known, else the trial's objective. */
  objective: number;
  p10: number | null;
  p90: number | null;
  runs: number;
  parameters: { name: string; value: number; integer: boolean }[];
  constraints: { name: string; violatedPercent: number }[];
  violatedCount: number;
};

export const bestConfiguration = (
  source: DashboardExperimentSource,
  summary: DashboardOptimizationSummary,
): BestConfiguration | null => {
  const { best } = summary;
  if (best === null) {
    return null;
  }
  const frame = lastDistributionFrame(source, summary.objectiveMetricId);
  const median = frame === null ? null : frameValue(frame, "median");
  const bestTrial = summary.trials.find((trial) => trial.trial === best.trial);
  const constraints = summary.constraints.map((constraint) => ({
    name: constraint.name,
    violatedPercent: Math.round(
      (bestTrial?.violatedShare[constraint.id] ?? 0) * 100,
    ),
  }));
  return {
    trial: best.trial,
    objectiveLabel: summary.objectiveLabel,
    objective: median ?? best.objective,
    p10: frame === null ? null : frameValue(frame, "p10"),
    p90: frame === null ? null : frameValue(frame, "p90"),
    runs: frame?.runSampleCount ?? source.runCount,
    parameters: summary.parameters.map((parameter) => ({
      name: parameter.name,
      value: best.parameters[parameter.identifier] ?? Number.NaN,
      integer: parameter.integer,
    })),
    constraints,
    violatedCount: constraints.filter((row) => row.violatedPercent > 0).length,
  };
};

// -- Objective distribution -------------------------------------------------------

export type ObjectiveDistribution = {
  /** `binCount + 1` edges shared by both series. */
  edges: number[];
  best: { counts: number[]; mean: number; trial: number };
  /** Null when no baseline is set or it holds no run distribution of the objective. */
  baseline: { counts: number[]; mean: number } | null;
};

const binsMean = (bins: Bins): number => {
  let total = 0;
  let weighted = 0;
  for (const [value, count] of bins) {
    total += count;
    weighted += value * count;
  }
  return total === 0 ? 0 : weighted / total;
};

const countInto = (bins: Bins, edges: readonly number[]): number[] => {
  const count = edges.length - 1;
  const min = edges[0]!;
  const max = edges[count]!;
  const width = (max - min) / count;
  const counts = new Array<number>(count).fill(0);
  for (const [value, frequency] of bins) {
    const index =
      width > 0
        ? Math.min(count - 1, Math.max(0, Math.floor((value - min) / width)))
        : Math.floor(count / 2);
    counts[index] = (counts[index] ?? 0) + frequency;
  }
  return counts;
};

export const objectiveDistribution = (
  source: DashboardExperimentSource,
  summary: DashboardOptimizationSummary,
  baseline: DashboardExperimentSource | null,
  binCount = 6,
): ObjectiveDistribution | null => {
  const bestFrame = lastDistributionFrame(source, summary.objectiveMetricId);
  if (bestFrame === null || summary.best === null) {
    return null;
  }
  const baselineMetricId =
    baseline === null
      ? null
      : matchingMetricId(baseline, {
          id: summary.objectiveMetricId,
          label: summary.objectiveLabel,
        });
  const baselineFrame =
    baseline !== null && baselineMetricId !== null
      ? lastDistributionFrame(baseline, baselineMetricId)
      : null;
  const all = [...bestFrame.bins, ...(baselineFrame?.bins ?? [])];
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const [value] of all) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (!(min <= max)) {
    return null;
  }
  const span = max > min ? max - min : 1;
  const low = max > min ? min : min - 0.5;
  const edges = Array.from(
    { length: binCount + 1 },
    (_, index) => low + (span * index) / binCount,
  );
  return {
    edges,
    best: {
      counts: countInto(bestFrame.bins, edges),
      mean: binsMean(bestFrame.bins),
      trial: summary.best.trial,
    },
    baseline:
      baselineFrame === null
        ? null
        : {
            counts: countInto(baselineFrame.bins, edges),
            mean: binsMean(baselineFrame.bins),
          },
  };
};

// -- Parameter importance ---------------------------------------------------------

export type ImportanceRow = { identifier: string; name: string; share: number };

export const importanceRows = (
  summary: DashboardOptimizationSummary,
  order: "importance" | "name",
): ImportanceRow[] | null => {
  if (summary.importance === null) {
    return null;
  }
  const rows = summary.parameters.map((parameter) => ({
    identifier: parameter.identifier,
    name: parameter.name,
    share: summary.importance?.[parameter.identifier] ?? 0,
  }));
  rows.sort((left, right) =>
    order === "name"
      ? left.name.localeCompare(right.name)
      : right.share - left.share,
  );
  return rows;
};

// -- Surfaces -----------------------------------------------------------------------

/** Grid cells per side of the contour's index space; trials land at fractional coordinates. */
export const SURFACE_GRID_SIZE = 25;

const normalize = (
  value: number,
  parameter: DashboardOptimizationParameter,
): number =>
  parameter.max > parameter.min
    ? (value - parameter.min) / (parameter.max - parameter.min)
    : 0.5;

/**
 * The trials as a contour field over two parameters: each completed trial is
 * a sampled value at its (fractional) grid coordinate and a dot, the best
 * trial emphasised; a trial with no `z` (pruned) is a muted ring. Null
 * without a single value.
 */
export const trialSurfaceField = ({
  trials,
  xParameter,
  yParameter,
  z,
  bestTrial = null,
}: {
  trials: readonly DashboardOptimizationTrial[];
  xParameter: DashboardOptimizationParameter;
  yParameter: DashboardOptimizationParameter;
  z: (trial: DashboardOptimizationTrial) => number | null;
  bestTrial?: number | null;
}): SurfaceField | null => {
  const values = new Map<string, number>();
  const markers: ContourSurfaceMarker[] = [];
  const scale = SURFACE_GRID_SIZE - 1;
  for (const trial of trials) {
    const xValue = trial.parameters[xParameter.identifier];
    const yValue = trial.parameters[yParameter.identifier];
    if (xValue === undefined || yValue === undefined) {
      continue;
    }
    const x = normalize(xValue, xParameter) * scale;
    const y = normalize(yValue, yParameter) * scale;
    const value = z(trial);
    if (value === null) {
      markers.push({ x, y, kind: "muted" });
      continue;
    }
    values.set(contourSurfaceKey(x, y), value);
    markers.push({ x, y, kind: "dot", emphasis: trial.trial === bestTrial });
  }
  return values.size === 0 ? null : { values, markers };
};
