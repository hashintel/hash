import { openBounds, pick } from "./margin";

import type { Margin, MarginBounds } from "../constraint-results";
import type { ConstraintPlan, MonitorAggregate } from "./plan";

/**
 * A margin over time that changes at instants and holds between them:
 * `values[i]` holds from `times[i]` to `times[i + 1]`, `times[0]` is 0, and
 * the last value holds to the end of the run.
 */
export type StepSignal = { times: number[]; values: Margin[] };

/** The value a signal holds at `time`: that of its last change at or before it. */
const valueAt = (signal: StepSignal, time: number): Margin => {
  let low = 0;
  let high = signal.times.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (signal.times[middle]! <= time) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return signal.values[low]!;
};

/** The times a signal can change at, from 0 on, each once and in order. */
const sortedCandidates = (candidates: number[]): number[] =>
  [...new Set([0, ...candidates.filter((candidate) => candidate > 0)])].sort(
    (left, right) => left - right,
  );

/** The signal that holds `valueOfPiece` from each start to the next, with a point only where the value changes. */
const signalOfPieces = (
  pieces: number[],
  valueOfPiece: (start: number, index: number) => Margin,
): StepSignal => {
  const signal: StepSignal = { times: [], values: [] };
  for (const [index, start] of pieces.entries()) {
    const value = valueOfPiece(start, index);
    if (!Object.is(signal.values.at(-1), value)) {
      signal.times.push(start);
      signal.values.push(value);
    }
  }
  return signal;
};

/** The signal that takes `evaluate(time)` from each candidate time on. */
const signalFrom = (
  candidates: number[],
  evaluate: (time: number) => Margin,
): StepSignal => signalOfPieces(sortedCandidates(candidates), evaluate);

/**
 * The signal that takes `evaluate(instant)` on each piece between two
 * candidate times, the instant lying inside the piece. A window is read this
 * way: its candidates are input times moved back by a bound, and in floating
 * point `(time - bound) + bound` is not always `time`, so reading a piece at
 * its first instant can miss the change that starts it.
 */
const signalOverPieces = (
  candidates: number[],
  evaluate: (instant: number) => Margin,
): StepSignal => {
  const pieces = sortedCandidates(candidates);
  return signalOfPieces(pieces, (start, index) => {
    const next = pieces[index + 1];
    return evaluate(next === undefined ? start + 1 : (start + next) / 2);
  });
};

/** The least or greatest value of a signal from `from` to `to`: the one held at `from`, and each later one up to `to`. */
const reduceOver = (
  signal: StepSignal,
  aggregate: MonitorAggregate,
  from: number,
  to: number,
): Margin => {
  let result = valueAt(signal, from);
  for (const [index, time] of signal.times.entries()) {
    if (time > from && time <= to) {
      result = pick(aggregate)(result, signal.values[index]!);
    }
  }
  return result;
};

/** The signal a sequence of observations gives: of two at one time the later stands. */
export const signalOfObservations = (
  observations: readonly (readonly [time: number, value: Margin])[],
): StepSignal => {
  const latest = new Map<number, Margin>();
  for (const [time, value] of observations) {
    latest.set(time, value);
  }
  return signalFrom([...latest.keys()], (time) => latest.get(time)!);
};

/**
 * The bounds on a constraint for a run whose atoms have these signals: the
 * definition a monitor is tested against, computed on whole signals with no
 * regard for cost.
 *
 * `end` is the time the run was cut at, or infinity for a run whose last
 * state stands for all time. A node with a delay has a value at every
 * instant the run covers all it reads at, from 0 to `end` less its delay. An
 * `ALWAYS` or an `EVENTUALLY` over the run reads those instants of its
 * input. A node with no such instant is not settled, and its bounds are
 * open.
 */
export const judgeSignals = (
  plan: ConstraintPlan,
  atomSignals: readonly StepSignal[],
  end: number,
): MarginBounds => {
  const results: (StepSignal | MarginBounds)[] = [];
  const signalOf = (index: number) => results[index] as StepSignal;
  const boundsOf = (index: number): MarginBounds => {
    const { delay } = plan.nodes[index]!;
    if (delay === null) {
      return results[index] as MarginBounds;
    }
    if (delay > end) {
      return openBounds;
    }
    const value = valueAt(signalOf(index), 0);
    return { lo: value, hi: value };
  };

  for (const node of plan.nodes) {
    switch (node.op) {
      case "atom":
        results.push(atomSignals[node.atom]!);
        break;
      case "constant":
        results.push({
          times: [0],
          values: [
            node.value ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY,
          ],
        });
        break;
      case "not":
        if (node.delay === null) {
          const { lo, hi } = boundsOf(node.input);
          results.push({ lo: -hi, hi: -lo });
        } else {
          const input = signalOf(node.input);
          results.push({
            times: input.times,
            values: input.values.map((value) => -value),
          });
        }
        break;
      case "and":
      case "or": {
        const aggregate = pick(node.op === "and" ? "min" : "max");
        if (node.delay === null) {
          const all = node.inputs.map(boundsOf);
          results.push({
            lo: aggregate(...all.map((bounds) => bounds.lo)),
            hi: aggregate(...all.map((bounds) => bounds.hi)),
          });
          break;
        }
        const inputs = node.inputs.map(signalOf);
        results.push(
          signalFrom(
            inputs.flatMap((input) => input.times),
            (time) => aggregate(...inputs.map((input) => valueAt(input, time))),
          ),
        );
        break;
      }
      case "window": {
        const input = signalOf(node.input);
        results.push(
          signalOverPieces(
            input.times.flatMap((time) => [time - node.from, time - node.to]),
            (instant) =>
              reduceOver(
                input,
                node.aggregate,
                instant + node.from,
                instant + node.to,
              ),
          ),
        );
        break;
      }
      case "overRun": {
        // The instants of the input the run covers, as far as the node reads.
        const covered = end - plan.nodes[node.input]!.delay!;
        if (covered < node.from) {
          results.push(openBounds);
          break;
        }
        const value = reduceOver(
          signalOf(node.input),
          node.aggregate,
          node.from,
          Math.min(node.to, covered),
        );
        // A run cut inside the bounds leaves the side later instants can move.
        results.push(
          node.to <= covered || !Number.isFinite(node.to)
            ? { lo: value, hi: value }
            : node.aggregate === "min"
              ? { lo: Number.NEGATIVE_INFINITY, hi: value }
              : { lo: value, hi: Number.POSITIVE_INFINITY },
        );
        break;
      }
    }
  }
  return boundsOf(plan.nodes.length - 1);
};
