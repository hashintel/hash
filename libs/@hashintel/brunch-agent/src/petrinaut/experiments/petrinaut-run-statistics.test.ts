import { describe, expect, test } from "vitest";

import {
  axisValueAt,
  meanFromBins,
  percentileFromBins,
} from "./petrinaut-run-statistics";

import type { ParameterAxis } from "./experiment-run-source";

describe("meanFromBins", () => {
  test("weighs each value by its frequency", () => {
    expect(
      meanFromBins([
        [1, 1],
        [4, 3],
      ]),
    ).toBe(3.25);
  });

  test("has no mean without samples", () => {
    expect(meanFromBins([])).toBeNull();
    expect(meanFromBins([[2, 0]])).toBeNull();
  });
});

describe("percentileFromBins", () => {
  test("is the first bin whose cumulative count reaches the target", () => {
    const bins = [
      [1, 2],
      [2, 3],
      [3, 5],
    ] as const;
    expect(percentileFromBins(bins, 0.1)).toBe(1);
    expect(percentileFromBins(bins, 0.5)).toBe(2);
    expect(percentileFromBins(bins, 0.9)).toBe(3);
  });

  test("a target of zero is met by the first bin, even an empty one", () => {
    expect(
      percentileFromBins(
        [
          [1, 0],
          [2, 4],
        ],
        0,
      ),
    ).toBe(1);
  });

  test("is the last bin when the cumulative count falls short of the target", () => {
    // A target past the total, as a fraction a rounding step over one gives.
    expect(
      percentileFromBins(
        [
          [1, 1],
          [2, 1],
        ],
        1.0000000000000002,
      ),
    ).toBe(2);
  });

  test("has no percentile without samples", () => {
    expect(percentileFromBins([], 0.5)).toBeNull();
    expect(percentileFromBins([[2, 0]], 0.5)).toBeNull();
  });
});

describe("axisValueAt", () => {
  const axis = (fields: Partial<ParameterAxis>): ParameterAxis => ({
    identifier: "rate",
    min: 0,
    max: 1,
    stepCount: 10,
    integer: false,
    ...fields,
  });

  test("strips the float artefact a step leaves", () => {
    // 0 + (0.3 * 1) / 3 is 0.09999999999999999 before it is normalised.
    expect(axisValueAt(axis({ max: 0.3, stepCount: 3 }), 1)).toBe(0.1);
  });

  test("rounds an integer parameter's value", () => {
    expect(axisValueAt(axis({ max: 10, stepCount: 4, integer: true }), 1)).toBe(
      3,
    );
  });

  test("clamps the position to the axis", () => {
    expect(axisValueAt(axis({}), -2)).toBe(0);
    expect(axisValueAt(axis({}), 12)).toBe(1);
  });
});
