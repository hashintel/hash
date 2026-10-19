/**
 * Each constraint's safety margin per optimisation trial, read off a study's
 * trial events: how far the trial stayed inside the constraint, in the
 * compared quantity's own units. A parameter constraint reports its signed
 * slack at the trial's values (`rate <= 320` at 300 is +20). A state
 * constraint reports each run's closest approach to its boundary over the
 * run's frames, averaged over the runs (`Stock.count < 100` peaking at 90 is
 * +10, at 110 is −10). 0 is the boundary: above it the constraint held,
 * below it the trial broke it. A trial that reported nothing, or a
 * constraint whose rule has no distance to measure, is a gap.
 */
import { constraintLabel } from "@hashintel/petrinaut-core";

import type {
  PetrinautOptimizationManifest,
  PetrinautOptimizationTrialEvent,
} from "@hashintel/petrinaut-core/optimization";
import type uPlot from "uplot";

export type ConstraintMarginSeries = {
  constraintId: string;
  label: string;
  space: "parameters" | "state";
  /** One entry per trial: the signed margin, null where the trial reported nothing. */
  margins: (number | null)[];
  /** One entry per trial: a state constraint's pass rate in percent; null otherwise. */
  passRates: (number | null)[];
  /** Whether any trial reported a margin for this constraint; false for a rule with no margin shape. */
  measured: boolean;
};

export type ConstraintMarginHistory = {
  /** 1-based trial numbers, ascending, one per trial event. */
  steps: number[];
  /** One series per constraint, in the manifest's order. */
  series: ConstraintMarginSeries[];
};

/** The line and band colours: blue where the margin is positive, orange where it is negative. */
export const MARGIN_SAFE_COLOR = "#2563eb";
export const MARGIN_VIOLATED_COLOR = "#ea580c";

export const constraintMarginHistory = (
  manifest: Pick<PetrinautOptimizationManifest, "constraints">,
  trials: readonly PetrinautOptimizationTrialEvent[],
): ConstraintMarginHistory => {
  const ordered = [...trials].sort((a, b) => a.trial - b.trial);
  return {
    steps: ordered.map((trial) => trial.trial + 1),
    series: (manifest.constraints ?? []).map((constraint) => {
      if (constraint.space === "parameters") {
        // A pruned draw still evaluated every parameter rule, so its
        // margins are known even though nothing simulated.
        const margins = ordered.map(
          (trial) =>
            trial.constraints?.parameters.find(
              (candidate) => candidate.constraintId === constraint.id,
            )?.margin ?? null,
        );
        return {
          constraintId: constraint.id,
          label: constraintLabel(constraint),
          space: "parameters",
          margins,
          passRates: ordered.map(() => null),
          measured: margins.some((margin) => margin !== null),
        };
      }
      const results = ordered.map((trial) =>
        trial.state === "complete"
          ? trial.constraints?.state.find(
              (candidate) => candidate.constraintId === constraint.id,
            )
          : undefined,
      );
      const margins = results.map((result) => result?.margin ?? null);
      return {
        constraintId: constraint.id,
        label: constraintLabel(constraint),
        space: "state",
        margins,
        passRates: results.map((result) =>
          result === undefined || result.runsTotal === 0
            ? null
            : (result.runsPassed / result.runsTotal) * 100,
        ),
        measured: margins.some((margin) => margin !== null),
      };
    }),
  };
};

/** One series as uPlot's columns: the trials, then its margins. */
export const toConstraintMarginData = (
  history: ConstraintMarginHistory,
  series: ConstraintMarginSeries | null,
): uPlot.AlignedData => [
  history.steps,
  series === null ? history.steps.map(() => null) : series.margins,
];

/** A margin as text with its sign, in the constraint's own units: whole numbers plain, else 4 significant digits. */
export const formatMargin = (value: number): string => {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  const magnitude = Math.abs(value);
  const text = Number.isInteger(magnitude)
    ? String(magnitude)
    : Number(magnitude.toPrecision(4)).toString();
  return `${sign}${text}`;
};

/** The y range for a series: the margins' extent widened by a tenth, always holding the zero line. */
export const marginRange = (
  margins: readonly (number | null)[],
): [number, number] => {
  let min = 0;
  let max = 0;
  for (const value of margins) {
    if (value === null) {
      continue;
    }
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (min === 0 && max === 0) {
    return [-1, 1];
  }
  const pad = (max - min) * 0.1;
  return [min - pad, max + pad];
};
