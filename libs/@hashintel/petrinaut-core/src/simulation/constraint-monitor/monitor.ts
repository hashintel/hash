import {
  atMost,
  failsAt,
  holdsAt,
  openBounds,
  verdictOf,
  type Margin,
  type MarginBounds,
} from "./margin";

import type { ConstraintPlan, MonitorAggregate, MonitorNode } from "./plan";

/** What a run says of a constraint, as far as it has gone. */
export type ConstraintVerdict = {
  /** Whether the constraint holds on the run. Null while the run has not settled it. */
  holds: boolean | null;
  /** Bounds on the margin of the constraint, which only narrow as the run goes on. */
  margin: MarginBounds;
  /**
   * The first instant that settled it, where one instant does: the instant
   * an `ALWAYS` over the run first fails at, or an `EVENTUALLY` over the run
   * first holds at. Null for any other constraint, and while not settled.
   */
  at: number | null;
};

/**
 * Judges one constraint on one run, given the margins of its atoms each time
 * the state of the run changes. A margin holds from its observation until
 * the next one.
 */
export type ConstraintMonitor = {
  /**
   * The margins of the atoms from `time` on. The first observation is the
   * state at time 0, and the times never go back. Of two observations at one
   * time the later one stands: a state that lasts no time is not judged.
   */
  observe(time: number, margins: ArrayLike<Margin>): void;
  /**
   * The run has ended at `time`. `forEver` says nothing can change after it,
   * so the last state stands for all time. Otherwise the run was cut there,
   * and an instant is judged only where the run covers all it reads.
   */
  finish(time: number, forEver: boolean): void;
  read(): ConstraintVerdict;
  /**
   * How many points the monitor holds. It stays within what the windows of
   * the constraint cover, however long the run.
   */
  pointCount(): number;
};

type Point = { time: number; value: Margin };

/**
 * The signal of a node with a delay: a value at each instant, held between
 * its points. It keeps the points its reader has not taken yet, oldest first.
 */
type Signal = {
  /** The signal is settled before this time, and at it once the run was cut there. */
  known: number;
  /** The value at time 0, once the node has given it. */
  first(): Margin | undefined;
  /** Adds a point where the value changes. */
  emit(time: number, value: Margin): void;
  /** The oldest point not taken yet. */
  peek(): Point | undefined;
  take(): void;
  /** How many points wait to be taken. */
  size(): number;
};

/** `kept` is false for a signal whose points nothing reads. */
const createSignal = (kept: boolean): Signal => {
  let items: Point[] = [];
  let head = 0;
  let first: Margin | undefined;
  let last: Margin | undefined;
  return {
    known: 0,
    first: () => first,
    emit(time, value) {
      if (Object.is(last, value)) {
        return;
      }
      first ??= value;
      last = value;
      if (kept) {
        items.push({ time, value });
      }
    },
    peek: () => items[head],
    take() {
      head += 1;
      if (head >= 64 && head * 2 >= items.length) {
        items = items.slice(head);
        head = 0;
      }
    },
    size: () => items.length - head,
  };
};

const pick = (aggregate: MonitorAggregate) =>
  aggregate === "min" ? Math.min : Math.max;

/** What a node of the plan is to the monitor. */
type MonitorState = {
  /** Null where the node has one value for the run. */
  signal: Signal | null;
  /**
   * Brings the node up to what its inputs have settled. `known` is how far
   * the run itself is settled, which is all an atom or a constant reads.
   */
  advance: ((known: number) => void) | null;
  bounds: () => MarginBounds;
  at: () => number | null;
  /** The points the node holds besides those of its signal. */
  held?: () => number;
};

/**
 * Builds the monitor of a plan.
 *
 * Each node with a delay computes its signal from the points of its inputs
 * and drops a point once it has read it, so the monitor keeps what the
 * windows still cover and no more. A window keeps the points that can still
 * be its least or greatest value, each better than the one behind it, so a
 * point enters once and leaves once whatever the length of the window.
 */
export const createConstraintMonitor = (
  plan: ConstraintPlan,
): ConstraintMonitor => {
  const pendingMargins = new Float64Array(plan.atomCount);
  let pendingTime: number | null = null;
  let ended = false;
  /** True once the run was cut: a signal is then settled at `known` itself. */
  let closed = false;

  const settled = (time: number, known: number): boolean =>
    closed ? time <= known : time < known;

  const states: MonitorState[] = [];
  const signalOf = (index: number): Signal => states[index]!.signal!;
  const noInstant = () => null;

  // A node that reads a signal over time takes its points. A node with one
  // value for the run reads only the value at time 0 of an input that has a
  // delay, and nothing reads the constraint's own node: those keep no points.
  const read = new Set<number>();
  for (const node of plan.nodes) {
    if (node.op === "window" || node.op === "overRun") {
      read.add(node.input);
    } else if (node.op === "not" && node.delay !== null) {
      read.add(node.input);
    } else if ((node.op === "and" || node.op === "or") && node.delay !== null) {
      for (const input of node.inputs) {
        read.add(input);
      }
    }
  }

  const stateOf = (node: MonitorNode, index: number): MonitorState => {
    const signal = node.delay === null ? null : createSignal(read.has(index));
    /** The value at time 0, once settled: what a node with a delay is for the run. */
    const atStart = (): MarginBounds => {
      const first = signal?.first();
      return first !== undefined && settled(0, signal!.known)
        ? { lo: first, hi: first }
        : openBounds;
    };

    switch (node.op) {
      case "atom":
        return {
          signal,
          advance: (known) => {
            signal!.emit(pendingTime!, pendingMargins[node.atom]!);
            signal!.known = known;
          },
          bounds: atStart,
          at: noInstant,
        };
      case "constant": {
        const value = node.value
          ? Number.POSITIVE_INFINITY
          : Number.NEGATIVE_INFINITY;
        // Settled as far as the run is, as an atom is: an instant is judged
        // where the run covers all it reads, whatever is read there.
        return {
          signal,
          advance: (known) => {
            signal!.emit(0, value);
            signal!.known = known;
          },
          bounds: atStart,
          at: noInstant,
        };
      }
      case "not": {
        const input = states[node.input]!;
        if (signal === null) {
          return {
            signal,
            advance: null,
            bounds: () => {
              const { lo, hi } = input.bounds();
              return { lo: -hi, hi: -lo };
            },
            at: input.at,
          };
        }
        const from = input.signal!;
        return {
          signal,
          advance: () => {
            for (
              let point = from.peek();
              point !== undefined;
              point = from.peek()
            ) {
              signal.emit(point.time, -point.value);
              from.take();
            }
            signal.known = from.known;
          },
          bounds: atStart,
          at: noInstant,
        };
      }
      case "and":
      case "or": {
        const aggregate = pick(node.op === "and" ? "min" : "max");
        if (signal === null) {
          const inputs = node.inputs.map((input) => states[input]!);
          return {
            signal,
            advance: null,
            bounds: () => {
              const all = inputs.map((input) => input.bounds());
              return {
                lo: aggregate(...all.map((bounds) => bounds.lo)),
                hi: aggregate(...all.map((bounds) => bounds.hi)),
              };
            },
            at: noInstant,
          };
        }
        const inputs = node.inputs.map(signalOf);
        const current = new Float64Array(inputs.length);
        return {
          signal,
          advance: () => {
            let known = Number.POSITIVE_INFINITY;
            for (const input of inputs) {
              known = Math.min(known, input.known);
            }
            for (;;) {
              let time = Number.POSITIVE_INFINITY;
              for (const input of inputs) {
                time = Math.min(time, input.peek()?.time ?? time);
              }
              if (!Number.isFinite(time) || !settled(time, known)) {
                break;
              }
              for (const [position, input] of inputs.entries()) {
                const point = input.peek();
                if (point?.time === time) {
                  current[position] = point.value;
                  input.take();
                }
              }
              signal.emit(time, aggregate(...current));
            }
            signal.known = known;
          },
          bounds: atStart,
          at: noInstant,
        };
      }
      case "window": {
        const from = signalOf(node.input);
        const beats =
          node.aggregate === "min"
            ? (value: Margin, other: Margin) => atMost(value, other)
            : (value: Margin, other: Margin) => atMost(other, value);
        /**
         * The points that can still be the value of the window, the oldest
         * first. `leaves` is when the start of the window passes the point
         * that follows it in the input, which ends what it holds.
         */
        let candidates: { value: Margin; leaves: number }[] = [];
        let front = 0;
        return {
          signal,
          advance: () => {
            const known = from.known - node.to;
            for (;;) {
              const next = from.peek();
              const nextIn =
                next === undefined
                  ? Number.POSITIVE_INFINITY
                  : Math.max(0, next.time - node.to);
              // The last point to enter outlasts the start of the window,
              // so one candidate alone never leaves.
              const nextOut =
                candidates.length - front > 1
                  ? candidates[front]!.leaves
                  : Number.POSITIVE_INFINITY;
              const time = Math.min(nextIn, nextOut);
              if (!Number.isFinite(time) || !settled(time, known)) {
                break;
              }
              for (
                let point = from.peek();
                point !== undefined &&
                Math.max(0, point.time - node.to) <= time;
                point = from.peek()
              ) {
                if (candidates.length > front) {
                  candidates.at(-1)!.leaves = Math.max(
                    0,
                    point.time - node.from,
                  );
                }
                while (
                  candidates.length > front &&
                  beats(point.value, candidates.at(-1)!.value)
                ) {
                  candidates.pop();
                }
                candidates.push({
                  value: point.value,
                  leaves: Number.POSITIVE_INFINITY,
                });
                from.take();
              }
              while (
                candidates.length - front > 1 &&
                candidates[front]!.leaves <= time
              ) {
                front += 1;
              }
              if (front >= 64 && front * 2 >= candidates.length) {
                candidates = candidates.slice(front);
                front = 0;
              }
              signal!.emit(time, candidates[front]!.value);
            }
            signal!.known = known;
          },
          bounds: atStart,
          at: noInstant,
          held: () => candidates.length - front,
        };
      }
      case "overRun": {
        const from = signalOf(node.input);
        const aggregate = pick(node.aggregate);
        const settles = node.aggregate === "min" ? failsAt : holdsAt;
        let reduced: Margin =
          node.aggregate === "min"
            ? Number.POSITIVE_INFINITY
            : Number.NEGATIVE_INFINITY;
        let settledAt: number | null = null;
        const reduce = (): void => {
          for (
            let point = from.peek();
            point !== undefined;
            point = from.peek()
          ) {
            reduced = aggregate(reduced, point.value);
            if (settledAt === null && settles(point.value)) {
              settledAt = point.time;
            }
            from.take();
          }
        };
        return {
          signal,
          advance: reduce,
          bounds: () => {
            if (ended) {
              // A run too short to settle one instant of the input says nothing.
              return from.first() === undefined
                ? openBounds
                : { lo: reduced, hi: reduced };
            }
            return node.aggregate === "min"
              ? { lo: Number.NEGATIVE_INFINITY, hi: reduced }
              : { lo: reduced, hi: Number.POSITIVE_INFINITY };
          },
          at: () => settledAt,
        };
      }
    }
  };
  for (const [index, node] of plan.nodes.entries()) {
    states.push(stateOf(node, index));
  }

  /** Gives every node the pending observation, which holds up to `known`. */
  const settle = (known: number): void => {
    for (const state of states) {
      state.advance?.(known);
    }
  };

  const root = states.at(-1)!;

  return {
    observe(time, margins) {
      if (ended) {
        throw new Error("A run takes no observation after its end");
      }
      if (pendingTime === null ? time !== 0 : time < pendingTime) {
        throw new Error(
          "Observations start with the state at time 0 and come in time order",
        );
      }
      if (pendingTime !== null && pendingTime < time) {
        settle(time);
      }
      for (let atom = 0; atom < pendingMargins.length; atom += 1) {
        const margin = margins[atom];
        if (margin === undefined || Number.isNaN(margin)) {
          throw new Error("A comparison has a margin at every observation");
        }
        pendingMargins[atom] = margin;
      }
      pendingTime = time;
    },
    finish(time, forEver) {
      if (ended) {
        return;
      }
      if (pendingTime === null || time < pendingTime) {
        throw new Error("A run ends at or after its last observation");
      }
      ended = true;
      closed = !forEver;
      settle(forEver ? Number.POSITIVE_INFINITY : time);
    },
    read() {
      const margin = root.bounds();
      const holds = verdictOf(margin);
      return { holds, margin, at: holds === null ? null : root.at() };
    },
    pointCount() {
      let count = 0;
      for (const { signal, held } of states) {
        count += (held?.() ?? 0) + (signal?.size() ?? 0);
      }
      return count;
    },
  };
};
