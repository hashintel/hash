import { describe, expect, it } from "vitest";

import {
  formatTimeWithUnit,
  parameterUnitSuffix,
  timeUnitLabels,
  convertTime,
  playbackTimeScale,
} from "./time-unit-context";

describe("time unit labels", () => {
  it("spells the unit out in each form", () => {
    expect(timeUnitLabels("week")).toEqual({
      singular: "week",
      plural: "weeks",
      per: "per week",
      short: "wk",
    });
    expect(timeUnitLabels("hour").short).toBe("h");
  });

  it("gives a parameter the suffix its measure calls for", () => {
    expect(parameterUnitSuffix("time", "week")).toBe("weeks");
    expect(parameterUnitSuffix("rate", "week")).toBe("per week");
    expect(parameterUnitSuffix("none", "week")).toBeNull();
  });

  it("formats an axis value with the short unit", () => {
    expect(formatTimeWithUnit(12, "week")).toBe("12 wk");
    expect(formatTimeWithUnit("1.500", "second")).toBe("1.500 s");
  });
});

describe("playback mapping", () => {
  it("converts durations between units", () => {
    expect(convertTime(2, "week", "day")).toBe(14);
    expect(convertTime(1, "year", "month")).toBeCloseTo(12, 10);
  });

  it("turns '1 second = N unit' into model units per second at 1x", () => {
    expect(playbackTimeScale({ amount: 1, unit: "week" }, "week")).toBe(1);
    expect(playbackTimeScale({ amount: 2, unit: "week" }, "day")).toBe(14);
    expect(playbackTimeScale({ amount: 1, unit: "day" }, "week")).toBeCloseTo(
      1 / 7,
      10,
    );
  });
});
