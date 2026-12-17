/** What the current run says of a constraint, in the words the editor shows. */
import { use } from "react";

import { SimulationContext } from "../../../../react/simulation/context";
import {
  useConstraintRunResult,
  useConstraintsUnjudged,
} from "../../../../react/simulation/use-constraint-run-result";
import { describeRunPosition } from "./run-position";

import type { ConstraintRunResult, RunClock } from "@hashintel/petrinaut-core";

export type ConstraintVerdictWording = {
  /**
   * `open` while the run has not settled the constraint, and `unjudged`
   * where it gives no verdict at all.
   */
  state: "holds" | "fails" | "open" | "unjudged";
  /** The verdict in a word or two: "Holds". */
  lead: string;
  /** What follows it in the sentence: "on this run, first at 15.300 seconds". */
  rest: string;
};

/** The whole sentence, as a tooltip and a screen reader say it. */
export const verdictSentence = ({
  lead,
  rest,
}: ConstraintVerdictWording): string => `${lead} ${rest}`;

/**
 * The words for a result. `runEnded` says the run has been computed to its
 * end, so a constraint it has not settled stays so.
 */
export const wordConstraintVerdict = (
  result: ConstraintRunResult,
  { clock, runEnded }: { clock: RunClock; runEnded: boolean },
): ConstraintVerdictWording => {
  if (result.status === "unjudged") {
    return {
      state: "unjudged",
      lead: "Not judged",
      // The simulator judges none, or this run cannot judge this one.
      rest:
        result.code === "simulator"
          ? `by this simulation. ${result.reason}`
          : `on this run. ${result.reason}`,
    };
  }
  const { holds, at } = result.verdict;
  if (holds === null) {
    return runEnded
      ? { state: "open", lead: "Not settled", rest: "by the end of this run" }
      : { state: "open", lead: "Not settled yet", rest: "on this run" };
  }
  const instant =
    at === null ? "" : `, first at ${describeRunPosition(clock, at)}`;
  // The monitor holds each value from one event of the run to the next.
  const approximate = result.approximate
    ? ". Approximate: a value it reads changes between two events of the run."
    : "";
  return {
    state: holds ? "holds" : "fails",
    lead: holds ? "Holds" : "Does not hold",
    rest: `on this run${instant}${approximate}`,
  };
};

/**
 * The words for one constraint on the current run, or null where the run
 * says nothing of it: no run, a run of many seeds, or a constraint with no
 * text.
 */
export const useConstraintVerdict = (
  constraintId: string,
): ConstraintVerdictWording | null => {
  const { state, clock } = use(SimulationContext);
  const result = useConstraintRunResult(constraintId);
  return result === null
    ? null
    : wordConstraintVerdict(result, { clock, runEnded: state === "Complete" });
};

/**
 * The words for a simulation that judges no constraint, or null: where
 * nothing is computed, and where what computes it judges them.
 */
export const useUnjudgedSimulation = (): ConstraintVerdictWording | null => {
  const { state, clock } = use(SimulationContext);
  const unjudged = useConstraintsUnjudged();
  return unjudged === null
    ? null
    : wordConstraintVerdict(
        { status: "unjudged", ...unjudged },
        { clock, runEnded: state === "Complete" },
      );
};
