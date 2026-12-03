/**
 * The words a study is named by: the metric it optimizes and which way.
 */
import type {
  PetrinautOptimizationDirection,
  PetrinautOptimizationInput,
} from "@hashintel/petrinaut-core/optimization";

/**
 * What the metric a sweep's study optimizes is called: the label its
 * experiment gives the metric. The frozen model holds the metric under its
 * id alone, which stands in when the experiment no longer measures it, so a
 * title never goes blank.
 */
export const objectiveMetricName = (
  input: Pick<PetrinautOptimizationInput, "objective">,
  experimentMetrics: readonly { id: string; label: string }[],
): string =>
  experimentMetrics.find((metric) => metric.id === input.objective.metricId)
    ?.label ?? input.objective.metricId;

/** `Maximize` or `Minimize`, as titles and readouts spell the direction. */
export const directionWord = (
  direction: PetrinautOptimizationDirection,
): "Maximize" | "Minimize" =>
  direction === "maximize" ? "Maximize" : "Minimize";
