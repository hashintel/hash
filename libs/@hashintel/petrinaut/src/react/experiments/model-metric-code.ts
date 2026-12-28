import { metricBodiesOf, type SDCPN } from "@hashintel/petrinaut-core";

/**
 * The TypeScript a metric of the model compiles from: the body its expression
 * lowers to, or the code of one written in TypeScript. Empty for a metric the
 * model does not hold, and for one whose expression does not check.
 */
export const modelMetricCode = (sdcpn: SDCPN, metricId: string): string => {
  const index = (sdcpn.metrics ?? []).findIndex(({ id }) => id === metricId);
  return index < 0 ? "" : (metricBodiesOf(sdcpn)[index] ?? "");
};
