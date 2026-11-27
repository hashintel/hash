import { describe, expect, it } from "vitest";

import {
  describeRunPosition,
  formatRunPosition,
  labelRunPosition,
} from "./run-position";

describe("formatRunPosition", () => {
  it("prints a time to three decimals", () => {
    expect(formatRunPosition("time", 1.23456)).toBe("1.235");
    expect(formatRunPosition("time", 0)).toBe("0.000");
  });

  it("prints the step a position has reached", () => {
    expect(formatRunPosition("steps", 0)).toBe("0");
    expect(formatRunPosition("steps", 2.7)).toBe("2");
    expect(formatRunPosition("steps", 3)).toBe("3");
    // Three steps, a rounding short.
    expect(formatRunPosition("steps", 0.1 * 30 - 4e-16)).toBe("3");
  });
});

describe("labelRunPosition", () => {
  it("writes the symbol of the document's time unit after a time", () => {
    expect(labelRunPosition("time", 1.5, "second")).toBe("1.500 s");
    expect(labelRunPosition("time", 1.5, "day")).toBe("1.500 d");
  });

  it("writes the step alone, whatever the unit", () => {
    expect(labelRunPosition("steps", 4.2, "day")).toBe("4");
  });
});

describe("describeRunPosition", () => {
  it("names the unit", () => {
    expect(describeRunPosition("time", 1.5, "second")).toBe("1.500 seconds");
    expect(describeRunPosition("time", 1.5, "week")).toBe("1.500 weeks");
    expect(describeRunPosition("steps", 4.2, "week")).toBe("step 4");
  });
});
