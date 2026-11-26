import { describe, expect, it } from "vitest";

import {
  modelTimeOfMilliseconds,
  secondsPerTimeUnit,
  timeUnitNames,
  timeUnitOf,
  timeUnits,
  withTimeUnitSymbol,
} from "./time-unit";

describe("timeUnitOf", () => {
  it("reads a document that names no unit as one in seconds", () => {
    expect(timeUnitOf({})).toBe("second");
  });

  it("reads the unit a document names", () => {
    expect(timeUnitOf({ timeUnit: "day" })).toBe("day");
  });
});

describe("secondsPerTimeUnit", () => {
  it("gives every unit a length and a name", () => {
    for (const timeUnit of timeUnits) {
      expect(secondsPerTimeUnit[timeUnit]).toBeGreaterThan(0);
      expect(timeUnitNames[timeUnit].symbol).not.toBe("");
      expect(timeUnitNames[timeUnit].title.toLowerCase()).toBe(
        timeUnitNames[timeUnit].plural,
      );
    }
  });

  it("lists the units from the shortest to the longest", () => {
    const lengths = timeUnits.map((timeUnit) => secondsPerTimeUnit[timeUnit]);
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  });

  it("takes a year as 365.25 days and a month as a twelfth of it", () => {
    expect(secondsPerTimeUnit.year / secondsPerTimeUnit.day).toBe(365.25);
    expect(secondsPerTimeUnit.month * 12).toBe(secondsPerTimeUnit.year);
  });
});

describe("modelTimeOfMilliseconds", () => {
  it("counts a wall-clock second as one unit of a document in seconds", () => {
    expect(modelTimeOfMilliseconds(1_000, "second")).toBe(1);
  });

  it("counts a wall-clock hour as a twenty-fourth of a unit of a document in days", () => {
    expect(modelTimeOfMilliseconds(3_600_000, "day")).toBeCloseTo(1 / 24, 12);
  });
});

describe("withTimeUnitSymbol", () => {
  it("writes the unit's symbol after the number", () => {
    expect(withTimeUnitSymbol("12.500", "day")).toBe("12.500 d");
  });
});
