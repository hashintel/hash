/** The TypeScript each metric of a net is compiled from. */
import { analyzeExpression } from "./analyze";
import { metricExpressionOf } from "./metric-source";
import { expressionModelOfNet, type ExpressionNet } from "./net-model";

/** What a metric with nothing written computes. */
const bodyOfNothing = "return 0;";

const bodies = new WeakMap<ExpressionNet, readonly string[]>();

/**
 * The function body each metric of `net` is compiled from, in the order of
 * its metrics. An expression gives the body it lowers to against the net as
 * it is, so a body never outlives a name it reads. A blank expression gives
 * the body that returns 0. An expression that does not check gives no body,
 * and its metric computes nothing until it does. A metric written in
 * TypeScript gives its code. Computed once per net object.
 */
export const metricBodiesOf = (net: ExpressionNet): readonly string[] => {
  const known = bodies.get(net);
  if (known !== undefined) {
    return known;
  }
  const metrics = net.metrics ?? [];
  const model = metrics.some((metric) => metricExpressionOf(metric) !== null)
    ? expressionModelOfNet(net)
    : null;
  const written = metrics.map((metric) => {
    const expression = metricExpressionOf(metric);
    if (expression === null || model === null) {
      return metric.code ?? "";
    }
    if (expression.trim() === "") {
      return bodyOfNothing;
    }
    const { lowered } = analyzeExpression(expression, model, {
      kind: "metric",
      self: metric.name,
    });
    return lowered?.kind === "metric" ? lowered.body : "";
  });
  bodies.set(net, written);
  return written;
};
