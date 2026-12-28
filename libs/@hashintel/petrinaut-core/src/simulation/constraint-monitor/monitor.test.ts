import { describe, expect, it } from "vitest";

import {
  judgeSignals,
  signalOfObservations,
} from "./judge-signals.test-helpers";
import { atMost, marginOf, verdictOf } from "./margin";
import { createConstraintMonitor } from "./monitor";
import { planConstraint, type ConstraintPlan } from "./plan";

import type { ConstraintNode } from "../../expression";
import type { ConstraintVerdict, Margin } from "../constraint-results";

const atom = (index = 0): ConstraintNode => ({ kind: "atom", atom: index });
const always = (
  operand: ConstraintNode,
  window: { from: number; to: number } | null = null,
): ConstraintNode => ({ kind: "always", window, operand });
const eventually = (
  operand: ConstraintNode,
  window: { from: number; to: number } | null = null,
): ConstraintNode => ({ kind: "eventually", window, operand });
const not = (operand: ConstraintNode): ConstraintNode => ({
  kind: "not",
  operand,
});

const planOf = (formula: ConstraintNode): ConstraintPlan => {
  const planned = planConstraint(formula);
  if (!planned.ok) {
    throw new Error(planned.reason);
  }
  return planned.plan;
};

type Observation = readonly [time: number, margins: readonly Margin[]];

/** The verdict of a formula on a run: cut at `end`, or with its last state for ever. */
const judge = (
  formula: ConstraintNode,
  observations: readonly Observation[],
  end: number | "for ever",
): ConstraintVerdict => {
  const monitor = createConstraintMonitor(planOf(formula));
  for (const [time, margins] of observations) {
    monitor.observe(time, margins);
  }
  monitor.finish(
    end === "for ever" ? observations.at(-1)![0] : end,
    end === "for ever",
  );
  return monitor.read();
};

describe("planConstraint", () => {
  it("plans a condition on one instant as ALWAYS of it", () => {
    expect(planOf({ kind: "and", operands: [atom(0), not(atom(1))] })).toEqual(
      planOf(always({ kind: "and", operands: [atom(0), not(atom(1))] })),
    );
  });

  it("plans a window the constraint reads at the start of the run as one value", () => {
    const overRun = { op: "overRun", aggregate: "max", input: 0, delay: null };
    expect(planOf(eventually(atom(), { from: 1, to: 3 })).nodes).toEqual([
      { op: "atom", atom: 0, delay: 0 },
      { ...overRun, from: 1, to: 3 },
    ]);
    expect(planOf(eventually(atom())).nodes[1]).toEqual({
      ...overRun,
      from: 0,
      to: Number.POSITIVE_INFINITY,
    });
    // Under `not`, `and` and `or` it is still read at the start alone.
    expect(
      planOf({
        kind: "or",
        operands: [atom(1), not(always(atom(), { from: 0, to: 2 }))],
      }).nodes.map((node) => [node.op, node.delay]),
    ).toEqual([
      ["atom", 0],
      ["atom", 0],
      ["overRun", null],
      ["not", null],
      ["or", null],
    ]);
  });

  it("plans a window inside another function of a run as a signal", () => {
    expect(
      planOf(always(eventually(atom(), { from: 1, to: 3 }))).nodes[1],
    ).toEqual({
      op: "window",
      aggregate: "max",
      from: 1,
      to: 3,
      input: 0,
      delay: 3,
    });
  });

  it("adds up the delays of windows inside windows", () => {
    const { nodes } = planOf(
      always(
        eventually(always(atom(), { from: 0, to: 2 }), { from: 1, to: 5 }),
      ),
    );
    expect(nodes.map((node) => node.delay)).toEqual([0, 2, 7, null]);
  });

  it("refuses a whole-run function inside another function of a run", () => {
    expect(planConstraint(always(eventually(atom())))).toEqual({
      ok: false,
      reason:
        "An ALWAYS or an EVENTUALLY with no window reads to the end of the run, so it cannot be inside another one.",
    });
    expect(
      planConstraint(eventually(always(atom()), { from: 0, to: 4 })).ok,
    ).toBe(false);
  });

  it("refuses a window that does not run forward from 0 or later", () => {
    for (const window of [
      { from: -1, to: 2 },
      { from: 3, to: 2 },
      { from: 0, to: Number.POSITIVE_INFINITY },
      { from: Number.NaN, to: 2 },
    ]) {
      expect(planConstraint(always(atom(), window)).ok).toBe(false);
    }
  });
});

describe("createConstraintMonitor", () => {
  it("fails an ALWAYS at the first instant its condition fails", () => {
    const monitor = createConstraintMonitor(planOf(always(atom())));
    monitor.observe(0, [3]);
    monitor.observe(2, [1]);
    expect(monitor.read()).toEqual({
      holds: null,
      margin: { lo: Number.NEGATIVE_INFINITY, hi: 3 },
      at: null,
    });
    monitor.observe(5, [-2]);
    monitor.observe(6, [4]);
    // Settled before the run ends: nothing later can make it hold again.
    expect(monitor.read()).toEqual({
      holds: false,
      margin: { lo: Number.NEGATIVE_INFINITY, hi: -2 },
      at: 5,
    });
    monitor.finish(9, false);
    expect(monitor.read()).toEqual({
      holds: false,
      margin: { lo: -2, hi: -2 },
      at: 5,
    });
  });

  it("holds an ALWAYS only once the run has ended", () => {
    const observations: Observation[] = [
      [0, [3]],
      [4, [1]],
    ];
    expect(judge(always(atom()), observations, 10)).toEqual({
      holds: true,
      margin: { lo: 1, hi: 1 },
      at: null,
    });
  });

  it("holds an EVENTUALLY at the first instant its condition holds", () => {
    const monitor = createConstraintMonitor(planOf(eventually(atom())));
    monitor.observe(0, [-3]);
    monitor.observe(2, [-1]);
    monitor.observe(7, [2]);
    monitor.observe(8, [-5]);
    expect(monitor.read()).toMatchObject({ holds: true, at: 7 });
    monitor.finish(8, true);
    expect(monitor.read()).toEqual({
      holds: true,
      margin: { lo: 2, hi: 2 },
      at: 7,
    });
  });

  it("gives the instant a negated ALWAYS is settled at", () => {
    expect(
      judge(
        not(always(atom())),
        [
          [0, [1]],
          [3, [-1]],
        ],
        "for ever",
      ),
    ).toEqual({ holds: true, margin: { lo: 1, hi: 1 }, at: 3 });
  });

  it("decides a margin of zero by the zero the comparison gives", () => {
    const observations = (zero: Margin): Observation[] => [
      [0, [2]],
      [1, [zero]],
    ];
    // `a <= b` where the two are equal, and `a < b` there.
    const inclusive = judge(
      always(atom()),
      observations(marginOf(0, true)),
      "for ever",
    );
    const strict = judge(
      always(atom()),
      observations(marginOf(0, false)),
      "for ever",
    );
    expect(inclusive.holds).toBe(true);
    expect(strict.holds).toBe(false);
    expect(strict.at).toBe(1);
    // Negated, each is the other: `not (a <= b)` is `a > b`.
    expect(
      judge(
        eventually(not(atom())),
        observations(marginOf(0, true)),
        "for ever",
      ).holds,
    ).toBe(false);
    expect(
      judge(
        eventually(not(atom())),
        observations(marginOf(0, false)),
        "for ever",
      ).holds,
    ).toBe(true);
  });

  it("does not judge a state that lasts no time", () => {
    expect(
      judge(
        always(atom()),
        [
          [0, [2]],
          [3, [-4]],
          [3, [1]],
        ],
        "for ever",
      ).holds,
    ).toBe(true);
  });

  it("reads a window from each instant of the run", () => {
    // Above zero on [0, 2) and [6, 8), below elsewhere.
    const observations: Observation[] = [
      [0, [1]],
      [2, [-1]],
      [6, [1]],
      [8, [-1]],
    ];
    // Within 4 of every instant up to 4 it is above zero again.
    expect(
      judge(
        always(eventually(atom(), { from: 0, to: 4 }), { from: 0, to: 4 }),
        observations,
        "for ever",
      ).holds,
    ).toBe(true);
    // Within 3 it is not: from 2 up to 3, the 3 that follow stay below zero.
    expect(
      judge(
        always(eventually(atom(), { from: 0, to: 3 }), { from: 0, to: 4 }),
        observations,
        "for ever",
      ).holds,
    ).toBe(false);
    // An instant between two observations is judged too: just after 2 the
    // next 3.5 stay below zero, and no observation falls there.
    expect(
      judge(
        always(eventually(atom(), { from: 0, to: 3.5 })),
        observations.slice(0, 3),
        "for ever",
      ),
    ).toMatchObject({ holds: false, at: 2 });
  });

  it("settles a window at the start of the run at the first instant that decides it", () => {
    // Below zero until 4, above from then on.
    const eventuallySoon = createConstraintMonitor(
      planOf(eventually(atom(), { from: 0, to: 10 })),
    );
    eventuallySoon.observe(0, [-2]);
    eventuallySoon.observe(4, [3]);
    expect(eventuallySoon.read().holds).toBe(null);
    eventuallySoon.observe(6, [5]);
    expect(eventuallySoon.read()).toEqual({
      holds: true,
      margin: { lo: 3, hi: Number.POSITIVE_INFINITY },
      at: 4,
    });
    // Past the window the margin is the greatest one inside it.
    eventuallySoon.observe(10, [1]);
    eventuallySoon.observe(12, [9]);
    expect(eventuallySoon.read()).toEqual({
      holds: true,
      margin: { lo: 5, hi: 5 },
      at: 4,
    });

    // Above zero but from 15 to 20. The run is cut at 50, inside the window.
    const alwaysLong = createConstraintMonitor(
      planOf(always(atom(), { from: 0, to: 100 })),
    );
    alwaysLong.observe(0, [2]);
    alwaysLong.observe(15, [-1]);
    alwaysLong.observe(20, [2]);
    expect(alwaysLong.read()).toMatchObject({ holds: false, at: 15 });
    alwaysLong.finish(50, false);
    expect(alwaysLong.read()).toEqual({
      holds: false,
      margin: { lo: Number.NEGATIVE_INFINITY, hi: -1 },
      at: 15,
    });
  });

  it("reads a window at the start of the run between its two bounds", () => {
    const formula = always(atom(), { from: 10, to: 40 });
    // Below zero before the window and after it, above zero inside.
    expect(
      judge(
        formula,
        [
          [0, [-1]],
          [5, [2]],
          [20, [1]],
          [40.5, [-3]],
        ],
        60,
      ),
    ).toEqual({ holds: true, margin: { lo: 1, hi: 1 }, at: null });
    // What it holds when the window starts counts, at that instant.
    expect(
      judge(
        formula,
        [
          [0, [-1]],
          [12, [2]],
        ],
        60,
      ),
    ).toEqual({ holds: false, margin: { lo: -1, hi: -1 }, at: 10 });
    // Both bounds are read: a change at the very end of the window counts.
    expect(
      judge(
        formula,
        [
          [0, [1]],
          [40, [-2]],
        ],
        60,
      ),
    ).toMatchObject({ holds: false, at: 40 });
    // A run that can go no further before the window starts: its last state stands.
    expect(judge(formula, [[0, [1]]], "for ever")).toEqual({
      holds: true,
      margin: { lo: 1, hi: 1 },
      at: null,
    });
  });

  it("judges a cut run only as far as the run covers what is read", () => {
    const observations: Observation[] = [
      [0, [-1]],
      [3, [1]],
    ];
    // Cut at 1, before the window from 2 to 6 starts: the run says nothing.
    expect(
      judge(
        eventually(atom(), { from: 2, to: 6 }),
        observations.slice(0, 1),
        1,
      ),
    ).toEqual({
      holds: null,
      margin: {
        lo: Number.NEGATIVE_INFINITY,
        hi: Number.POSITIVE_INFINITY,
      },
      at: null,
    });
    // Cut at 5, inside the window: what the run covers decides an EVENTUALLY
    // that holds there, and leaves an ALWAYS that has not failed open.
    expect(
      judge(eventually(atom(), { from: 2, to: 6 }), observations, 5),
    ).toEqual({
      holds: true,
      margin: { lo: 1, hi: Number.POSITIVE_INFINITY },
      at: 3,
    });
    expect(judge(always(atom(), { from: 4, to: 6 }), observations, 5)).toEqual({
      holds: null,
      margin: { lo: Number.NEGATIVE_INFINITY, hi: 1 },
      at: null,
    });
    // Cut at 6 the window is covered, as it is by a last state that stands for ever.
    expect(
      judge(always(atom(), { from: 4, to: 6 }), observations, 6).holds,
    ).toBe(true);
    expect(
      judge(always(atom(), { from: 4, to: 6 }), observations, "for ever").holds,
    ).toBe(true);
    // A window inside an ALWAYS over the run is read where the run covers it whole.
    expect(
      judge(
        always(eventually(atom(), { from: 0, to: 2 })),
        [
          [0, [1]],
          [1, [-1]],
        ],
        2.5,
      ).holds,
    ).toBe(true);
  });

  it("keeps bounds on both sides of a formula over several whole-run parts", () => {
    const formula: ConstraintNode = {
      kind: "and",
      operands: [always(atom(0)), eventually(atom(1))],
    };
    const monitor = createConstraintMonitor(planOf(formula));
    monitor.observe(0, [2, -3]);
    monitor.observe(1, [1, 4]);
    monitor.observe(2, [1, -1]);
    expect(monitor.read()).toEqual({
      holds: null,
      margin: { lo: Number.NEGATIVE_INFINITY, hi: 1 },
      at: null,
    });
    monitor.finish(2, true);
    expect(monitor.read()).toEqual({
      holds: true,
      margin: { lo: 1, hi: 1 },
      at: null,
    });
  });

  it("takes observations in time order, from 0, until the end", () => {
    const monitor = createConstraintMonitor(planOf(always(atom())));
    expect(() => monitor.observe(1, [1])).toThrow(/time 0/u);
    monitor.observe(0, [1]);
    monitor.observe(2, [1]);
    expect(() => monitor.observe(1, [1])).toThrow(/time order/u);
    expect(() => monitor.observe(3, [Number.NaN])).toThrow(/a margin/u);
    expect(() => monitor.observe(3, [])).toThrow(/a margin/u);
    expect(() => monitor.finish(1, false)).toThrow(/last observation/u);
    monitor.finish(2, false);
    expect(() => monitor.observe(3, [1])).toThrow(/after its end/u);
  });

  it("keeps no more than the windows cover over a long run", () => {
    const monitor = createConstraintMonitor(
      planOf(always(eventually(atom(), { from: 0, to: 5 }))),
    );
    let most = 0;
    for (let step = 0; step < 100_000; step += 1) {
      monitor.observe(step / 4, [(step % 7) - 3]);
      most = Math.max(most, monitor.pointCount());
    }
    monitor.finish(25_000, false);
    expect(monitor.read().holds).toBe(true);
    // A window of 5 covers 21 observations, and a point leaves once read.
    expect(most).toBeLessThanOrEqual(24);
  });
});

describe("the monitor against the definition", () => {
  let seed = 20261215;
  const random = (): number => {
    // Exact: the product stays below 2^53.
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const whole = (low: number, high: number): number =>
    low + Math.floor(random() * (high - low + 1));

  /**
   * Lengths of two kinds. On a grid of halves, times and bounds meet often:
   * a change at the very start or end of a window, two inputs changing at
   * once. As full doubles they almost never meet, and a time moved by a
   * bound is not exact.
   */
  const lengths = (onGrid: boolean) => ({
    gap: (): number =>
      onGrid ? whole(1, 8) / 2 : -Math.log(1 - random()) * 2 + 1e-9,
    bound: (most: number): number =>
      onGrid ? whole(0, most * 2) / 2 : random() * most,
  });

  const randomPart = (
    depth: number,
    bound: (most: number) => number,
  ): ConstraintNode => {
    const roll = random();
    if (depth === 0 || roll < 0.2) {
      return atom(whole(0, 1));
    }
    if (roll < 0.25) {
      return { kind: "constant", value: random() < 0.5 };
    }
    if (roll < 0.35) {
      return not(randomPart(depth - 1, bound));
    }
    if (roll < 0.5) {
      return {
        kind: random() < 0.5 ? "and" : "or",
        operands: Array.from({ length: whole(2, 3) }, () =>
          randomPart(depth - 1, bound),
        ),
      };
    }
    const from = bound(4);
    return {
      kind: random() < 0.5 ? "always" : "eventually",
      window: { from, to: from + bound(5) },
      operand: randomPart(depth - 1, bound),
    };
  };

  const randomFormula = (bound: (most: number) => number): ConstraintNode => {
    const overRun = (): ConstraintNode => ({
      kind: random() < 0.5 ? "always" : "eventually",
      window: null,
      operand: randomPart(2, bound),
    });
    const roll = random();
    if (roll < 0.35) {
      return randomPart(3, bound);
    }
    if (roll < 0.75) {
      return overRun();
    }
    if (roll < 0.85) {
      return not(overRun());
    }
    return {
      kind: random() < 0.5 ? "and" : "or",
      operands: [overRun(), randomPart(2, bound), overRun()],
    };
  };

  /** Whole numbers, so that zero comes up: atom 0 holds at zero and atom 1 does not. */
  const randomMargins = (): Margin[] => [
    marginOf(whole(-3, 3), true),
    marginOf(whole(-3, 3), false),
  ];

  const randomObservations = (gap: () => number): Observation[] => {
    const observations: Observation[] = [[0, randomMargins()]];
    let time = 0;
    const count = whole(1, 14);
    for (let index = 0; index < count; index += 1) {
      // Now and then a second observation at one time, or one that changes nothing.
      time += random() < 0.15 ? 0 : gap();
      observations.push([
        time,
        random() < 0.15 ? observations.at(-1)![1] : randomMargins(),
      ]);
    }
    return observations;
  };

  it("gives what the definition gives on 6,000 random runs", () => {
    const counts = {
      cut: 0,
      forEver: 0,
      open: 0,
      early: 0,
      zero: 0,
      settled: 0,
    };
    for (let round = 0; round < 6000; round += 1) {
      const { gap, bound } = lengths(round % 2 === 0);
      const plan = planOf(randomFormula(bound));
      const observations = randomObservations(gap);
      const lastTime = observations.at(-1)![0];
      const forEver = random() < 0.4;
      // A cut run ends at its last observation or some time after it.
      const endTime =
        forEver || random() < 0.3 ? lastTime : lastTime + bound(8);
      const expected = judgeSignals(
        plan,
        [0, 1].map((index) =>
          signalOfObservations(
            observations.map(([time, margins]) => [time, margins[index]!]),
          ),
        ),
        forEver ? Number.POSITIVE_INFINITY : endTime,
      );

      const monitor = createConstraintMonitor(plan);
      let previous = {
        lo: Number.NEGATIVE_INFINITY,
        hi: Number.POSITIVE_INFINITY,
      };
      let early = false;
      /** What the monitor read when it first said the run had settled it. */
      let settled: ConstraintVerdict | null = null;
      for (const [time, margins] of observations) {
        monitor.observe(time, margins);
        const verdict = monitor.read();
        const { margin, holds } = verdict;
        const label = `round ${round} at ${time}`;
        // Once settled, it stays settled.
        expect(monitor.isSettled() || settled === null, label).toBe(true);
        if (monitor.isSettled()) {
          settled ??= verdict;
        }
        // While the run goes the bounds hold the value and only narrow.
        expect(atMost(margin.lo, expected.lo), label).toBe(true);
        expect(atMost(expected.hi, margin.hi), label).toBe(true);
        expect(atMost(previous.lo, margin.lo), label).toBe(true);
        expect(atMost(margin.hi, previous.hi), label).toBe(true);
        previous = margin;
        early ||= holds !== null;
      }
      monitor.finish(endTime, forEver);
      const final = monitor.read();
      const label = `round ${round} at the end`;
      expect(Object.is(final.margin.lo, expected.lo), label).toBe(true);
      expect(Object.is(final.margin.hi, expected.hi), label).toBe(true);
      expect(final.holds, label).toBe(verdictOf(expected));
      // Nothing the run did after it was settled changed the verdict.
      if (settled !== null) {
        expect(final, label).toEqual(settled);
      }

      counts[forEver ? "forEver" : "cut"] += 1;
      counts.open += final.holds === null ? 1 : 0;
      counts.early += early ? 1 : 0;
      counts.zero += expected.lo === 0 && expected.hi === 0 ? 1 : 0;
      counts.settled += settled === null ? 0 : 1;
    }
    // The runs cover each way a run ends and each kind of answer.
    expect(counts.cut).toBeGreaterThan(2000);
    expect(counts.forEver).toBeGreaterThan(2000);
    expect(counts.open).toBeGreaterThan(100);
    expect(counts.early).toBeGreaterThan(1000);
    expect(counts.zero).toBeGreaterThan(300);
    expect(counts.settled).toBeGreaterThan(500);
  });
});
