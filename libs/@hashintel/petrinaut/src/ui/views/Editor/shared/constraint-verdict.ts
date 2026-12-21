/** What the current run says of a constraint, in the words the editor shows. */
import { use } from "react";

import { SimulationContext } from "../../../../react/simulation/context";
import {
  useConstraintRunResult,
  useConstraintsUnjudged,
} from "../../../../react/simulation/use-constraint-run-result";
import { describeRunPosition } from "./run-position";

import type { ExpressionVerdict } from "../../../expression-editor/expression-editor";
import type {
  ConstraintRunResult,
  ConstraintUnjudged,
  RunClock,
} from "@hashintel/petrinaut-core";

/** The whole sentence, as a tooltip and a screen reader say it. */
export const verdictSentence = ({ lead, rest }: ExpressionVerdict): string =>
  `${lead} ${rest}`;

/** The words for no verdict: the simulator judges none, or this run cannot judge this one. */
const wordUnjudged = ({
  code,
  reason,
}: ConstraintUnjudged): ExpressionVerdict => ({
  state: "unjudged",
  lead: "Not judged",
  rest:
    code === "simulator"
      ? `by this simulation. ${reason}`
      : `on this run. ${reason}`,
});

/**
 * The words for a result. `runEnded` says the run computes nothing more, so
 * a constraint it has not settled stays so.
 */
export const wordConstraintVerdict = (
  result: ConstraintRunResult,
  { clock, runEnded }: { clock: RunClock; runEnded: boolean },
): ExpressionVerdict => {
  if (result.status === "unjudged") {
    return wordUnjudged(result);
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
): ExpressionVerdict | null => {
  const { state, clock } = use(SimulationContext);
  const result = useConstraintRunResult(constraintId);
  return result === null
    ? null
    : wordConstraintVerdict(result, {
        clock,
        runEnded: state === "Complete" || state === "Error",
      });
};

/**
 * The words for a simulation that judges no constraint, or null: where
 * nothing is computed, and where what computes it judges them.
 */
export const useUnjudgedSimulation = (): ExpressionVerdict | null => {
  const unjudged = useConstraintsUnjudged();
  return unjudged === null ? null : wordUnjudged(unjudged);
};
