import type { MetricFormState } from "./metric-form";
import type { Metric, MetricSource, SDCPN } from "@hashintel/petrinaut-core";

export type MetricSourceKind = MetricSource["kind"] | "expression";

/**
 * The code a built-in source stands for. Hand-written code (`expression`)
 * is left as the user typed it.
 *
 * Model metrics run on the metric surface, which exposes `state.places` only,
 * so a transition firing count has no runtime yet: its body is a labelled
 * placeholder that returns 0 and compiles.
 */
export function generateMetricCode(
  state: MetricFormState,
  sdcpn: Pick<SDCPN, "places" | "transitions">,
): string {
  switch (state.sourceKind) {
    case "placeTokenCount": {
      const place = sdcpn.places.find((item) => item.id === state.placeId);
      return place
        ? `return state.places[${JSON.stringify(place.name)}].count;`
        : "return 0;";
    }
    case "transitionFiringCount": {
      const transition = sdcpn.transitions.find(
        (item) => item.id === state.transitionId,
      );
      const mode =
        state.transitionMode === "cumulative" ? "cumulative" : "per frame";
      return [
        `// Firings of ${JSON.stringify(transition?.name ?? "")} (${mode}).`,
        "// Prototype: model metrics cannot read transition firings yet, so",
        "// this metric reports 0 until the engine exposes them.",
        "return 0;",
      ].join("\n");
    }
    case "expression":
      return state.code;
  }
}

function buildMetricSource(state: MetricFormState): MetricSource | undefined {
  switch (state.sourceKind) {
    case "placeTokenCount":
      return { kind: "placeTokenCount", placeId: state.placeId };
    case "transitionFiringCount":
      return {
        kind: "transitionFiringCount",
        transitionId: state.transitionId,
        mode: state.transitionMode,
      };
    case "expression":
      return undefined;
  }
}

/**
 * Build a `Metric` from the form state.
 *
 * @param state - the form state
 * @param id - the metric id (use a new UUID for new metrics, the existing
 *   metric's id when updating)
 */
export function buildMetricFromFormState(
  state: MetricFormState,
  id: string,
): Metric {
  const source = buildMetricSource(state);
  return {
    id,
    name: state.name.trim(),
    description: state.description.trim() || undefined,
    code: state.code,
    ...(source ? { source } : {}),
  };
}
