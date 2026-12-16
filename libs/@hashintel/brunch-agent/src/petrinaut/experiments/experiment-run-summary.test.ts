import { describe, expect, test } from "vitest";

import {
  type PetrinautExperimentRequest,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { summariseResult, summariseRun } from "./experiment-run-summary";

import type {
  DistributionBin,
  MetricFrame,
  RunSource,
} from "./experiment-run-source";

const simulate: PetrinautExperimentRequest["execution"] = { mode: "simulate" };

/** Times 0 to 20 in steps of 0.5. */
const times = Array.from({ length: 41 }, (_, index) => index / 2);

/** Runs at `mean − 1`, `mean` (twice) and `mean + 1`: p10, p50 and p90 read those. */
const binsAround = (mean: number): DistributionBin[] => [
  [mean - 1, 1],
  [mean, 2],
  [mean + 1, 1],
];

const distributionMetric = (
  metricId: string,
  meanAt: (time: number) => number,
  at: readonly number[] = times,
): MetricFrame[] =>
  at.map((time, index) => ({
    metricId,
    label: metricId,
    outputType: "distribution",
    frameNumber: index,
    time,
    bins: binsAround(meanAt(time)),
    value: null,
    frameValue: null,
    timeValue: null,
    runSampleCount: 4,
    timeSampleCount: 1,
  }));

const runOf = (
  metrics: readonly { id: string; label: string; frames: MetricFrame[] }[],
): RunSource => ({
  id: "experiment",
  name: "Study",
  clock: "time",
  dt: 0.5,
  maxTime: 20,
  runCount: 4,
  metricSpecs: metrics.map(({ id, label }) => ({ id, label })),
  metricFrames: metrics.flatMap(({ frames }) => frames),
  parameterAxes: [],
  sweep: null,
});

const linear = {
  id: "queue",
  label: "Queue",
  frames: distributionMetric("queue", (time) => time),
};

describe("summariseRun", () => {
  test("a plain run with one metric: its line and its table at nine times", () => {
    expect(summariseRun(runOf([linear]), simulate)).toBe(
      [
        "**Study**, 4 runs.",
        "",
        "**Queue** (distribution, 4 runs, t 0–20): mean 0 → 20, min 0 at 0, max 20 at 20; still rising.",
        "",
        "| t | mean | p10 | p50 | p90 |",
        "| --- | --- | --- | --- | --- |",
        "| 0 | 0 | -1 | 0 | 1 |",
        "| 2.5 | 2.5 | 1.5 | 2.5 | 3.5 |",
        "| 5 | 5 | 4 | 5 | 6 |",
        "| 7.5 | 7.5 | 6.5 | 7.5 | 8.5 |",
        "| 10 | 10 | 9 | 10 | 11 |",
        "| 12.5 | 12.5 | 11.5 | 12.5 | 13.5 |",
        "| 15 | 15 | 14 | 15 | 16 |",
        "| 17.5 | 17.5 | 16.5 | 17.5 | 18.5 |",
        "| 20 | 20 | 19 | 20 | 21 |",
      ].join("\n"),
    );
  });

  test("a run with six metrics has a line for each and a table for the first three only", () => {
    const metrics = Array.from({ length: 6 }, (_, index) => ({
      id: `metric-${index}`,
      label: `Metric ${index}`,
      frames: distributionMetric(
        `metric-${index}`,
        (time) => time * (index + 1),
      ),
    }));
    const summary = summariseRun(runOf(metrics), simulate);
    for (const { label } of metrics)
      expect(summary).toContain(`**${label}** (distribution`);
    expect(summary.match(/\| t \| mean \|/gu)).toHaveLength(3);
    // The tables follow the first three metrics' lines.
    expect(summary.indexOf("**Metric 3**")).toBeGreaterThan(
      summary.lastIndexOf("| t | mean |"),
    );
  });

  test("a scalar metric reads its value as the mean and has no percentiles", () => {
    const frames: MetricFrame[] = times.map((time, index) => ({
      metricId: "throughput",
      label: "Throughput",
      outputType: "scalar",
      frameNumber: index,
      time,
      value: 10 - time / 4,
      frameValue: 10 - time / 4,
      timeValue: null,
      runSampleCount: 4,
      timeSampleCount: 1,
      runAggregate: { count: 4, sum: 0, min: null, max: null, last: null },
      aggregateRuns: "mean",
      aggregateTime: "none",
    }));
    const summary = summariseRun(
      runOf([{ id: "throughput", label: "Throughput", frames }]),
      simulate,
    );
    expect(summary).toContain(
      "**Throughput** (scalar, 4 runs, t 0–20): mean 10 → 5, min 5 at 20, max 10 at 0; still falling.",
    );
    expect(summary).toContain("| 10 | 7.5 | – | – | – |");
  });

  test.each<[string, string, (time: number) => number]>([
    ["a steady rise", "still rising", (time) => 3 * time],
    ["a steady fall", "still falling", (time) => 100 - 2 * time],
    [
      "a curve that levels off",
      "settled",
      (time) => 50 * (1 - Math.exp(-time / 2)),
    ],
    // An outbreak that has peaked and died away: its overall slope is near nothing.
    [
      "a peak that has died away",
      "settled",
      (time) => 40 * Math.exp(-(((time - 6) / 2) ** 2)),
    ],
    [
      "a peak still falling at the end",
      "still falling",
      (time) => 40 * Math.exp(-(((time - 12) / 4) ** 2)),
    ],
    ["a constant", "settled", () => 7],
  ])("%s ends %s", (_name, ending, meanAt) => {
    const summary = summariseRun(
      runOf([
        {
          id: "metric",
          label: "Metric",
          frames: distributionMetric("metric", meanAt),
        },
      ]),
      simulate,
    );
    expect(summary.split("\n")[2]?.split("; ").at(-1)).toBe(`${ending}.`);
  });

  /** Times 0 to 200 in steps of 1. */
  const longTimes = Array.from({ length: 201 }, (_, index) => index);
  /** A seeded jitter in [−0.5, 0.5), like Monte Carlo means about a level. */
  const jitter = (() => {
    let seed = 1;
    return () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return seed / 2_147_483_647 - 0.5;
    };
  })();

  test.each<[string, string, (time: number) => number]>([
    // A large early transient must not hide a later drift.
    [
      "a fall from 100 to 0 by t = 10 and a slow rise after it",
      "still rising",
      (time) => (time < 10 ? 100 * (1 - time / 10) : 0) + 0.04 * time,
    ],
    // A wave is not a trend.
    [
      "a sine of period 50",
      "fluctuates",
      (time) => 10 + 5 * Math.sin((2 * Math.PI * time) / 50),
    ],
    [
      "a peak that has died away and stays flat",
      "settled",
      (time) => 40 * Math.exp(-(((time - 40) / 10) ** 2)),
    ],
    [
      "a noisy plateau",
      "settled",
      (time) => 30 * (1 - Math.exp(-time / 10)) + jitter(),
    ],
    // Already at its level at t = 0: the jitter is the whole range.
    ["a level that is noisy from the start", "settled", () => 10 + jitter()],
    [
      "a level that is noisy from the start, at another scale",
      "settled",
      () => 0.002 + 0.0001 * jitter(),
    ],
  ])("%s ends %s", (_name, ending, meanAt) => {
    const summary = summariseRun(
      runOf([
        {
          id: "metric",
          label: "Metric",
          frames: distributionMetric("metric", meanAt, longTimes),
        },
      ]),
      simulate,
    );
    expect(summary.split("\n")[2]?.split("; ").at(-1)).toBe(`${ending}.`);
  });

  /** Seeded uniform noise in [−half, half), its own sequence per series. */
  const noise = (half: number, seed: number) => {
    let state = seed;
    return () => {
      state = (state * 16_807) % 2_147_483_647;
      return 2 * half * (state / 2_147_483_647 - 0.5);
    };
  };

  /** The word a series over `longTimes` ends with. */
  const endingOf = (meanAt: (time: number) => number) =>
    summariseRun(
      runOf([
        {
          id: "metric",
          label: "Metric",
          frames: distributionMetric("metric", meanAt, longTimes),
        },
      ]),
      simulate,
    )
      .split("\n")[2]
      ?.split("; ")
      .at(-1);

  /**
   * How many of fifty seeded series end with `ending`, each `meanAt` under
   * noise in [−half, half).
   */
  const countEnding = (
    ending: string,
    meanAt: (time: number) => number,
    half: number,
  ) =>
    Array.from({ length: 50 }, (_, seed) => {
      const next = noise(half, seed + 1);
      return endingOf((time) => meanAt(time) + next());
    }).filter((word) => word === `${ending}.`).length;

  // A slow trend under noise is read from the shift between the last two
  // quarters, and noise in the last quarter's own line must not overturn it.
  // It still can't show through all noise: under ±5 about one series in
  // fourteen reads settled.
  test.each<[string, string, number, number, (time: number) => number]>([
    ["a slow rise", "still rising", 2.5, 50, (time) => 10 + 0.05 * time],
    ["a slow rise", "still rising", 5, 40, (time) => 10 + 0.05 * time],
    ["a slow fall", "still falling", 5, 40, (time) => 10 - 0.05 * time],
    // A rise that ended before the last quarter shifts the quarter averages,
    // but leaves the last quarter's own line far flatter than that shift.
    [
      "a rise to a plateau at t = 150",
      "settled",
      2,
      50,
      (time) => Math.min(time, 150),
    ],
    [
      "a rise to a plateau at t = 150",
      "settled",
      5,
      50,
      (time) => Math.min(time, 150),
    ],
    [
      "a rise to a plateau at t = 125",
      "settled",
      2,
      50,
      (time) => Math.min(time, 125),
    ],
    [
      "a rise to a plateau at t = 130",
      "settled",
      5,
      48,
      (time) => Math.min(time, 130),
    ],
    // A knee in the quarter before the last is a misfit there, not noise in
    // the last quarter's own line.
    [
      "a rise to a plateau at t = 115",
      "settled",
      1,
      50,
      (time) => Math.min(time, 115),
    ],
    [
      "a rise to a plateau at t = 120",
      "settled",
      2,
      50,
      (time) => Math.min(time, 120),
    ],
  ])(
    "%s ends %s under ±%s noise on at least %i of fifty seeds",
    (_name, ending, half, atLeast, meanAt) => {
      expect(countEnding(ending, meanAt, half)).toBeGreaterThanOrEqual(atLeast);
    },
  );

  // Noise must not hide a swing or a late step.
  test.each<[string, string, () => (time: number) => number]>([
    [
      "a sine of period 50 under ±2 noise",
      "fluctuates",
      () => {
        const next = noise(2, 13);
        return (time) => 10 + 5 * Math.sin((2 * Math.PI * time) / 50) + next();
      },
    ],
    [
      "a level under ±3 noise from the start",
      "settled",
      () => {
        const next = noise(3, 17);
        return () => 10 + next();
      },
    ],
    [
      "a level under ±0.0003 noise from the start",
      "settled",
      () => {
        const next = noise(0.0003, 19);
        return () => 0.002 + next();
      },
    ],
    [
      "a rise to a plateau at t = 150",
      "settled",
      () => (time) => Math.min(time, 150),
    ],
    [
      "a rise to a plateau at t = 115",
      "settled",
      () => (time) => Math.min(time, 115),
    ],
  ])("%s ends %s", (_name, ending, seriesOf) => {
    const summary = summariseRun(
      runOf([
        {
          id: "metric",
          label: "Metric",
          frames: distributionMetric("metric", seriesOf(), longTimes),
        },
      ]),
      simulate,
    );
    expect(summary.split("\n")[2]?.split("; ").at(-1)).toBe(`${ending}.`);
  });

  test("a step up at t = 175 under noise doesn't end settled", () => {
    const next = noise(1, 23);
    const summary = summariseRun(
      runOf([
        {
          id: "metric",
          label: "Metric",
          frames: distributionMetric(
            "metric",
            (time) => (time < 175 ? 10 : 15) + next(),
            longTimes,
          ),
        },
      ]),
      simulate,
    );
    expect(summary.split("\n")[2]).toMatch(/; (?!settled)[a-z ]+\.$/u);
  });

  describe("an optimisation", () => {
    // The parsed request names the objective by the record's metric id.
    const infected = toPetrinautId("infected");
    const axes = [
      {
        identifier: "population",
        min: 200,
        max: 5000,
        stepCount: 24,
        integer: true,
      },
      {
        identifier: "ratio",
        label: "Infected ratio",
        min: 0.005,
        max: 0.05,
        stepCount: 50,
        integer: false,
      },
    ];
    /**
     * Points visited in this order, each with its objective mean; each point's
     * objective is sampled over all its runs unless `sampledAt` says fewer.
     */
    const studyOf = (
      objectives: readonly number[],
      runsAt: (index: number) => number = () => 50,
      sampledAt: (index: number) => number = runsAt,
    ): RunSource => ({
      ...runOf([
        {
          id: infected,
          label: "Infected",
          frames: distributionMetric(infected, () => 0.4),
        },
      ]),
      runCount: 50,
      parameterAxes: axes,
      sweep: {
        // The best point of `objectives` below, the fourth visited.
        selection: {
          population: { from: 3, to: 3 },
          ratio: { from: 6, to: 6 },
        },
        selectionKey: "population=3|ratio=6",
        runsCompleted: 50,
        runsSampled: 50,
        runTarget: null,
        computing: false,
        visited: objectives.map((objective, index) => ({
          position: { population: index, ratio: 2 * index },
          runsCompleted: runsAt(index),
          means: { [infected]: objective, other: 1 },
          sampleCounts: { [infected]: sampledAt(index), other: runsAt(index) },
        })),
      },
    });
    const minimise: PetrinautExperimentRequest["execution"] = {
      mode: "optimize",
      objectiveMetricId: infected,
      direction: "minimize",
      steps: 12,
      runsPerStep: 50,
    };
    const objectives = [
      0.9, 0.3, 0.5, 0.1, 0.7, 0.2, 0.8, 0.4, 0.6, 0.25, 0.35, 0.95,
    ];

    test("names the parameters and their ranges, the points tried, the best point, and the five best and five worst", () => {
      const summary = summariseRun(studyOf(objectives), minimise);
      expect(
        summary.startsWith(
          "**Study**, 50 runs per point; the series below are the best point's.",
        ),
      ).toBe(true);
      const study = summary.slice(summary.indexOf("**Optimisation**"));
      expect(study).toBe(
        [
          "**Optimisation**: minimise Infected over population 200–5000 (whole numbers), Infected ratio 0.005–0.05; 12 distinct points tried.",
          "",
          "Best: population 800, Infected ratio 0.0104, Infected 0.1 from the 50 runs at the last frame with samples of Infected.",
          "",
          "| rank | population | Infected ratio | Infected | runs at last sampled frame |",
          "| --- | --- | --- | --- | --- |",
          "| 1 | 800 | 0.0104 | 0.1 | 50 |",
          "| 2 | 1200 | 0.014 | 0.2 | 50 |",
          "| 3 | 2000 | 0.0212 | 0.25 | 50 |",
          "| 4 | 400 | 0.0068 | 0.3 | 50 |",
          "| 5 | 2200 | 0.023 | 0.35 | 50 |",
          "| … |  |  |  |  |",
          "| 8 | 1800 | 0.0194 | 0.6 | 50 |",
          "| 9 | 1000 | 0.0122 | 0.7 | 50 |",
          "| 10 | 1400 | 0.0158 | 0.8 | 50 |",
          "| 11 | 200 | 0.005 | 0.9 | 50 |",
          "| 12 | 2400 | 0.0248 | 0.95 | 50 |",
        ].join("\n"),
      );
    });

    test("names the selected point's series when the selection isn't the best point", () => {
      // Maximising, the best point is the twelfth visited, not the selection.
      const summary = summariseRun(studyOf(objectives), {
        ...minimise,
        direction: "maximize",
      });
      expect(
        summary.startsWith(
          "**Study**, 50 runs per point; the series below are the selected point's.",
        ),
      ).toBe(true);
    });

    test("an optimisation searched at fewer runs than the selected point's says both, and each point's runs", () => {
      // The fourth visited point is the best and the selection.
      const study = studyOf(objectives, (index) => (index === 3 ? 100 : 8));
      const summary = summariseRun(
        {
          ...study,
          runCount: 100,
          sweep: study.sweep && {
            ...study.sweep,
            runsCompleted: 100,
            runsSampled: 100,
          },
        },
        { ...minimise, runsPerStep: 8 },
      );
      expect(summary.split("\n")[0]).toBe(
        "**Study**, 8 runs per point searched; the series below are the best point's, over 100 runs.",
      );
      expect(summary).toContain(
        "Best: population 800, Infected ratio 0.0104, Infected 0.1 from the 100 runs at the last frame with samples of Infected.",
      );
      expect(summary).toContain("| 1 | 800 | 0.0104 | 0.1 | 100 |");
      expect(summary).toContain("| 2 | 1200 | 0.014 | 0.2 | 8 |");
      expect(summary).toContain("| 12 | 2400 | 0.0248 | 0.95 | 8 |");
    });

    test("a point's runs are those on the last frame with samples of its objective, not every run it completed", () => {
      // The fourth visited point is the best: 100 runs, 63 still running at the end.
      const summary = summariseRun(
        studyOf(
          objectives,
          () => 100,
          (index) => (index === 3 ? 63 : 100 - index),
        ),
        { ...minimise, runsPerStep: 100 },
      );
      expect(summary).toContain(
        "Best: population 800, Infected ratio 0.0104, Infected 0.1 from the 63 runs at the last frame with samples of Infected.",
      );
      expect(summary).toContain("| 1 | 800 | 0.0104 | 0.1 | 63 |");
      expect(summary).toContain("| 2 | 1200 | 0.014 | 0.2 | 95 |");
      expect(summary).toContain("| 12 | 2400 | 0.0248 | 0.95 | 89 |");
    });

    test("ten points or fewer are listed once each, best first; maximising ranks the highest first", () => {
      const summary = summariseRun(studyOf(objectives.slice(0, 4)), {
        ...minimise,
        direction: "maximize",
      });
      expect(summary).toContain("4 distinct points tried.");
      expect(summary).toContain(
        "Best: population 200, Infected ratio 0.005, Infected 0.9 from the 50 runs at the last frame with samples of Infected.",
      );
      expect(summary).not.toContain("| … |");
      expect(
        summary
          .slice(summary.indexOf("**Optimisation**"))
          .match(/^\| \d+ \|/gmu),
      ).toEqual(["| 1 |", "| 2 |", "| 3 |", "| 4 |"]);
    });
  });
});

describe("summariseResult", () => {
  test("lists each metric's final value and an optimisation's objective value", () => {
    expect(
      summariseResult({
        status: "complete",
        experimentId: "experiment-1",
        name: "Tuning",
        runsCompleted: 12,
        metrics: [
          { id: "metric-1", label: "Throughput", value: 12.34567 },
          { id: "metric-2", label: "Backlog", value: null },
        ],
        optimization: {
          parameters: { rate: 0.5 },
          objectiveValue: 0.98765,
          stepsCompleted: 4,
        },
      }),
    ).toBe(
      [
        "**Tuning**, 12 runs. The run finished, but its full summary could not be built; these are the metric values its result reports.",
        "",
        "- **Throughput**: 12.35",
        "- **Backlog**: –",
        "- **Objective value**: 0.9877",
      ].join("\n"),
    );
  });
});
