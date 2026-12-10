import { describe, expect, it } from "vitest";

import { countSeverities, describeSeverityCounts } from "./severity-counts";

describe("countSeverities", () => {
  it("counts each severity of a list", () => {
    expect(countSeverities(["info", "error", "info"])).toEqual({
      error: 1,
      warning: 0,
      info: 2,
    });
  });
});

describe("describeSeverityCounts", () => {
  it("says each severity the list holds, errors first", () => {
    expect(describeSeverityCounts({ error: 1, warning: 2, info: 3 })).toBe(
      "1 error, 2 warnings, 3 notes",
    );
  });

  it("leaves out a severity the list does not hold", () => {
    expect(describeSeverityCounts({ error: 0, warning: 0, info: 1 })).toBe(
      "1 note",
    );
  });
});
