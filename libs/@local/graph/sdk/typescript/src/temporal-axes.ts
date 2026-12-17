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
  UnboundedTemporalBound,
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
): Program.Expression.Expression<
  Program.Query.QueryTemporalAxes,
  Program.Expression.Value.Inputs<TimestampValue>
> => {
  // This is where CSE (common subexpression elimination) would be useful (BE-318)
  // TODO(BE-1319): use `let` bindings instead of inlining
  const timestamp = Timestamp(timestampMs);
  const bound = InclusiveTemporalBound(timestamp);

  const axes = Program.Expression.as(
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

  // `timestamp` appears multiple times inside `axes`, so TypeScript leaves the
  // self-merged input map unreduced for a generic `TimestampValue`; all inputs
  // come solely from `timestampMs`.
  return Program.Expression.fromResult<
    Program.Query.QueryTemporalAxes,
    Program.Expression.Value.Inputs<TimestampValue>
  >(Program.Expression.toNode(axes));
};

/**
 * Constructs a HashQL `QueryTemporalAxes` expression pinned on transaction time
 * with a decision-time interval `(-∞, timestamp]`, matching the resolved form
 * of `fullDecisionTimeAxis`.
 */
export const fullDecisionTimeTemporalAxes = <
  const TimestampValue extends Program.Expression.Value<Type.PrimitiveInteger>,
>(
  timestampMs: TimestampValue,
): Program.Expression.Expression<
  Program.Query.QueryTemporalAxes,
  Program.Expression.Value.Inputs<TimestampValue>
> => {
  // This is where CSE (common subexpression elimination) would be useful (BE-318)
  // TODO(BE-1319): use `let` bindings instead of inlining
  const timestamp = Timestamp(timestampMs);

  const axes = Program.Expression.as(
    PinnedTransactionTimeTemporalAxes(
      Program.Expression.Structural.struct({
        pinned: TransactionTime(timestamp),
        variable: DecisionTime(
          Interval(
            Program.Expression.Structural.struct({
              start: Program.Expression.as(
                UnboundedTemporalBound(),
                TemporalBound,
              ),
              end: Program.Expression.as(
                InclusiveTemporalBound(timestamp),
                FiniteTemporalBound,
              ),
            }),
          ),
        ),
      }),
    ),
    QueryTemporalAxes,
  );

  // `timestamp` appears multiple times inside `axes`, so TypeScript leaves the
  // self-merged input map unreduced for a generic `TimestampValue`; all inputs
  // come solely from `timestampMs`.
  return Program.Expression.fromResult<
    Program.Query.QueryTemporalAxes,
    Program.Expression.Value.Inputs<TimestampValue>
  >(Program.Expression.toNode(axes));
};
