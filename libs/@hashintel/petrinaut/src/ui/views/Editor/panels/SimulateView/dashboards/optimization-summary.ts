/**
 * What the optimisation report draws from a study, flattened from the
 * experiment and its optimisation record: the optimised parameters with
 * their ranges, the constraints, every trial's objective and constraint
 * outcome, the best trial, and the importance estimate.
 */
import { axisDisplayName } from "../../../../../../react/experiments/parameter-grid";
import { constraintAlpha } from "../../../../../../react/optimizations/constraint-rates";
import { partitionParameterBindings } from "../../../../../../react/optimizations/parameter-bindings";

import type { ExperimentRecord } from "../../../../../../react/experiments/context";
import type { OptimizationRecord } from "../../../../../../react/optimizations/context";
import type { PetrinautOptimizationDirection } from "@hashintel/petrinaut-core/optimization";

export type DashboardOptimizationParameter = {
  identifier: string;
  name: string;
  min: number;
  max: number;
  integer: boolean;
};

export type DashboardOptimizationConstraint = { id: string; name: string };

export type DashboardOptimizationTrial = {
  trial: number;
  /** Null when the trial was pruned or failed. */
  objective: number | null;
  parameters: Record<string, number>;
  /**
   * The smallest margin across the study's constraints: a parameter
   * constraint's signed margin, a state constraint's pass rate minus the
   * threshold. Null when the trial reported no constraint results.
   */
  constraintMargin: number | null;
  /** Share of runs (0..1) that violated each constraint. */
  violatedShare: Record<string, number>;
};

export type DashboardOptimizationSummary = {
  objectiveMetricId: string;
  objectiveLabel: string;
  direction: PetrinautOptimizationDirection;
  status: OptimizationRecord["status"];
  trialCount: number;
  runsPerTrial: number;
  /** A state constraint passes a trial when this share of its runs held (1 − alpha). */
  passThreshold: number;
  parameters: DashboardOptimizationParameter[];
  constraints: DashboardOptimizationConstraint[];
  trials: DashboardOptimizationTrial[];
  best: {
    trial: number;
    objective: number;
    parameters: Record<string, number>;
  } | null;
  /** Importance share per parameter identifier, summing to 1; null before the first estimate. */
  importance: Record<string, number> | null;
};

const numericParameters = (
  parameters: Record<string, number | boolean>,
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(parameters).map(([key, value]) => [
      key,
      typeof value === "boolean" ? (value ? 1 : 0) : value,
    ]),
  );

export const summarizeOptimization = (
  experiment: ExperimentRecord,
  study: OptimizationRecord,
): DashboardOptimizationSummary => {
  const { input } = study;
  const optimized = partitionParameterBindings(input).optimized;
  const threshold = 1 - constraintAlpha(input);
  const constraints = (input.constraints ?? []).map((constraint) => ({
    id: constraint.id,
    name: constraint.name ?? constraint.id,
  }));
  // Every parameter the optimizer moves, read from the experiment's axis
  // where there is one and from the study's own domain otherwise, so a
  // study optimising a parameter the sweep never swept still reports it.
  const parameters = Object.entries(optimized).map(
    ([identifier, binding]): DashboardOptimizationParameter => {
      const axis = experiment.parameterAxes.find(
        (candidate) => candidate.identifier === identifier,
      );
      if (axis !== undefined) {
        return {
          identifier,
          name: axisDisplayName(axis),
          min: axis.min,
          max: axis.max,
          integer: axis.integer,
        };
      }
      const { domain } = binding;
      return {
        identifier,
        name: identifier,
        min: domain.kind === "boolean" ? 0 : domain.minimum,
        max: domain.kind === "boolean" ? 1 : domain.maximum,
        integer: domain.kind !== "continuous",
      };
    },
  );
  const trials = study.trials.map((event): DashboardOptimizationTrial => {
    const results = event.constraints;
    const violatedShare: Record<string, number> = {};
    let margin: number | null = null;
    const fold = (value: number) => {
      margin = margin === null ? value : Math.min(margin, value);
    };
    for (const result of results?.parameters ?? []) {
      violatedShare[result.constraintId] = result.margin < 0 ? 1 : 0;
      fold(result.margin);
    }
    for (const result of results?.state ?? []) {
      const passRate = result.runsPassed / result.runsTotal;
      violatedShare[result.constraintId] = 1 - passRate;
      fold(passRate - threshold);
    }
    return {
      trial: event.trial,
      objective: event.state === "complete" ? event.objective : null,
      parameters: numericParameters(event.parameters),
      constraintMargin: margin,
      violatedShare,
    };
  });
  return {
    objectiveMetricId: input.objective.metricId,
    objectiveLabel:
      experiment.metricSpecs.find(
        (spec) => spec.id === input.objective.metricId,
      )?.label ?? input.objective.metricId,
    direction: input.objective.direction,
    status: study.status,
    trialCount: study.trials.length,
    runsPerTrial: input.execution.seedsPerTrial ?? experiment.runCount,
    passThreshold: threshold,
    parameters,
    constraints,
    trials,
    best:
      study.best === null
        ? null
        : {
            trial: study.best.trial,
            objective: study.best.objective,
            parameters: numericParameters(study.best.parameters),
          },
    importance: study.importance?.values ?? null,
  };
};
