/**
 * What a run says of the constraints of its net. A product of a simulator
 * that judges constraints returns these, whatever judged them.
 */

/**
 * How far a condition is from changing sides: above zero it holds, below
 * zero it does not. At exactly zero the sign of the zero says which: `0`
 * holds and `-0` does not.
 */
export type Margin = number;

/** Bounds on a margin. The two are the same number once a run has settled it. */
export type MarginBounds = { lo: Margin; hi: Margin };

/** What a run says of a constraint, as far as it has gone. */
export type ConstraintVerdict = {
  /** Whether the constraint holds on the run. Null while the run has not settled it. */
  holds: boolean | null;
  /** Bounds on the margin of the constraint, which only narrow as the run goes on. */
  margin: MarginBounds;
  /**
   * The first instant that settled it, where one instant does: the instant
   * an `ALWAYS` read at the start of the run first fails at, or an
   * `EVENTUALLY` read there first holds at, with a window or with none.
   * Null for any other constraint, and while not settled.
   */
  at: number | null;
};

/**
 * Why a constraint gets no verdict: a code to branch on, and a sentence for
 * whoever wrote the constraint.
 *
 * - `simulator`: what computes the run judges no constraint. No run gives
 *   this one: `constraintsUnjudgedBy` reads it off a simulator's manifest.
 * - `not-compiled`: the text of the constraint does not compile.
 * - `not-monitorable`: it compiles, and no monitor judges a constraint of
 *   its form.
 * - `no-value`: a comparison had no value in a state of the run that lasts
 *   some time, before the run has settled the constraint. A window of the
 *   constraint need not cover that state.
 */
export type ConstraintUnjudged = {
  code: "simulator" | "not-compiled" | "not-monitorable" | "no-value";
  reason: string;
};

/** What one run says of one constraint. */
export type ConstraintRunResult =
  | {
      status: "monitored";
      verdict: ConstraintVerdict;
      /**
       * True where a comparison reads a value that moves between two events
       * of the run. Such a value is read where the run is observed, about
       * every 0.1 of simulated time between two firings, and held from one
       * observation to the next. The verdict is that of the run as it was
       * observed: what the value does between two observations is not seen.
       */
      approximate: boolean;
    }
  | ({ status: "unjudged" } & ConstraintUnjudged);

/**
 * What a run says of the constraints of its net. Whoever holds the record
 * says what it is keyed by: the id of each constraint, or its name.
 */
export type ConstraintRunResults = Record<string, ConstraintRunResult>;
