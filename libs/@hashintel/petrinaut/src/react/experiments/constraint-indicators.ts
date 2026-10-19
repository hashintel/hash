/**
 * A sweep's state constraints as metrics its batches compute: one 0/1
 * indicator per constraint, `min` over each run's frames (the "always"
 * quantifier), every run that did not error sampled on the last frame, so a
 * visited cell's mean for the indicator is exactly the share of runs that
 * passed.
 * The indicators ride every experiment request under `constraint:<id>` ids
 * and never appear on the record's own metric specs, so no tile or picker
 * shows them.
 */
import {
  compileStateConstraintIndicator,
  compileStateConstraintMargin,
  constraintLabel,
  constraintsInSpace,
  getOwn,
  type Constraint,
  type MonteCarloExpressionMetricSpec,
  type PetrinautExtensionSettings,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import type { SweepVisitedCell } from "./sweep-session";

/** The request metric id a state constraint's indicator runs under; never a user metric id. */
export const constraintIndicatorMetricId = (constraintId: string): string =>
  `constraint:${constraintId}`;

/** The request metric id a state constraint's safety margin runs under; never a user metric id. */
export const constraintMarginMetricId = (constraintId: string): string =>
  `constraint-margin:${constraintId}`;

/**
 * Precompiled expression specs per state constraint. The indicator: the body
 * wrapped as `cond ? 1 : 0`, `min` over each run's frames so a run passes
 * only when the condition held on every sampled frame, every run that did
 * not error sampled, distribution output, so the last frame's bins are
 * `[[0, failed], [1, passed]]` over the runs that reported. Throws naming
 * the constraint when the emitter declines its body. Then, for a body with
 * a margin shape, the safety margin: the signed distance to the boundary,
 * `min` over each run's frames (its closest approach), averaged over the
 * runs that reported — the number the live results' margin card plots.
 */
export const constraintIndicatorSpecs = (
  constraints: readonly Constraint[],
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings,
): MonteCarloExpressionMetricSpec[] =>
  constraintsInSpace(constraints, "state").flatMap((constraint) => {
    const artifact = compileStateConstraintIndicator(
      constraint,
      sdcpn,
      extensions,
    );
    if (artifact === null) {
      throw new Error(
        `State constraint "${constraintLabel(constraint)}" cannot be compiled as a metric`,
      );
    }
    const indicator: MonteCarloExpressionMetricSpec = {
      kind: "expression",
      id: constraintIndicatorMetricId(constraint.id),
      label: constraintLabel(constraint),
      code: constraint.code,
      artifact,
      sampleRuns: "notErrored",
      runOutput: { type: "distribution" },
      aggregateTime: "min",
    };
    const marginArtifact = compileStateConstraintMargin(
      constraint,
      sdcpn,
      extensions,
    );
    if (marginArtifact === null) {
      return [indicator];
    }
    const margin: MonteCarloExpressionMetricSpec = {
      kind: "expression",
      id: constraintMarginMetricId(constraint.id),
      label: `${constraintLabel(constraint)} margin`,
      code: constraint.code,
      artifact: marginArtifact,
      sampleRuns: "notErrored",
      // A distribution so each run's own closest approach (its time-min)
      // lands in the bins and the cell's mean is the mean over runs; a
      // scalar's cell sample would read the last frame's value instead.
      runOutput: { type: "distribution" },
      aggregateTime: "min",
    };
    return [indicator, margin];
  });

/**
 * A visited cell's verdict count for one state constraint: the indicator's
 * mean over the runs that reported it is `passed / total` exactly, over
 * those runs — a run that errored reported nothing and counts in neither.
 * Null when the cell carries no mean for the indicator.
 */
export const sweepCellPassCount = (
  cell: Pick<SweepVisitedCell, "means" | "sampleCounts">,
  constraintId: string,
): { runsPassed: number; runsTotal: number } | null => {
  const metricId = constraintIndicatorMetricId(constraintId);
  const mean = getOwn(cell.means, metricId);
  const runsTotal = getOwn(cell.sampleCounts, metricId);
  if (mean === undefined || runsTotal === undefined || runsTotal === 0) {
    return null;
  }
  return { runsPassed: Math.round(mean * runsTotal), runsTotal };
};

/**
 * A visited cell's safety margin for one state constraint: the mean over the
 * runs that reported of each run's closest approach to the boundary. Null
 * when the cell carries no mean for it (no margin shape, or nothing ran).
 */
export const sweepCellMargin = (
  cell: Pick<SweepVisitedCell, "means">,
  constraintId: string,
): number | null => getOwn(cell.means, constraintMarginMetricId(constraintId)) ?? null;
