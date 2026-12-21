import type { ExperimentMetricSpecInput } from "./context";
import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * The name an experiment's own metric compiles under. A metric of the model
 * is named in letters and digits, so this is the name of none of them, and
 * code that reads `metrics.<name>` reads the metric of the model.
 */
const experimentMetricName = (specId: string): string => `experiment:${specId}`;

/**
 * The net an experiment compiles and runs: the model's net with the
 * experiment's expression metrics among its metrics, so they compile
 * alongside the model's user code in the language worker. Every metric of the
 * model stays, under its own name, for the code that reads it. A spec with
 * the id of one of them is that metric, compiled from the spec's code in the
 * place of what the metric holds; any other spec is added after them. The experiments provider builds the run's
 * request from this net and the editor's GPU switch analyses the same net, so
 * the two cannot disagree about which metrics the shader is asked to compute.
 */
export const experimentSdcpnWithMetrics = (
  sdcpn: SDCPN,
  metricSpecs: readonly ExperimentMetricSpecInput[],
): SDCPN => {
  const modelMetrics = sdcpn.metrics ?? [];
  const expressionSpecs = metricSpecs.filter(
    (spec) => spec.kind === "expression",
  );
  return {
    ...sdcpn,
    metrics: [
      ...modelMetrics.map((metric) => {
        const spec = expressionSpecs.findLast(({ id }) => id === metric.id);
        if (!spec) {
          return metric;
        }
        // The spec's code stands in the place of the metric's expression.
        const { expression: _expression, ...fields } = metric;
        return { ...fields, code: spec.code };
      }),
      ...expressionSpecs
        .filter((spec) => !modelMetrics.some(({ id }) => id === spec.id))
        .map((spec) => ({
          id: spec.id,
          name: experimentMetricName(spec.id),
          code: spec.code,
        })),
    ],
  };
};
