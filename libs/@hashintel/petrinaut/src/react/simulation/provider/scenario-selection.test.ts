import { describe, expect, test } from "vitest";

import {
  getEffectiveSelectedScenarioId,
  shouldNormalizeScenarioSelection,
} from "./scenario-selection";

import type { Scenario } from "@hashintel/petrinaut-core";

const scenarios = [{ id: "First" }, { id: "Second" }] as Scenario[];

describe("effective simulation scenario", () => {
  test("preserves the full editor's explicit no-scenario selection", () => {
    expect(getEffectiveSelectedScenarioId(scenarios, null)).toBeNull();
  });

  test("defaults missing and stale selections to the first scenario", () => {
    expect(getEffectiveSelectedScenarioId(scenarios, undefined)).toBe("First");
    expect(getEffectiveSelectedScenarioId(scenarios, "Stale")).toBe("First");
  });

  test("defaults an explicit no-scenario selection when one is required", () => {
    expect(getEffectiveSelectedScenarioId(scenarios, null, true)).toBe("First");
  });

  test("reads the requested id as written: one in another case is stale", () => {
    expect(getEffectiveSelectedScenarioId(scenarios, "Second")).toBe("Second");
    expect(getEffectiveSelectedScenarioId(scenarios, "second")).toBe("First");
  });
});

/**
 * The provider rewrites a stale or absent scenario in the host's location. The
 * decision lives in its own function so this is testable without a rendered
 * provider: without these, deleting the normalization would fail nothing.
 */
describe("scenario selection normalization", () => {
  test("rewrites an absent request when a scenario is required", () => {
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: "First",
        requestedScenarioId: undefined,
        requireScenario: true,
      }),
    ).toBe(true);
  });

  test("rewrites an explicit no-scenario request when one is required", () => {
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: "First",
        requestedScenarioId: null,
        requireScenario: true,
      }),
    ).toBe(true);
  });

  test("keeps an explicit no-scenario choice when none is required", () => {
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: null,
        requestedScenarioId: null,
      }),
    ).toBe(false);
  });

  test("rewrites a stale request whether or not one is required", () => {
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: "First",
        requestedScenarioId: "Gone",
      }),
    ).toBe(true);
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: "First",
        requestedScenarioId: "Gone",
        requireScenario: true,
      }),
    ).toBe(true);
  });

  test("leaves a request that already names the scenario in effect", () => {
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: "First",
        requestedScenarioId: "First",
        requireScenario: true,
      }),
    ).toBe(false);
  });

  test("writes nothing when no scenario exists to normalize to", () => {
    expect(
      shouldNormalizeScenarioSelection({
        effectiveSelectedScenarioId: null,
        requestedScenarioId: undefined,
        requireScenario: true,
      }),
    ).toBe(false);
  });
});
