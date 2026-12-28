/**
 * What a metric is written in: an expression, or TypeScript where the net
 * was written before metrics were expressions.
 */
import { DEFAULT_METRIC_CODE } from "../actions/default-codes";

/** The part of a metric that says what it is written in. */
export type MetricSource = { expression?: string; code?: string };

/** The expression a metric holds, or null for one that holds TypeScript. */
export const metricExpressionOf = (metric: MetricSource): string | null =>
  metric.expression ?? null;

/** What a metric is written as: its expression, or its TypeScript. */
export const metricTextOf = (metric: MetricSource): string =>
  metric.expression ?? metric.code ?? "";

/**
 * Whether a metric is TypeScript written by hand: it holds no expression,
 * and its code is neither blank nor the template `DEFAULT_METRIC_CODE`. Such
 * a metric runs like any other, and an expression reads it by its name.
 */
export const isTypeScriptMetric = (metric: MetricSource): boolean =>
  metric.expression === undefined &&
  (metric.code ?? "").trim() !== "" &&
  metric.code !== DEFAULT_METRIC_CODE;
