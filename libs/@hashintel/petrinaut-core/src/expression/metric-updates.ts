/** The codes of metrics whose bodies are left to write again. */
import { analyzeExpression } from "./analyze";
import { readMetricExpression, writeMetricExpression } from "./metric-code";

import type { ExpressionModel } from "./model";

/**
 * The code of each metric whose stored body is not the one its expression
 * lowers to: its text was given with no body, or what a name it reads stands
 * for changed.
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
