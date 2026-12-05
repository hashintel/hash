import { describe, expect, it } from "vitest";

import { mostTicks, tickDistances, tickSpacing } from "./tick-distances";

/** What the circle at the end of an inhibitor arc covers. */
const coveredEnd = 12;

describe("the marks across an inhibitor arc", () => {
  it("sit a spacing apart, clear of the start and of the covered end", () => {
    const distances = tickDistances(100, coveredEnd);

    expect(distances).toEqual([13, 26, 39, 52, 65]);
    expect(distances.at(-1)).toBeLessThanOrEqual(
      100 - coveredEnd - tickSpacing,
    );
  });

  it.each([0, 30, 2 * tickSpacing + coveredEnd])(
    "are none on a path %s long, which has no room for one",
    (pathLength) => {
      expect(tickDistances(pathLength, coveredEnd)).toEqual([]);
    },
  );

  it.each([Number.NaN, Number.POSITIVE_INFINITY])(
    "are none on a path with a length of %s",
    (pathLength) => {
      expect(tickDistances(pathLength, coveredEnd)).toEqual([]);
    },
  );

  it("keep their spacing up to the most marks an arc carries", () => {
    const pathLength =
      (mostTicks - 1) * tickSpacing + coveredEnd + 2 * tickSpacing;
    const distances = tickDistances(pathLength, coveredEnd);

    expect(distances).toHaveLength(mostTicks);
    expect((distances[1] ?? 0) - (distances[0] ?? 0)).toBe(tickSpacing);
  });

  it.each([100_000, 5_000_000, 1e12])(
    "are no more than the most on a path %s long, and further apart",
    (pathLength) => {
      const distances = tickDistances(pathLength, coveredEnd);
      const spacing = (distances[1] ?? 0) - (distances[0] ?? 0);

      expect(distances.length).toBeLessThanOrEqual(mostTicks);
      expect(distances.length).toBeGreaterThanOrEqual(mostTicks - 1);
      expect(spacing).toBeGreaterThan(tickSpacing);
      expect(distances[0]).toBe(tickSpacing);
      // Evenly spaced to the end, and clear of what covers it.
      expect((distances.at(-1) ?? 0) - (distances.at(-2) ?? 0)).toBeCloseTo(
        spacing,
        2,
      );
      expect(distances.at(-1)).toBeLessThanOrEqual(
        pathLength - coveredEnd - tickSpacing + 1e-6 * pathLength,
      );
    },
  );
});
