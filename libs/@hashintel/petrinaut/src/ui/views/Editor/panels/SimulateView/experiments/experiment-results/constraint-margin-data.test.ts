import { describe, expect, it } from "vitest";

import {
  fakeConstrainedStudyInput,
  fakeConstrainedStudyTrials,
} from "../study-fixtures";
import { signedRuns } from "./constraint-margin-chart";
import {
  constraintMarginHistory,
  formatMargin,
  marginRange,
  toConstraintMarginData,
} from "./constraint-margin-data";

describe("constraintMarginHistory", () => {
  const history = constraintMarginHistory(
    fakeConstrainedStudyInput,
    fakeConstrainedStudyTrials.trials,
  );

  it("lists every constraint in the manifest's order", () => {
    expect(history.series.map((series) => series.constraintId)).toEqual([
      "rate-cap",
      "stock-cap",
    ]);
    expect(history.series[0]!.space).toBe("parameters");
    expect(history.series[1]!.space).toBe("state");
    expect(history.series.every((series) => series.measured)).toBe(true);
  });

  it("takes an input rule's slack from every trial, pruned draws included", () => {
    const [rateCap] = history.series;
    expect(rateCap!.margins.every((margin) => margin !== null)).toBe(true);
    const pruned = fakeConstrainedStudyTrials.trials
      .map((trial, index) => ({ trial, index }))
      .filter(({ trial }) => trial.constraints?.infeasible !== undefined);
    expect(pruned.length).toBeGreaterThan(0);
    for (const { index } of pruned) {
      expect(rateCap!.margins[index]!).toBeLessThan(0);
    }
  });

  it("reads a metric constraint's margin off the trial in the compared quantity's units, with its pass rate beside it and a gap where nothing ran", () => {
    const [, stockCap] = history.series;
    const trials = fakeConstrainedStudyTrials.trials;
    trials.forEach((trial, index) => {
      const result = trial.constraints?.state[0];
      if (trial.state !== "complete" || result === undefined) {
        expect(stockCap!.margins[index]).toBeNull();
        expect(stockCap!.passRates[index]).toBeNull();
        return;
      }
      expect(stockCap!.passRates[index]).toBeCloseTo(
        (result.runsPassed / result.runsTotal) * 100,
      );
      expect(stockCap!.margins[index]).toBe(result.margin);
    });
  });

  it("leaves a metric constraint unmeasured when no trial reported a margin for it", () => {
    const withoutMargins = constraintMarginHistory(
      fakeConstrainedStudyInput,
      fakeConstrainedStudyTrials.trials.map((trial) =>
        trial.constraints === undefined
          ? trial
          : {
              ...trial,
              constraints: {
                ...trial.constraints,
                state: trial.constraints.state.map(
                  ({ margin: _margin, ...rest }) => rest,
                ),
              },
            },
      ),
    );
    const [, stockCap] = withoutMargins.series;
    expect(stockCap!.measured).toBe(false);
    expect(stockCap!.margins.every((margin) => margin === null)).toBe(true);
    expect(stockCap!.passRates.some((rate) => rate !== null)).toBe(true);
  });

  it("hands uPlot the trials and the picked series' margins", () => {
    const data = toConstraintMarginData(history, history.series[1]!);
    expect(data[0]).toEqual(history.steps);
    expect(data[1]).toEqual(history.series[1]!.margins);
    expect(toConstraintMarginData(history, null)[1]).toEqual(
      history.steps.map(() => null),
    );
  });
});

describe("formatMargin", () => {
  it("prints the signed distance in the constraint's own units: 90 tokens under a cap of 100 is +10, 110 is −10", () => {
    expect(formatMargin(10)).toBe("+10");
    expect(formatMargin(-10)).toBe("−10");
    expect(formatMargin(0)).toBe("0");
    expect(formatMargin(0.35)).toBe("+0.35");
    expect(formatMargin(-11.666)).toBe("−11.67");
    expect(formatMargin(1 / 3)).toBe("+0.3333");
  });
});

describe("marginRange", () => {
  it("widens the margins' extent by a tenth and always holds the zero line", () => {
    const positive = marginRange([2, 4, 6]);
    expect(positive[0]).toBeCloseTo(-0.6);
    expect(positive[1]).toBeCloseTo(6.6);
    const negative = marginRange([-3, -1]);
    expect(negative[0]).toBeCloseTo(-3.3);
    expect(negative[1]).toBeCloseTo(0.3);
    expect(marginRange([null, null])).toEqual([-1, 1]);
  });
});

describe("signedRuns", () => {
  it("splits the line at each zero crossing and restarts after a gap", () => {
    const runs = signedRuns([
      { x: 1, y: 2 },
      { x: 2, y: -2 },
      { x: 3, y: -1 },
      null,
      { x: 5, y: 3 },
    ]);
    expect(runs.map((run) => run.safe)).toEqual([true, false, true]);
    expect(runs[0]!.points).toEqual([
      { x: 1, y: 2 },
      { x: 1.5, y: 0 },
    ]);
    expect(runs[1]!.points).toEqual([
      { x: 1.5, y: 0 },
      { x: 2, y: -2 },
      { x: 3, y: -1 },
    ]);
    expect(runs[2]!.points).toEqual([{ x: 5, y: 3 }]);
  });
});
