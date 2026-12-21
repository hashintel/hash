/**
 * Turns experiment metric frames into the series a dashboard widget draws.
 *
 * Every experiment stores, per metric and per frame, either one scalar
 * (the runs were aggregated when the experiment ran) or a distribution of
 * the runs' values as bins. A widget axis names a metric, how to collapse the
 * runs of each frame into one number, and how to collapse the frames along
 * time. The functions here apply those two choices in that order.
 */
import {
  aggregateDistributionBins,
  aggregateDistributionOverTime,
  reduceOverTime,
  sampleCountFromBins,
} from "../experiments/experiment-metric-timeline/shared/distribution-math";
import { summarizeOptimization } from "./optimization-summary";

import type {
  DashboardAxis,
  DashboardRunAggregation,
  DashboardSeries as DashboardWidgetSeries,
  DashboardTimeAggregation,
} from "../../../../../../react/dashboards/context";
import type { ExperimentRecord } from "../../../../../../react/experiments/context";
import type { OptimizationRecord } from "../../../../../../react/optimizations/context";
import type { DashboardOptimizationSummary } from "./optimization-summary";
import type {
  MonteCarloUserDefinedDistributionMetricFrame,
  MonteCarloUserDefinedMetricFrame,
} from "@hashintel/petrinaut-core";

export type DashboardMetricInfo = { id: string; label: string };

/**
 * One experiment's data as the dashboard sees it: a session experiment or a
 * built-in sample. Samples exist so a dashboard can be laid out before any
 * experiment has run in this session.
 */
export type DashboardExperimentSource = {
  id: string;
  name: string;
  scenarioName: string | null;
  runCount: number;
  createdAt: number;
  isSample: boolean;
  metrics: readonly DashboardMetricInfo[];
  frames: readonly MonteCarloUserDefinedMetricFrame[];
  /** The optimisation study run on the experiment; null when none was. */
  optimization: DashboardOptimizationSummary | null;
  /** How the experiment was set up, for the experiment data list. */
  config: DashboardExperimentConfig;
  /** The parameter values the experiment ran with: its scenario's declared values under its own fixed values. */
  parameterValues: Record<string, number>;
};

/** One value an experiment set differently from its scenario. */
export type DashboardConfigChange = { label: string; detail: string };

/** An experiment's set-up, as the experiment data list shows it. */
export type DashboardExperimentConfig = {
  runCount: number;
  maxTime: number | null;
  dt: number | null;
  /** The base seed the runs' seeds derive from; null when not recorded. */
  seed: number | null;
  scenarioName: string | null;
  /** Variables the experiment set or searched, against the scenario. */
  variableChanges: readonly DashboardConfigChange[];
  /** Initial states the experiment changed, against the scenario. */
  initialStateChanges: readonly DashboardConfigChange[];
  metrics: readonly string[];
  constraints: readonly string[];
};

const formatConfigNumber = (value: number): string =>
  `${Number(value.toPrecision(4))}`;

/** The Variables an experiment set or searched, against its scenario's defaults. */
export const experimentVariableChanges = (
  experiment: ExperimentRecord,
): DashboardConfigChange[] => {
  const searched = new Map(
    experiment.parameterAxes.map((axis) => [axis.identifier, axis]),
  );
  return (experiment.scenario?.scenarioParameters ?? []).flatMap(
    (parameter): DashboardConfigChange[] => {
      const axis = searched.get(parameter.identifier);
      if (axis) {
        return [
          {
            label: parameter.identifier,
            detail: `searched ${formatConfigNumber(axis.min)} to ${formatConfigNumber(axis.max)}`,
          },
        ];
      }
      const value = experiment.scenarioParameterValues[parameter.identifier];
      const fallback = Number(parameter.default);
      if (value === undefined || value === fallback) {
        return [];
      }
      return [
        {
          label: parameter.identifier,
          detail: `${formatConfigNumber(fallback)} → ${formatConfigNumber(value)}`,
        },
      ];
    },
  );
};

/** A constraint as one line: its name, else its code. */
const describeConstraint = (
  constraint: ExperimentRecord["constraints"][number],
): string =>
  `${constraint.space === "parameters" ? "Input rule" : "Metric constraint"}: ${
    constraint.name ?? constraint.code.trim().replace(/\s+/g, " ")
  }`;

export const RUN_AGGREGATION_LABELS: Record<DashboardRunAggregation, string> = {
  mean: "Mean",
  median: "Median",
  min: "Minimum",
  max: "Maximum",
  p10: "10th percentile",
  p25: "25th percentile",
  p75: "75th percentile",
  p90: "90th percentile",
};

/** Labels for a series: the aggregate is taken over the frames to date. */
export const SERIES_TIME_AGGREGATION_LABELS: Record<
  DashboardTimeAggregation,
  string
> = {
  none: "Value at each time",
  last: "Value at each time",
  mean: "Running mean",
  min: "Running minimum",
  max: "Running maximum",
  sum: "Running sum",
};

/** Labels for a single value: the aggregate is taken over the whole run. */
export const SCALAR_TIME_AGGREGATION_LABELS: Record<
  DashboardTimeAggregation,
  string
> = {
  none: "Final value",
  last: "Final value",
  mean: "Mean over time",
  min: "Minimum over time",
  max: "Maximum over time",
  sum: "Sum over time",
};

/** Labels for a histogram: which frame's run distribution is binned. */
export const DISTRIBUTION_TIME_AGGREGATION_LABELS: Record<
  DashboardTimeAggregation,
  string
> = {
  none: "At the final time",
  last: "At the final time",
  mean: "Pooled over time (mean frequency)",
  min: "Pooled over time (minimum frequency)",
  max: "Pooled over time (maximum frequency)",
  sum: "Pooled over time (all frames)",
};

export const experimentToSource = (
  experiment: ExperimentRecord,
  study: OptimizationRecord | null = null,
  initialStateChanges: readonly DashboardConfigChange[] = [],
): DashboardExperimentSource => ({
  id: experiment.id,
  name: experiment.name,
  scenarioName: experiment.scenarioName,
  runCount: experiment.runCount,
  createdAt: experiment.createdAt,
  isSample: false,
  metrics: experiment.metricSpecs.map((spec) => ({
    id: spec.id,
    label: spec.label,
  })),
  frames: experiment.metricFrames,
  optimization:
    study === null ? null : summarizeOptimization(experiment, study),
  parameterValues: {
    ...Object.fromEntries(
      (experiment.scenario?.scenarioParameters ?? []).flatMap(
        (parameter): [string, number][] => {
          const value = Number(parameter.default);
          return Number.isFinite(value) ? [[parameter.identifier, value]] : [];
        },
      ),
    ),
    ...experiment.scenarioParameterValues,
  },
  config: {
    runCount: experiment.runCount,
    maxTime: experiment.maxTime,
    dt: experiment.dt,
    seed: experiment.seed,
    scenarioName: experiment.scenarioName,
    variableChanges: experimentVariableChanges(experiment),
    initialStateChanges,
    metrics: experiment.metricSpecs.map((spec) => spec.label),
    constraints: experiment.constraints.map(describeConstraint),
  },
});

export const framesForMetric = (
  source: DashboardExperimentSource,
  metricId: string,
): MonteCarloUserDefinedMetricFrame[] =>
  source.frames
    .filter((frame) => frame.metricId === metricId)
    .sort((left, right) => left.frameNumber - right.frameNumber);

const isDistributionFrame = (
  frame: MonteCarloUserDefinedMetricFrame,
): frame is MonteCarloUserDefinedDistributionMetricFrame =>
  frame.outputType === "distribution";

/** One frame's runs collapsed to one number. */
export const frameValue = (
  frame: MonteCarloUserDefinedMetricFrame,
  aggregateRuns: DashboardRunAggregation,
): number | null =>
  isDistributionFrame(frame)
    ? aggregateDistributionBins(frame.bins, aggregateRuns)
    : (frame.frameValue ?? frame.value);

/** A series' values replaced by their aggregate over the frames to date. */
const applyRunningAggregation = (
  values: readonly (number | null)[],
  aggregation: DashboardTimeAggregation,
): (number | null)[] => {
  if (aggregation === "none" || aggregation === "last") {
    return [...values];
  }
  let count = 0;
  let sum = 0;
  let min: number | null = null;
  let max: number | null = null;
  return values.map((value) => {
    if (value !== null) {
      count += 1;
      sum += value;
      min = min === null ? value : Math.min(min, value);
      max = max === null ? value : Math.max(max, value);
    }
    if (count === 0) {
      return null;
    }
    switch (aggregation) {
      case "mean":
        return sum / count;
      case "min":
        return min;
      case "max":
        return max;
      case "sum":
        return sum;
      default:
        return null;
    }
  });
};

export type DashboardSeries = {
  times: number[];
  values: (number | null)[];
};

const lookupSource = (
  sources: readonly DashboardExperimentSource[],
  experimentId: string,
): DashboardExperimentSource | null =>
  sources.find((source) => source.id === experimentId) ?? null;

/**
 * The per-frame series an axis describes. A `time` axis has no values of its
 * own; callers pair it with the other axis' times.
 */
export const seriesForAxis = (
  sources: readonly DashboardExperimentSource[],
  axis: DashboardAxis,
): DashboardSeries | null => {
  if (axis.source.kind !== "metric") {
    return null;
  }
  const source = lookupSource(sources, axis.source.experimentId);
  if (!source) {
    return null;
  }
  const frames = framesForMetric(source, axis.source.metricId);
  if (frames.length === 0) {
    return null;
  }
  const values = frames.map((frame) => frameValue(frame, axis.aggregateRuns));
  return {
    times: frames.map((frame) => frame.time),
    values: applyRunningAggregation(values, axis.aggregateTime),
  };
};

/** One number for an axis: the series reduced over the whole run. */
export const scalarForAxis = (
  sources: readonly DashboardExperimentSource[],
  axis: DashboardAxis,
): number | null => {
  if (axis.source.kind !== "metric") {
    return null;
  }
  const source = lookupSource(sources, axis.source.experimentId);
  if (!source) {
    return null;
  }
  const frames = framesForMetric(source, axis.source.metricId);
  const values = frames.map((frame) => frameValue(frame, axis.aggregateRuns));
  switch (axis.aggregateTime) {
    case "none":
    case "last": {
      for (let index = values.length - 1; index >= 0; index -= 1) {
        const value = values[index];
        if (value !== null && value !== undefined) {
          return value;
        }
      }
      return null;
    }
    case "mean":
    case "min":
    case "max":
    case "sum":
      return reduceOverTime(values, axis.aggregateTime);
  }
};

export type DashboardHistogram = {
  /** `binCount + 1` edges. */
  edges: number[];
  /** Weighted count per bin. */
  counts: number[];
  total: number;
};

const rebin = (
  bins: readonly (readonly [number, number])[],
  binCount: number,
): DashboardHistogram | null => {
  if (bins.length === 0) {
    return null;
  }
  const count = Math.max(1, Math.floor(binCount));
  const min = bins[0]![0];
  const max = bins.at(-1)![0];
  const width = max > min ? (max - min) / count : 1;
  const edges = Array.from({ length: count + 1 }, (_, index) =>
    max > min ? min + index * width : min - 0.5 + index,
  );
  const counts = new Array<number>(count).fill(0);
  let total = 0;
  for (const [value, frequency] of bins) {
    const index =
      max > min
        ? Math.min(count - 1, Math.floor((value - min) / width))
        : Math.floor(count / 2);
    counts[index] = (counts[index] ?? 0) + frequency;
    total += frequency;
  }
  return { edges, counts, total };
};

/**
 * The run distribution of a metric, re-binned into `binCount` equal-width
 * bins. Needs distribution frames: a metric whose runs were aggregated when
 * the experiment ran has no distribution to show.
 */
export const histogramForAxis = (
  sources: readonly DashboardExperimentSource[],
  axis: DashboardAxis,
  binCount: number,
): DashboardHistogram | null => {
  if (axis.source.kind !== "metric") {
    return null;
  }
  const source = lookupSource(sources, axis.source.experimentId);
  if (!source) {
    return null;
  }
  const frames = framesForMetric(source, axis.source.metricId).filter(
    isDistributionFrame,
  );
  if (frames.length === 0) {
    return null;
  }
  const bins =
    axis.aggregateTime === "none" || axis.aggregateTime === "last"
      ? (frames.at(-1)?.bins ?? [])
      : aggregateDistributionOverTime(frames, axis.aggregateTime);
  return rebin(bins, binCount);
};

export type DashboardHeatmap = {
  times: number[];
  /** `binCount + 1` value edges, shared by every column. */
  edges: number[];
  /** `cells[column][bin]` = share of runs in that bin at that time. */
  cells: number[][];
};

const MAX_HEATMAP_COLUMNS = 120;

/** The run distribution of a metric at every frame, as shares per value bin. */
export const heatmapForAxis = (
  sources: readonly DashboardExperimentSource[],
  axis: DashboardAxis,
  binCount: number,
): DashboardHeatmap | null => {
  if (axis.source.kind !== "metric") {
    return null;
  }
  const source = lookupSource(sources, axis.source.experimentId);
  if (!source) {
    return null;
  }
  const allFrames = framesForMetric(source, axis.source.metricId).filter(
    isDistributionFrame,
  );
  if (allFrames.length === 0) {
    return null;
  }
  const stride = Math.max(1, Math.ceil(allFrames.length / MAX_HEATMAP_COLUMNS));
  const frames = allFrames.filter((_, index) => index % stride === 0);
  let min = Infinity;
  let max = -Infinity;
  for (const frame of frames) {
    for (const [value] of frame.bins) {
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return null;
  }
  const count = Math.max(1, Math.floor(binCount));
  const width = max > min ? (max - min) / count : 1;
  const edges = Array.from({ length: count + 1 }, (_, index) =>
    max > min ? min + index * width : min - 0.5 + index,
  );
  const cells = frames.map((frame) => {
    const column = new Array<number>(count).fill(0);
    const total = sampleCountFromBins(frame.bins);
    if (total === 0) {
      return column;
    }
    for (const [value, frequency] of frame.bins) {
      const index =
        max > min
          ? Math.min(count - 1, Math.floor((value - min) / width))
          : Math.floor(count / 2);
      column[index] = (column[index] ?? 0) + frequency / total;
    }
    return column;
  });
  return { times: frames.map((frame) => frame.time), edges, cells };
};

/**
 * The metric on another experiment that matches `metric`: same id, else same
 * label. Experiments on one net share metric ids; samples share labels.
 */
export const matchingMetricId = (
  source: DashboardExperimentSource,
  metric: DashboardMetricInfo,
): string | null => {
  if (source.metrics.some((candidate) => candidate.id === metric.id)) {
    return metric.id;
  }
  return (
    source.metrics.find((candidate) => candidate.label === metric.label)?.id ??
    null
  );
};

export const metricInfo = (
  sources: readonly DashboardExperimentSource[],
  experimentId: string,
  metricId: string,
): DashboardMetricInfo | null =>
  lookupSource(sources, experimentId)?.metrics.find(
    (metric) => metric.id === metricId,
  ) ?? null;

/** True when the metric keeps the runs' distribution rather than one scalar per frame. */
export const metricHasDistribution = (
  sources: readonly DashboardExperimentSource[],
  experimentId: string,
  metricId: string,
): boolean => {
  const source = lookupSource(sources, experimentId);
  return source
    ? framesForMetric(source, metricId).some(isDistributionFrame)
    : false;
};

/** A series read as the axis the data helpers take. */
export const seriesAxis = (series: DashboardWidgetSeries): DashboardAxis => ({
  label: series.name,
  source: series.source,
  aggregateRuns: series.aggregateRuns,
  aggregateTime: series.aggregateTime,
});

/** The legend name a series falls back to: "<metric> · <experiment>". */
export const defaultSeriesName = (
  series: DashboardWidgetSeries,
  sources: readonly DashboardExperimentSource[],
): string => {
  if (series.source.kind !== "metric") {
    return "Time";
  }
  const source = lookupSource(sources, series.source.experimentId);
  const metric = metricInfo(
    sources,
    series.source.experimentId,
    series.source.metricId,
  );
  return `${metric?.label ?? "Metric"} · ${source?.name.replace(/^Sample: /, "") ?? "Experiment unavailable"}`;
};

export const seriesName = (
  series: DashboardWidgetSeries,
  sources: readonly DashboardExperimentSource[],
): string => series.name.trim() || defaultSeriesName(series, sources);

export const formatNumber = (value: number, decimals = 1): string => {
  if (!Number.isFinite(value)) {
    return "–";
  }
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 10_000) {
    return `${(value / 1_000).toFixed(1)}k`;
  }
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
};
