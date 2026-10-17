import { generateMetricCode } from "./metric-mapping";

import type { MetricFormState } from "./metric-form";
import type { Metric, SDCPN } from "@hashintel/petrinaut-core";

/**
 * Empty defaults for a new metric form: hand-written code.
 */
export const EMPTY_METRIC_FORM_STATE: MetricFormState = {
  name: "",
  description: "",
  sourceKind: "expression",
  placeId: "",
  transitionId: "",
  transitionMode: "firedInThisFrame",
  code: "",
};

/**
 * Defaults for a new metric on `sdcpn`: the first place's token count when
 * the net has places, else the first transition's firings, else custom code.
 * Mirrors the experiment drawer's default metric.
 */
export function createMetricFormDefaults(
  sdcpn: Pick<SDCPN, "places" | "transitions">,
): MetricFormState {
  const place = sdcpn.places[0];
  const transition = sdcpn.transitions[0];
  const state: MetricFormState = {
    ...EMPTY_METRIC_FORM_STATE,
    sourceKind: place
      ? "placeTokenCount"
      : transition
        ? "transitionFiringCount"
        : "expression",
    placeId: place?.id ?? "",
    transitionId: transition?.id ?? "",
  };
  return { ...state, code: generateMetricCode(state, sdcpn) };
}

/** Form state for an existing metric, restoring its built-in source if any. */
export function metricFormDefaultsFor(metric: Metric): MetricFormState {
  const source = metric.source;
  return {
    ...EMPTY_METRIC_FORM_STATE,
    name: metric.name,
    description: metric.description ?? "",
    code: metric.code,
    sourceKind: source?.kind ?? "expression",
    placeId: source?.kind === "placeTokenCount" ? source.placeId : "",
    transitionId:
      source?.kind === "transitionFiringCount" ? source.transitionId : "",
    transitionMode:
      source?.kind === "transitionFiringCount"
        ? source.mode
        : "firedInThisFrame",
  };
}
