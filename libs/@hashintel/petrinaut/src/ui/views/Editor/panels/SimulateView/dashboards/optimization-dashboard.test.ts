import { describe, expect, it } from "vitest";

import {
  comparisonExperimentItems,
  comparisonForExperiment,
  comparisonForOptimization,
  comparisonTrialItems,
  comparisonTrialOf,
} from "./comparison-field";
import {
  NO_COMPARISON,
  OPTIMIZATION_VIEW_ORDER,
  optimizationTemplateWidgets,
  optimizationViewRows,
} from "./optimization-template";
import {
  bestConfiguration,
  importanceRows,
  objectiveDistribution,
  SURFACE_GRID_SIZE,
  trialConfiguration,
  trialSurfaceField,
} from "./optimization-widget-data";
import { buildSampleExperiments } from "./sample-experiments";

const sdcpn = {
  metrics: [
    { id: "m-good", name: "Good products", code: "return 0;" },
    { id: "m-cost", name: "Cost", code: "return 0;" },
  ],
  parameters: [
    {
      id: "p-rate",
      name: "Line speed",
      variableName: "line_speed",
      type: "real" as const,
      defaultValue: "120",
    },
    {
      id: "p-lines",
      name: "Packing lines",
      variableName: "packing_lines",
      type: "integer" as const,
      defaultValue: "4",
    },
  ],
};

const sources = buildSampleExperiments(sdcpn);
const optimization = sources.find((source) => source.optimization)!;
const baseline = sources.find((source) => source.id === "sample:baseline")!;
const summary = optimization.optimization!;

describe("optimization dashboard template", () => {
  it("lays out the report with a comparison: the 2 configuration cards side by side, 2 half-width charts, 2 full-width surfaces", () => {
    const widgets = optimizationTemplateWidgets("exp-1", {
      baselineExperimentId: "exp-0",
      comparisonTrial: null,
    });
    expect(widgets.map((widget) => widget.optimization?.view)).toEqual(
      OPTIMIZATION_VIEW_ORDER,
    );
    expect(widgets.map((widget) => widget.span)).toEqual([1, 1, 1, 1, 2, 2]);
    expect(
      widgets.map((widget) =>
        optimizationViewRows(widget.optimization!.view, true),
      ),
    ).toEqual([6, 6, 2, 2, 3, 3]);
    for (const widget of widgets) {
      expect(widget.optimization?.experimentId).toBe("exp-1");
      expect(widget.optimization?.baselineExperimentId).toBe("exp-0");
    }
  });

  it("lays out the report without a comparison: no comparison card, a full-width best configuration", () => {
    const widgets = optimizationTemplateWidgets("exp-1", NO_COMPARISON);
    expect(widgets.map((widget) => widget.optimization?.view)).toEqual(
      OPTIMIZATION_VIEW_ORDER.filter(
        (view) => view !== "comparisonConfiguration",
      ),
    );
    expect(widgets.map((widget) => widget.span)).toEqual([2, 1, 1, 2, 2]);
    expect(
      widgets.map((widget) => optimizationViewRows(widget.optimization!.view)),
    ).toEqual([2, 2, 2, 3, 3]);
  });

  it("names the sample study's parameters after the net's and keeps every trial inside their ranges", () => {
    expect(summary.parameters.map((parameter) => parameter.name)).toEqual([
      "Line speed",
      "Packing lines",
    ]);
    expect(summary.trials).toHaveLength(60);
    for (const trial of summary.trials) {
      for (const parameter of summary.parameters) {
        const value = trial.parameters[parameter.identifier]!;
        expect(value).toBeGreaterThanOrEqual(parameter.min);
        expect(value).toBeLessThanOrEqual(parameter.max);
        if (parameter.integer) {
          expect(Number.isInteger(value)).toBe(true);
        }
      }
    }
  });

  it("summarises the best configuration from the best trial's run distribution", () => {
    const best = bestConfiguration(optimization, summary)!;
    expect(best.trial).toBe(summary.best!.trial);
    expect(best.runs).toBe(optimization.runCount);
    expect(best.p10).not.toBeNull();
    expect(best.p90).not.toBeNull();
    expect(best.p10!).toBeLessThanOrEqual(best.objective);
    expect(best.objective).toBeLessThanOrEqual(best.p90!);
    expect(best.parameters.map((row) => row.name)).toEqual([
      "Line speed",
      "Packing lines",
    ]);
    expect(best.constraints).toHaveLength(2);
    expect(best.violatedCount).toBeLessThanOrEqual(2);
  });

  it("bins the baseline and the best trial over shared edges, with a mean each", () => {
    const distribution = objectiveDistribution(
      optimization,
      summary,
      baseline,
    )!;
    expect(distribution.edges).toHaveLength(7);
    expect(distribution.best.counts).toHaveLength(6);
    expect(distribution.baseline?.counts).toHaveLength(6);
    const total = (counts: readonly number[]) =>
      counts.reduce((sum, count) => sum + count, 0);
    expect(total(distribution.best.counts)).toBe(optimization.runCount);
    expect(total(distribution.baseline!.counts)).toBe(baseline.runCount);
    expect(distribution.best.mean).toBeGreaterThan(distribution.edges[0]!);
    expect(
      objectiveDistribution(optimization, summary, null)!.baseline,
    ).toBeNull();
  });

  it("orders importance rows by share or by name", () => {
    const byShare = importanceRows(summary, "importance")!;
    expect(byShare[0]!.share).toBeGreaterThanOrEqual(byShare[1]!.share);
    const byName = importanceRows(summary, "name")!;
    expect(byName.map((row) => row.name)).toEqual([
      "Line speed",
      "Packing lines",
    ]);
  });

  it("places every trial on the contour's grid as a value and a dot, pruned trials as muted rings, the best emphasised", () => {
    const [x, y] = summary.parameters;
    const field = trialSurfaceField({
      trials: summary.trials,
      xParameter: x!,
      yParameter: y!,
      z: (trial) => trial.objective,
      bestTrial: summary.best!.trial,
    })!;
    const completed = summary.trials.filter(
      (trial) => trial.objective !== null,
    );
    // Trials at one rounded position share a key, so values never exceed the completed count.
    expect(field.values.size).toBeGreaterThan(completed.length * 0.9);
    expect(field.values.size).toBeLessThanOrEqual(completed.length);
    expect(field.markers).toHaveLength(summary.trials.length);
    for (const marker of field.markers) {
      expect(marker.x).toBeGreaterThanOrEqual(0);
      expect(marker.x).toBeLessThanOrEqual(SURFACE_GRID_SIZE - 1);
      expect(marker.y).toBeGreaterThanOrEqual(0);
      expect(marker.y).toBeLessThanOrEqual(SURFACE_GRID_SIZE - 1);
    }
    expect(
      field.markers.filter((marker) => marker.kind === "muted"),
    ).toHaveLength(summary.trials.length - completed.length);
    expect(field.markers.filter((marker) => marker.emphasis)).toHaveLength(1);
    expect(
      trialSurfaceField({
        trials: [],
        xParameter: x!,
        yParameter: y!,
        z: () => 1,
      }),
    ).toBeNull();
  });

  it("offers the study itself and every other experiment, then their trials with the best configuration first", () => {
    expect(
      comparisonExperimentItems(sources, optimization).map(
        (item) => item.value,
      ),
    ).toEqual([
      optimization.id,
      ...sources
        .filter((source) => source !== optimization)
        .map((source) => source.id),
    ]);

    // The report's own study: its next-best trial, never its best.
    const own = comparisonForExperiment(optimization, optimization.id);
    expect(own.baselineExperimentId).toBe(optimization.id);
    expect(own.comparisonTrial).not.toBeNull();
    expect(own.comparisonTrial).not.toBe(summary.best!.trial);
    const ownTrials = comparisonTrialItems(optimization, true).map(
      (item) => item.value,
    );
    expect(ownTrials).not.toContain("best");
    expect(ownTrials).toHaveLength(summary.trials.length - 1);

    // Another study: its best configuration by default.
    const otherTrials = comparisonTrialItems(optimization, false);
    expect(otherTrials[0]!.value).toBe("best");
    expect(otherTrials).toHaveLength(summary.trials.length);
    expect(
      comparisonForExperiment(optimization, "other").comparisonTrial,
    ).toBeNull();
    expect(comparisonTrialOf(optimization, summary.best!.trial)).toBeNull();
    expect(comparisonTrialOf(baseline, 3)).toBeNull();

    // An experiment with no study has no trials.
    expect(comparisonTrialItems(baseline, false)).toEqual([]);
    expect(comparisonForExperiment(baseline, optimization.id)).toEqual({
      baselineExperimentId: baseline.id,
      comparisonTrial: null,
      comparisonMetricId: null,
    });

    // Choosing the comparison as the study drops it.
    expect(comparisonForOptimization(own, optimization.id)).toEqual(
      NO_COMPARISON,
    );
  });

  it("sets out another trial like the best one and moves its runs by the objective gap", () => {
    const other = summary.trials.find(
      (trial) =>
        trial.trial !== summary.best!.trial && trial.objective !== null,
    )!;
    const config = trialConfiguration(optimization, summary, other.trial)!;
    expect(config.trial).toBe(other.trial);
    expect(config.objective).toBe(other.objective);
    expect(config.parameters.map((row) => row.value)).toEqual(
      summary.parameters.map(
        (parameter) => other.parameters[parameter.identifier],
      ),
    );

    const distribution = objectiveDistribution(
      optimization,
      summary,
      optimization,
      6,
      { trial: other.trial, metricId: null },
    )!;
    const bestShown = bestConfiguration(optimization, summary)!;
    const gap = other.objective! - bestShown.objective;
    expect(distribution.baseline!.mean - distribution.best.mean).toBeCloseTo(
      gap,
      6,
    );
    expect(config.p10! - bestShown.p10!).toBeCloseTo(gap, 6);
    expect(config.p10!).toBeLessThanOrEqual(other.objective!);
    expect(config.p90!).toBeGreaterThanOrEqual(other.objective!);
  });
});
