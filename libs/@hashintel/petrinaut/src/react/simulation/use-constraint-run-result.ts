import { use } from "react";

import {
  constraintsUnjudgedBy,
  getOwn,
  type ConstraintRunResult,
  type ConstraintRunResults,
  type ConstraintUnjudged,
} from "@hashintel/petrinaut-core";

import { constantStore, useStoreSelector } from "../shared/use-store";
import { findSimulator, SimulatorsContext } from "../simulators/context";
import { SimulationContext } from "./context";

const noResults = constantStore<ConstraintRunResults>({});

/**
 * Whether two results say the same. A margin of zero says by its sign
 * whether the constraint holds, so the two zeros are told apart.
 */
const sameConstraintRunResult = (
  previous: ConstraintRunResult | null,
  next: ConstraintRunResult | null,
): boolean => {
  if (previous === null || next === null) {
    return previous === next;
  }
  if (previous.status === "unjudged") {
    return (
      next.status === "unjudged" &&
      previous.code === next.code &&
      previous.reason === next.reason
    );
  }
  return (
    next.status === "monitored" &&
    previous.approximate === next.approximate &&
    previous.verdict.holds === next.verdict.holds &&
    previous.verdict.at === next.verdict.at &&
    Object.is(previous.verdict.margin.lo, next.verdict.margin.lo) &&
    Object.is(previous.verdict.margin.hi, next.verdict.margin.hi)
  );
};

/**
 * What the current run says of one constraint, as far as the run has been
 * computed, which can be ahead of the position shown. Null without a run,
 * and where the run has no entry for the constraint: one with no text, or a
 * run of many seeds, which judges none.
 *
 * The run sends every result with each batch of events it computes. The
 * reader renders when the result of its constraint says something else.
 */
export const useConstraintRunResult = (
  constraintId: string,
): ConstraintRunResult | null => {
  const { eventSimulation } = use(SimulationContext);
  return useStoreSelector(
    eventSimulation?.constraints ?? noResults,
    // The record crossed from the worker, so it has the prototype of any
    // object: only a key of its own is a result.
    (results) => getOwn(results, constraintId) ?? null,
    sameConstraintRunResult,
  );
};

/**
 * Why the current simulation gives no verdict on any constraint, or null:
 * where nothing is computed, and where the simulator that computes it judges
 * them. Read off the manifest of that simulator, for what it was asked to
 * compute: one run, or an experiment.
 */
export const useConstraintsUnjudged = (): ConstraintUnjudged | null => {
  const { eventSimulation, stochasticRun, simulatorSelection } =
    use(SimulationContext);
  const { registrations } = use(SimulatorsContext);
  if (eventSimulation) {
    const registration = findSimulator(
      registrations,
      simulatorSelection.simulatorId,
    );
    return registration ? constraintsUnjudgedBy(registration, "run") : null;
  }
  if (stochasticRun) {
    const registration = findSimulator(
      registrations,
      stochasticRun.simulator.simulatorId,
    );
    return registration
      ? constraintsUnjudgedBy(registration, "experiment")
      : null;
  }
  return null;
};
