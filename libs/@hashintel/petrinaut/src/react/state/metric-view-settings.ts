/**
 * How a metric card of an experiment draws its frames. The user's choice for
 * each card is part of the editor's state, in `results-choices.ts`.
 */

/** How the runs of one frame are reduced to one value. */
export type RunAggregation =
  | "mean"
  | "median"
  | "min"
  | "max"
  | "p10"
  | "p25"
  | "p75"
  | "p90";

/** Which spread view an unaggregated distribution series uses. */
export type DistributionView = "heatmap" | "bands";

/** How each frame's plotted value relates to the frames before it. */
export type TimeTrace = "value" | "minToDate" | "maxToDate";

/** How a series is reduced to a single value when aggregating over time. */
export type TimeAggregation = "mean" | "min" | "max" | "sum";

export type MetricViewSettings = {
  aggregateRuns: boolean;
  runAggregation: RunAggregation;
  distributionView: DistributionView;
  aggregateTime: boolean;
  timeTrace: TimeTrace;
  timeAggregation: TimeAggregation;
};

/** Every value each setting takes, for a view that arrives untyped. */
export const metricViewOptions: {
  readonly [
    Setting in keyof MetricViewSettings
  ]: readonly MetricViewSettings[Setting][];
} = {
  aggregateRuns: [false, true],
  runAggregation: ["mean", "median", "min", "max", "p10", "p25", "p75", "p90"],
  distributionView: ["heatmap", "bands"],
  aggregateTime: [false, true],
  timeTrace: ["value", "minToDate", "maxToDate"],
  timeAggregation: ["mean", "min", "max", "sum"],
};

export const DEFAULT_METRIC_VIEW_SETTINGS: MetricViewSettings = {
  aggregateRuns: false,
  runAggregation: "mean",
  distributionView: "heatmap",
  aggregateTime: false,
  timeTrace: "value",
  timeAggregation: "mean",
};
