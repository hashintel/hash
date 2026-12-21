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

/** Another trial of the same study, set out like the best trial; its objective is null when it was pruned. */
export type TrialConfiguration = Omit<BestConfiguration, "objective"> & {
  objective: number | null;
};

/**
 * One trial of the study, for a comparison against the best trial.
 *
 * PROTOTYPE: the study keeps run frames for the best trial only, so the
 * trial's P10–P90 is the best trial's range moved so its median sits on the
 * trial's objective.
 */
export const trialConfiguration = (
  source: DashboardExperimentSource,
  summary: DashboardOptimizationSummary,
  trialNumber: number,
): TrialConfiguration | null => {
  const trial = summary.trials.find(
    (candidate) => candidate.trial === trialNumber,
  );
  const best = bestConfiguration(source, summary);
  if (trial === undefined || best === null) {
    return null;
  }
  // Measured from the best trial's shown objective (its run median).
  const shift =
    trial.objective === null ? null : trial.objective - best.objective;
  const constraints = summary.constraints.map((constraint) => ({
    name: constraint.name,
    violatedPercent: Math.round(
      (trial.violatedShare[constraint.id] ?? 0) * 100,
    ),
  }));
  return {
    trial: trial.trial,
    objectiveLabel: summary.objectiveLabel,
    objective: trial.objective,
    p10: shift === null || best.p10 === null ? null : best.p10 + shift,
    p90: shift === null || best.p90 === null ? null : best.p90 + shift,
    runs: best.runs,
    parameters: summary.parameters.map((parameter) => ({
      name: parameter.name,
      value: trial.parameters[parameter.identifier] ?? Number.NaN,
      integer: parameter.integer,
    })),
    constraints,
    violatedCount: constraints.filter((row) => row.violatedPercent > 0).length,
  };
};

/** A comparison experiment's objective at its last frame: median and P10–P90. */
export type ComparisonObjective = {
  objective: number | null;
  p10: number | null;
  p90: number | null;
  runs: number;
};

/**
 * The comparison experiment's runs of the study's objective metric, found by
 * id, else by label, at its last frame that recorded every run.
 */
/**
 * The comparison's metric read as the study's objective: the one chosen,
 * else the one matching the objective by id or label, else, for another
 * study, that study's own objective. Null when none fits.
 */
export const comparisonMetricId = (
  comparison: DashboardExperimentSource,
  summary: DashboardOptimizationSummary,
  chosen: string | null = null,
): string | null => {
  if (
    chosen !== null &&
    comparison.metrics.some((metric) => metric.id === chosen)
  ) {
    return chosen;
  }
  return (
    matchingMetricId(comparison, {
      id: summary.objectiveMetricId,
      label: summary.objectiveLabel,
    }) ??
    comparison.optimization?.objectiveMetricId ??
    null
  );
};

export const comparisonObjective = (
  source: DashboardExperimentSource,
  summary: DashboardOptimizationSummary,
  metricId: string | null = null,
): ComparisonObjective => {
  const id = comparisonMetricId(source, summary, metricId);
  const frame = id === null ? null : lastDistributionFrame(source, id);
  return {
    objective: frame === null ? null : frameValue(frame, "median"),
    p10: frame === null ? null : frameValue(frame, "p10"),
    p90: frame === null ? null : frameValue(frame, "p90"),
    runs: frame?.runSampleCount ?? source.runCount,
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

const distributionOf = (
  bestBins: Bins,
  baselineBins: Bins | null,
  bestTrial: number,
  binCount: number,
): ObjectiveDistribution | null => {
  const all = [...bestBins, ...(baselineBins ?? [])];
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
      counts: countInto(bestBins, edges),
      mean: binsMean(bestBins),
      trial: bestTrial,
    },
    baseline:
      baselineBins === null
        ? null
        : {
            counts: countInto(baselineBins, edges),
            mean: binsMean(baselineBins),
          },
  };
};

export type DistributionBox = {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
};

/** Five-number summary of a binned distribution, by weighted interpolation over the bin centres. */
export const boxFromCounts = (
  edges: readonly number[],
  counts: readonly number[],
): DistributionBox | null => {
  const centres = counts.map(
    (_, index) => (edges[index]! + edges[index + 1]!) / 2,
  );
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total === 0) {
    return null;
  }
  const quantile = (share: number): number => {
    const target = share * total;
    let seen = 0;
    for (let index = 0; index < counts.length; index += 1) {
      const count = counts[index]!;
      if (count > 0 && seen + count >= target) {
        const within = count === 0 ? 0 : (target - seen) / count;
        return edges[index]! + (edges[index + 1]! - edges[index]!) * within;
      }
      seen += count;
    }
    return centres[centres.length - 1] ?? 0;
  };
  const first = counts.findIndex((count) => count > 0);
  let last = counts.length - 1;
  while (last > 0 && counts[last] === 0) {
    last -= 1;
  }
  return {
    min: edges[first]!,
    q1: quantile(0.25),
    median: quantile(0.5),
    q3: quantile(0.75),
    max: edges[last + 1]!,
  };
};

/** Which runs of the comparison the distribution draws. */
export type DistributionComparison = {
  /** A trial of the comparison's study other than its best; null for its runs as kept. */
  trial: number | null;
  /** The comparison's metric read as the objective; null for the default. */
  metricId: string | null;
};

export const objectiveDistribution = (
  source: DashboardExperimentSource,
  summary: DashboardOptimizationSummary,
  baseline: DashboardExperimentSource | null,
  binCount = 6,
  comparison: DistributionComparison = { trial: null, metricId: null },
): ObjectiveDistribution | null => {
  const bestFrame = lastDistributionFrame(source, summary.objectiveMetricId);
  if (bestFrame === null || summary.best === null) {
    return null;
  }
  const study = baseline?.optimization ?? null;
  if (baseline !== null && study !== null && comparison.trial !== null) {
    // PROTOTYPE: a study keeps runs for its best trial only, so another
    // trial's runs are the best trial's moved so their median sits on the
    // trial's objective.
    const trial = study.trials.find(
      (candidate) => candidate.trial === comparison.trial,
    );
    const frame = lastDistributionFrame(baseline, study.objectiveMetricId);
    const median = frame === null ? null : frameValue(frame, "median");
    const shift =
      trial === undefined || trial.objective === null || median === null
        ? null
        : trial.objective - median;
    const shifted: Bins | null =
      shift === null || frame === null
        ? null
        : frame.bins.map(([value, count]) => [value + shift, count]);
    return distributionOf(
      bestFrame.bins,
      shifted,
      summary.best.trial,
      binCount,
    );
  }
  const baselineMetricId =
    baseline === null
      ? null
      : comparisonMetricId(baseline, summary, comparison.metricId);
  const baselineFrame =
    baseline !== null && baselineMetricId !== null
      ? lastDistributionFrame(baseline, baselineMetricId)
      : null;
  return distributionOf(
    bestFrame.bins,
    baselineFrame?.bins ?? null,
    summary.best.trial,
    binCount,
  );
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
