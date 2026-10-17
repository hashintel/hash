import { describe, expect, it } from "vitest";

import { fakeConstrainedStudyInput } from "../study-fixtures";
import {
  constraintPassRateHistory,
  toConstraintPassRateData,
} from "./constraint-pass-rate-data";

import type {
  PetrinautOptimizationTrialConstraints,
  PetrinautOptimizationTrialEvent,
} from "@hashintel/petrinaut-core";

const trial = (
  index: number,
  constraints: PetrinautOptimizationTrialConstraints | undefined,
  state: PetrinautOptimizationTrialEvent["state"] = "complete",
): PetrinautOptimizationTrialEvent => ({
  type: "trial",
  trial: index,
  parameters: {},
  objective: state === "complete" ? 1 : null,
  state,
  best: null,
  ...(constraints ? { constraints } : {}),
});

describe("constraintPassRateHistory", () => {
  it("has one series per state constraint, with a rate in percent per step and a gap where the step ran nothing", () => {
    const history = constraintPassRateHistory(fakeConstrainedStudyInput, [
      // Out of order on purpose: the steps come back ascending.
      trial(2, {
        parameters: [],
        state: [{ constraintId: "stock-cap", runsPassed: 60, runsTotal: 60 }],
      }),
      trial(0, {
        parameters: [],
        state: [{ constraintId: "stock-cap", runsPassed: 51, runsTotal: 60 }],
      }),
      trial(1, { parameters: [], state: [], infeasible: "rate-cap" }, "pruned"),
      trial(3, { parameters: [], state: [] }, "pruned"),
    ]);

    expect(history.steps).toEqual([1, 2, 3, 4]);
    expect(history.series).toHaveLength(1);
    expect(history.series[0]).toMatchObject({
      constraintId: "stock-cap",
      label: "Finished goods under 500",
    });
    expect(history.series[0]!.rates).toEqual([85, null, 100, null]);
  });

  it("lays the history out as uPlot columns for the visible series only", () => {
    const history = {
      steps: [1, 2],
      series: [
        { constraintId: "a", label: "A", rates: [100, 50] },
        { constraintId: "b", label: "B", rates: [0, null] },
      ],
    };
    expect(toConstraintPassRateData(history, new Set(["b"]))).toEqual([
      [1, 2],
      [0, null],
    ]);
    expect(toConstraintPassRateData(history, new Set(["a", "b"]))).toEqual([
      [1, 2],
      [100, 50],
      [0, null],
    ]);
  });
});
