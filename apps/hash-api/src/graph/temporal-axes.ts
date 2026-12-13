import { Program } from "@local/hashql";

import type { Type } from "@local/hashql";

const {
  DecisionTime,
  FiniteTemporalBound,
  InclusiveTemporalBound,
  Interval,
  PinnedTransactionTimeTemporalAxes,
  QueryTemporalAxes,
  TemporalBound,
  Timestamp,
  TransactionTime,
} = Program.Namespace.modules(Program.Prelude.builtin).graph.temporal;

/**
 * Constructs a HashQL `QueryTemporalAxes` expression pinned on transaction time
 * with a point decision-time interval `[timestamp, timestamp]`, matching the
 * resolved form of `currentTimeInstantTemporalAxes`.
 */
export const timeInstantTemporalAxes = <
  const TimestampValue extends Program.Expression.Value<Type.PrimitiveInteger>,
>(
  timestampMs: TimestampValue,
) => {
  // This is where CSE (common subexpression elimination) would be useful (BE-318)
  // TODO(BE-1319): use `let` bindings instead of inlining
  const timestamp = Timestamp(timestampMs);
  const bound = InclusiveTemporalBound(timestamp);

  return Program.Expression.as(
    PinnedTransactionTimeTemporalAxes(
      Program.Expression.Structural.struct({
        pinned: TransactionTime(timestamp),
        variable: DecisionTime(
          Interval(
            Program.Expression.Structural.struct({
              start: Program.Expression.as(bound, TemporalBound),
              end: Program.Expression.as(bound, FiniteTemporalBound),
            }),
          ),
        ),
      }),
    ),
    QueryTemporalAxes,
  );
};
