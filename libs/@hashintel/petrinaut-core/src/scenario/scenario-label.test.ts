import { describe, expect, it } from "vitest";

import { scenarioLabel } from "./scenario-label";

describe("scenarioLabel", () => {
  it("is the name of a scenario that has one", () => {
    expect(scenarioLabel({ id: "SeasonalFlu", name: "Seasonal flu" })).toBe(
      "Seasonal flu",
    );
  });

  it("is the id of a scenario without a name", () => {
    expect(scenarioLabel({ id: "SeasonalFlu" })).toBe("SeasonalFlu");
  });

  it("is the id of a scenario whose name is blank", () => {
    expect(scenarioLabel({ id: "SeasonalFlu", name: "   " })).toBe(
      "SeasonalFlu",
    );
  });

  it("leaves out the spaces around a name", () => {
    expect(scenarioLabel({ id: "SeasonalFlu", name: " Winter peak " })).toBe(
      "Winter peak",
    );
  });
});
