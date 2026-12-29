import { expect, test } from "vitest";

import { browserExecutedToolNames } from "@hashintel/brunch-agent";
import { petrinautAiTools } from "@hashintel/petrinaut-core";

import { canonicalPetrinautClientToolNames } from "./brunch-client-tools";

test("keeps literal parity with the stock Petrinaut tool catalogue", () => {
  expect([...canonicalPetrinautClientToolNames].toSorted()).toEqual(
    Object.keys(petrinautAiTools).toSorted(),
  );
});

test("keeps canonical execution beside the distinct draft for Brunch", () => {
  const canonicalNames = Object.keys(petrinautAiTools);
  expect(canonicalNames).toContain("createExperiment");
  expect(canonicalNames).not.toContain("draft_petrinaut_experiment");
  expect(
    canonicalPetrinautClientToolNames.has("draft_petrinaut_experiment"),
  ).toBe(false);
  expect(browserExecutedToolNames.has("createExperiment")).toBe(true);
  expect(browserExecutedToolNames.has("draft_petrinaut_experiment")).toBe(true);
});

test("includes the full stock capability surface required by the tracer", () => {
  for (const toolName of [
    "addPlace",
    "deleteItemsByIds",
    "getLatestNetDefinition",
    "getNetCompilationErrors",
    "setNetTitle",
    "readPetrinautDoc",
    "applyAutoLayout",
    "createExperiment",
  ]) {
    expect(canonicalPetrinautClientToolNames.has(toolName)).toBe(true);
  }
});
