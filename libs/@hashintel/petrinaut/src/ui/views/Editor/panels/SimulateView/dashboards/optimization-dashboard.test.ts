import { describe, expect, it } from "vitest";

import {
  OPTIMIZATION_VIEW_ORDER,
  optimizationTemplateWidgets,
  optimizationViewRows,
} from "./optimization-template";
import {
  bestConfiguration,
  importanceRows,
  objectiveDistribution,
  SURFACE_GRID_SIZE,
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
  it("lays out the 5 report views: full-width best configuration, 2 half-width charts, 2 full-width surfaces", () => {
    const widgets = optimizationTemplateWidgets("exp-1", "exp-0");
    expect(widgets.map((widget) => widget.optimization?.view)).toEqual(
      OPTIMIZATION_VIEW_ORDER,
    );
    expect(widgets.map((widget) => widget.span)).toEqual([2, 1, 1, 2, 2]);
    expect(
      widgets.map((widget) => optimizationViewRows(widget.optimization!.view)),
    ).toEqual([2, 2, 2, 3, 3]);
    for (const widget of widgets) {
      expect(widget.optimization?.experimentId).toBe("exp-1");
    }
    expect(
      widgets.find(
        (widget) => widget.optimization?.view === "objectiveDistribution",
      )?.optimization?.baselineExperimentId,
    ).toBe("exp-0");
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
});
