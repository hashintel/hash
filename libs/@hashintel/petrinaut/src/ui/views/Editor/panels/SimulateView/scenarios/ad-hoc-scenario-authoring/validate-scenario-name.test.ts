import { describe, expect, it } from "vitest";

import { validateScenarioName } from "./validate-scenario-name";

const required = "The name of a scenario cannot be empty.";
const taken =
  'A scenario named "MorningRush" already exists. Choose a unique name.';

describe("validateScenarioName", () => {
  it.each([
    ["", required],
    ["   ", required],
    ["MorningRush", taken],
    ["  MorningRush ", taken],
    ["EveningLull", undefined],
  ])("requires a name, trimmed and unique: %j", (name, expected) => {
    expect(validateScenarioName(name, new Set(["MorningRush"]))).toBe(expected);
  });

  it("refuses a name that is not written as a scenario's name is", () => {
    expect(validateScenarioName("Morning rush", new Set())).toMatch(
      /PascalCase/,
    );
  });
});
