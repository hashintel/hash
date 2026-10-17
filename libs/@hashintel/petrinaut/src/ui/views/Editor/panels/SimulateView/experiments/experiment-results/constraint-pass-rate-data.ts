/**
 * Each state constraint's pass rate per optimisation step, read off a study's
 * trial events: the share of a step's runs on which the constraint held. A
 * step that never simulated (an infeasible draw, a pruned batch) has no rate,
 * so its point is a gap in the line, not a zero.
 */
import { constraintLabel } from "@hashintel/petrinaut-core";

import type {
  PetrinautOptimizationManifest,
  PetrinautOptimizationTrialEvent,
} from "@hashintel/petrinaut-core/optimization";
import type uPlot from "uplot";

export type ConstraintPassRateSeries = {
  constraintId: string;
  label: string;
  /** One entry per step, in percent; null where the step reported no runs for it. */
  rates: (number | null)[];
};

export type ConstraintPassRateHistory = {
  /** 1-based step numbers, ascending, one per trial event. */
  steps: number[];
  /** One series per state constraint, in the manifest's order. */
  series: ConstraintPassRateSeries[];
};

/** The line colours, in series order; the first two are the design's greys, the rest tell further constraints apart. */
export const CONSTRAINT_SERIES_COLORS = [
  "#646464",
  "#b4b4b4",
  "#2563eb",
  "#7c3aed",
  "#d97706",
  "#059669",
  "#db2777",
] as const;

export const constraintSeriesColor = (index: number): string =>
  CONSTRAINT_SERIES_COLORS[index % CONSTRAINT_SERIES_COLORS.length]!;

export const constraintPassRateHistory = (
  manifest: Pick<PetrinautOptimizationManifest, "constraints">,
  trials: readonly PetrinautOptimizationTrialEvent[],
): ConstraintPassRateHistory => {
  const ordered = [...trials].sort((a, b) => a.trial - b.trial);
  const stateConstraints = (manifest.constraints ?? []).filter(
    (constraint) => constraint.space === "state",
  );
  return {
    steps: ordered.map((trial) => trial.trial + 1),
    series: stateConstraints.map((constraint) => ({
      constraintId: constraint.id,
      label: constraintLabel(constraint),
      rates: ordered.map((trial) => {
        if (trial.state !== "complete") {
          return null;
        }
        const result = trial.constraints?.state.find(
          (candidate) => candidate.constraintId === constraint.id,
        );
        return result === undefined || result.runsTotal === 0
          ? null
          : (result.runsPassed / result.runsTotal) * 100;
      }),
    })),
  };
};

/** The history as uPlot's columns: the steps, then the visible series' rates in order. */
export const toConstraintPassRateData = (
  history: ConstraintPassRateHistory,
  visibleIds: ReadonlySet<string>,
): uPlot.AlignedData => [
  history.steps,
  ...history.series
    .filter((series) => visibleIds.has(series.constraintId))
    .map((series) => series.rates),
];
