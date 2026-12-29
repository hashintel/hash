import { describe, expect, test } from "vitest";

import { editRefusalFor } from "./edit-refusal";

import type { ReadOnlyReason } from "@hashintel/petrinaut/react";

const editsOutsideEditMode = [
  "addScenario",
  "updateScenario",
  "removeScenario",
  "addMetric",
  "updateMetric",
  "removeMetric",
  "addNetVisualizer",
  "updateNetVisualizer",
  "removeNetVisualizer",
] as const;

const editorStateReasons: readonly ReadOnlyReason[] = [
  { kind: "simulate-mode" },
  { kind: "actual-mode" },
  { kind: "simulation-active", state: "Running" },
  { kind: "simulation-active", state: "Paused" },
  { kind: "simulation-active", state: "Complete" },
];

describe("editRefusalFor", () => {
  test("allows every edit while the editor reports no reason", () => {
    for (const operation of [
      "addPlace",
      "applyAutoLayout",
      ...editsOutsideEditMode,
    ] as const) {
      expect(editRefusalFor(operation, null)).toBeNull();
    }
  });

  test("refuses every edit, those allowed outside edit mode included, on a read-only host", () => {
    const reason: ReadOnlyReason = { kind: "host-readonly" };
    for (const operation of [
      "addPlace",
      "removeArc",
      "applyAutoLayout",
      ...editsOutsideEditMode,
    ] as const) {
      expect(editRefusalFor(operation, reason)).toBe(reason);
    }
  });

  test("keeps scenario, metric and net visualizer edits available outside edit mode while refusing other edits", () => {
    for (const reason of editorStateReasons) {
      for (const operation of editsOutsideEditMode) {
        expect(editRefusalFor(operation, reason)).toBeNull();
      }
      expect(editRefusalFor("addPlace", reason)).toBe(reason);
      expect(editRefusalFor("updateTransition", reason)).toBe(reason);
      expect(editRefusalFor("applyAutoLayout", reason)).toBe(reason);
    }
  });
});
