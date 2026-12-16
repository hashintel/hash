import { use } from "react";

import { constantStore, useStoreSelector } from "../shared/use-store";
import { SimulationContext } from "./context";

import type {
  ConstraintRunResult,
  ConstraintRunResults,
} from "@hashintel/petrinaut-core";

const noResults = constantStore<ConstraintRunResults>({});

/**
 * Whether two results say the same. A margin of zero says by its sign
 * whether the constraint holds, so the two zeros are told apart.
 */
export const sameConstraintRunResult = (
  previous: ConstraintRunResult | null,
  next: ConstraintRunResult | null,
): boolean => {
  if (previous === null || next === null) {
    return previous === next;
  }
  if (previous.status === "unjudged") {
    return next.status === "unjudged" && previous.reason === next.reason;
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
    (results) => results[constraintId] ?? null,
    sameConstraintRunResult,
  );
};
