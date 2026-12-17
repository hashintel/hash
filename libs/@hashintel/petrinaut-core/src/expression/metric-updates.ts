/** The codes of metrics that an edit or a change of name leaves to write again. */
import { analyzeExpression } from "./analyze";
import { readMetricExpression, writeMetricExpression } from "./metric-code";

import type { ExpressionModel } from "./model";

/**
 * The code of each metric whose stored body no longer follows from its
 * expression: after a metric it reads changed, or a name it uses.
 */
export const staleMetricCodes = (
  metrics: readonly { id: string; name: string; code: string }[],
  names: Pick<ExpressionModel, "places" | "parameters">,
): { id: string; code: string }[] => {
  const read = metrics.map((metric) => ({
    metric,
    expression: readMetricExpression(metric.code),
  }));
  const model: ExpressionModel = {
    ...names,
    metrics: read.map(({ metric, expression }) => ({
      name: metric.name,
      expression,
    })),
  };
  return read.flatMap(({ metric, expression }) => {
    if (expression === null) {
      return [];
    }
    const { lowered } = analyzeExpression(expression, model, {
      kind: "metric",
      self: metric.name,
    });
    const code = writeMetricExpression(
      expression,
      lowered?.kind === "metric" ? lowered.body : null,
      metric.code,
    );
    return code === metric.code ? [] : [{ id: metric.id, code }];
  });
};

/**
 * The metrics whose code changes when the metric `metricId` takes `text`:
 * the text goes in first with the body it had, then every body that no
 * longer follows from its text is written again, this metric's and those of
 * the metrics that read it.
 */
export const metricCodesAfterEdit = (
  metrics: readonly { id: string; name: string; code: string }[],
  metricId: string,
  text: string,
  names: Pick<ExpressionModel, "places" | "parameters">,
): { id: string; code: string }[] => {
  const written = metrics.map((entry) =>
    entry.id === metricId
      ? { ...entry, code: writeMetricExpression(text, null, entry.code) }
      : entry,
  );
  const stale = staleMetricCodes(written, names);
  return written.flatMap((entry, index) => {
    const code =
      stale.find((update) => update.id === entry.id)?.code ?? entry.code;
    return code === metrics[index]?.code ? [] : [{ id: entry.id, code }];
  });
};
