import { describe, expect, expectTypeOf, test } from "vitest";

import {
  expandRun,
  packRun,
  packRunWithin,
  reduceRun,
  type StoredRun,
} from "./stored-experiment-run";

import type {
  DistributionBin,
  DistributionFrame,
  ExperimentRecord,
  MetricFrame,
  RunSource,
  ScalarFrame,
} from "./experiment-run-source";

/** `count` times from 0 in steps of `dt`. */
const timesOf = (count: number, dt = 0.05) =>
  Array.from({ length: count }, (_, index) => Number((index * dt).toFixed(10)));

const distributionFrames = (
  metricId: string,
  times: readonly number[],
  binsAt: (time: number, index: number) => DistributionBin[],
): DistributionFrame[] =>
  times.map((time, index) => {
    const bins = binsAt(time, index);
    const samples = bins.reduce((sum, [, frequency]) => sum + frequency, 0);
    return {
      metricId,
      label: metricId,
      outputType: "distribution",
      frameNumber: index,
      time,
      bins,
      value: null,
      frameValue: null,
      timeValue: null,
      runSampleCount: samples,
      timeSampleCount: 1,
    };
  });

const scalarFrames = (
  metricId: string,
  times: readonly number[],
  valueAt: (time: number) => number,
): ScalarFrame[] =>
  times.map((time, index) => {
    const value = valueAt(time);
    return {
      metricId,
      label: metricId,
      outputType: "scalar",
      frameNumber: index,
      time,
      value,
      frameValue: value,
      timeValue: null,
      runSampleCount: 20,
      timeSampleCount: 1,
      runAggregate: {
        count: 20,
        sum: value * 20,
        min: value / 2,
        max: value * 2,
        last: value,
      },
      aggregateRuns: "mean",
      aggregateTime: "none",
    };
  });

/** 60 runs spread over 60 distinct real values that drift with time. */
const spreadBins = (time: number): DistributionBin[] =>
  Array.from(
    { length: 60 },
    (_, index) => [time / 7 + index / 59 + 1 / 3, 1] as const,
  );

const runOf = (metricFrames: readonly MetricFrame[]): RunSource => {
  const ids = [...new Set(metricFrames.map(({ metricId }) => metricId))];
  return {
    id: "experiment",
    name: "Study",
    clock: "time",
    dt: 0.05,
    maxTime: 20,
    runCount: 60,
    metricSpecs: ids.map((id) => ({ id, label: id })),
    metricFrames,
    parameterAxes: [],
    sweep: null,
  };
};

const framesOf = (stored: StoredRun, metricId: string) =>
  stored.metricFrames.filter((frame) => frame.metricId === metricId);

const binValues = (frames: readonly MetricFrame[]) =>
  frames.flatMap((frame) =>
    frame.outputType === "distribution"
      ? frame.bins.map(([value]) => value)
      : [],
  );

const times = timesOf(401);
const mixedRun: RunSource = {
  ...runOf([
    ...distributionFrames("spread", times, spreadBins),
    ...distributionFrames("few", times, (_, index) => [
      [1 / 3, 10 + (index % 3)],
      [2 / 3, 5],
    ]),
    ...scalarFrames("scalar", times, (time) => Math.sqrt(time) / 3),
  ]),
  parameterAxes: [
    { identifier: "rate", min: 0.5, max: 2, stepCount: 50, integer: false },
  ],
  sweep: {
    selection: { rate: { from: 21, to: 21 } },
    selectionKey: "rate=21",
    runsCompleted: 60,
    runsSampled: 60,
    runTarget: 60,
    computing: true,
    visited: [
      {
        position: { rate: 21 },
        runsCompleted: 60,
        means: { spread: 1 / 3 },
        sampleCounts: { spread: 60 },
      },
    ],
  },
};

describe("reduceRun", () => {
  test("keeps at most 100 time points per metric, the first and last among them, and settles the sweep", () => {
    const stored = reduceRun(mixedRun);
    for (const metricId of ["spread", "few", "scalar"]) {
      const frames = framesOf(stored, metricId);
      expect(frames).toHaveLength(100);
      expect(frames[0]?.time).toBe(0);
      expect(frames.at(-1)?.time).toBe(20);
    }
    expect(stored.reduction).toEqual({
      maxPoints: 100,
      bins: 40,
      significantDigits: 4,
      sourceFrames: { spread: 401, few: 401, scalar: 401 },
      binning: { spread: "rebinned", few: "kept", scalar: "scalar" },
    });
    expect(stored.sweep).toMatchObject({ computing: false, runTarget: null });
    expect(stored.sweep?.visited[0]?.means).toEqual({ spread: 0.3333 });
  });

  test("rebins a metric with more distinct values than bins onto one lattice of 40 bins, keeping every sample", () => {
    const stored = reduceRun(mixedRun);
    const frames = framesOf(stored, "spread");
    expect(new Set(binValues(frames)).size).toBeLessThanOrEqual(40);
    for (const frame of frames) {
      if (frame.outputType !== "distribution")
        throw new Error("Not a distribution.");
      expect(
        frame.bins.reduce((sum, [, frequency]) => sum + frequency, 0),
      ).toBe(60);
      expect(frame.binExtent?.below).toBe(frame.binExtent?.above);
    }
  });

  test("a metric with fewer distinct values than bins keeps its bins exactly", () => {
    const stored = reduceRun(mixedRun);
    const source = mixedRun.metricFrames.filter(
      ({ metricId }) => metricId === "few",
    );
    const frames = framesOf(stored, "few");
    expect(frames.at(-1)).toEqual(source.at(-1));
    expect(frames[1]).toEqual(source[4]);
    expect(frames.every((frame) => !("binExtent" in frame))).toBe(true);
  });

  test("a metric whose values are all whole numbers gets whole-number bin labels", () => {
    // Every run's queue length is a whole number from 0 to 73.
    const stored = reduceRun(
      runOf(
        distributionFrames("queue", timesOf(201), (_, index) =>
          Array.from(
            { length: 74 },
            (_unused, value) => [value, 1 + ((value + index) % 4)] as const,
          ),
        ),
      ),
    );
    const frames = framesOf(stored, "queue");
    expect(stored.reduction.binning).toEqual({ queue: "rebinned" });
    const values = binValues(frames);
    expect(values.every(Number.isInteger)).toBe(true);
    expect(values.length).toBeGreaterThan(0);
    // Each bin reaches half a value past its outermost whole numbers.
    const [frame] = frames;
    expect(frame).toMatchObject({ binExtent: { below: 1.5, above: 1.5 } });
    expect(Math.max(...values)).toBe(73);
  });

  test.each<[string, number[]]>([
    [
      "whole numbers from 10,000 to 10,199",
      Array.from({ length: 200 }, (_, index) => 10_000 + index),
    ],
    [
      "reals from 1,000 to 1,010",
      Array.from({ length: 100 }, (_, index) => 1_000 + index / 10),
    ],
  ])(
    "%s keep 40 distinct labels whose bins meet, cover every value and keep every sample",
    (_name, values) => {
      const stored = reduceRun(
        runOf(
          distributionFrames("metric", timesOf(50), () =>
            values.map((value) => [value, 1] as const),
          ),
        ),
      );
      for (const frame of framesOf(stored, "metric")) {
        if (frame.outputType !== "distribution" || !frame.binExtent)
          throw new Error("Not a rebinned distribution.");
        const { below, above } = frame.binExtent;
        const labels = frame.bins.map(([value]) => value);
        expect(new Set(labels).size).toBe(40);
        labels.slice(1).forEach((label, index) => {
          // Each bin's upper edge is its neighbour's lower edge.
          expect(label - below).toBeCloseTo((labels[index] ?? 0) + above, 9);
        });
        expect((labels[0] ?? 0) - below).toBeLessThanOrEqual(values[0] ?? 0);
        expect((labels.at(-1) ?? 0) + above).toBeGreaterThanOrEqual(
          values.at(-1) ?? 0,
        );
        expect(
          frame.bins.reduce((sum, [, frequency]) => sum + frequency, 0),
        ).toBe(values.length);
      }
    },
  );

  test("a stored copy's frames are the chart's frames, and a record is a run source", () => {
    expectTypeOf<StoredRun["metricFrames"]>().toExtend<
      ExperimentRecord["metricFrames"]
    >();
    expectTypeOf<ExperimentRecord>().toExtend<RunSource>();
    expectTypeOf<StoredRun>().toExtend<RunSource>();
  });
});

describe("packRun and expandRun", () => {
  test("expanding the packed copy gives back the frame-shaped copy", () => {
    const stored = reduceRun(mixedRun);
    const packed = packRun(stored);
    expect(packed).not.toHaveProperty("metricFrames");
    expect(packed.metrics.map(({ id }) => id)).toEqual([
      "spread",
      "few",
      "scalar",
    ]);
    expect(expandRun(packed)).toEqual(stored);
    // As it would come back from the conversation's store.
    expect(
      expandRun(JSON.parse(JSON.stringify(packed)) as typeof packed),
    ).toEqual(stored);
  });

  test("a whole-numbered run survives the round trip too", () => {
    const stored = reduceRun(
      runOf(
        distributionFrames("count", timesOf(50), (_, index) => [
          [index % 3, 2],
          [5, 1],
        ]),
      ),
    );
    expect(expandRun(packRun(stored))).toEqual(stored);
  });
});

const jsonBytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;

/** The packed copy at `maxPoints`, its size recorded as `packRunWithin` records it. */
const packedBytesAt = (run: RunSource, maxPoints: number) => {
  const packed = packRun(reduceRun(run, { maxPoints }));
  let packedBytes = 0;
  for (;;) {
    const bytes = jsonBytes({
      ...packed,
      reduction: { ...packed.reduction, packedBytes },
    });
    if (bytes === packedBytes) return bytes;
    packedBytes = bytes;
  }
};

describe("packRunWithin", () => {
  test("a run that fits keeps 100 time points and records its packed size", () => {
    const { packed, fits } = packRunWithin(mixedRun);
    expect(fits).toBe(true);
    expect(packed.reduction.maxPoints).toBe(100);
    expect(packed.reduction.packedBytes).toBe(jsonBytes(packed));
    expect(packed.reduction).not.toHaveProperty("byteLimit");
  });

  test("a run with many metrics lowers the time points of every metric alike to the most that fit", () => {
    const run = runOf(
      Array.from({ length: 12 }, (_, metric) =>
        distributionFrames(`metric-${metric}`, times, (time) =>
          spreadBins(time + metric),
        ),
      ).flat(),
    );
    expect(jsonBytes(packRun(reduceRun(run)))).toBeGreaterThan(65_536);

    const { packed, fits } = packRunWithin(run);
    expect(fits).toBe(true);
    expect(jsonBytes(packed)).toBeLessThanOrEqual(65_536);
    expect(packed.reduction.packedBytes).toBe(jsonBytes(packed));
    const { maxPoints } = packed.reduction;
    expect(maxPoints).toBeLessThan(100);
    expect(packed.metrics).toHaveLength(12);
    for (const metric of packed.metrics)
      expect(metric.time).toHaveLength(maxPoints);
    // No larger count fits.
    for (let larger = maxPoints + 1; larger <= 100; larger++)
      expect(packedBytesAt(run, larger)).toBeGreaterThan(65_536);
  });

  test("a smaller limit holds as well", () => {
    const { packed, fits } = packRunWithin(mixedRun, { byteLimit: 8_000 });
    expect(fits).toBe(true);
    expect(jsonBytes(packed)).toBeLessThanOrEqual(8_000);
  });

  test("80 metrics fit, at the first and last time points of each", () => {
    const run = runOf(
      Array.from({ length: 80 }, (_, metric) =>
        distributionFrames(`metric-${metric}`, timesOf(401), (_time, index) =>
          Array.from(
            { length: 60 },
            (_unused, run) => [index / 140 + run / 59 + metric, 1] as const,
          ),
        ),
      ).flat(),
    );
    const { packed, fits } = packRunWithin(run);
    expect(fits).toBe(true);
    expect(packed.reduction.maxPoints).toBe(2);
    expect(packed.metrics).toHaveLength(80);
    expect(jsonBytes(packed)).toBeLessThanOrEqual(65_536);
  });

  /**
   * 20 metrics shaped like an SIR run's: 2,001 frames of 30 runs, each run's
   * curve rising and falling at its own pace, so every frame's 30 values are
   * distinct reals.
   */
  const sirLikeRun = runOf(
    Array.from({ length: 20 }, (_, metric) =>
      distributionFrames(`metric-${metric}`, timesOf(2_001, 0.01), (time) =>
        Array.from({ length: 30 }, (_unused, run) => {
          const pace = 1 + run / 29 + metric / 19;
          return [
            (1 + metric) * pace * time * Math.exp(-pace * time) + run / 1_000,
            1,
          ] as const;
        }),
      ),
    ).flat(),
  );

  test("20 SIR-like metrics keep the most time points that fit", () => {
    const { packed } = packRunWithin(sirLikeRun);
    const { maxPoints } = packed.reduction;
    expect(maxPoints).toBeLessThan(100);
    expect(packedBytesAt(sirLikeRun, maxPoints)).toBeLessThanOrEqual(65_536);
    for (let larger = maxPoints + 1; larger <= 100; larger++)
      expect(packedBytesAt(sirLikeRun, larger)).toBeGreaterThan(65_536);
  });

  // At some counts the stride keeps frame 29, whose outlier widens every
  // bin, so a copy there is smaller than the line from 100 and two points
  // predicts, and counts above the estimated start would fit too.
  test("a frame kept only at some counts can leave fewer time points than would fit, never over the limit", () => {
    const run = runOf(
      Array.from({ length: 20 }, (_, metric) =>
        distributionFrames(
          `metric-${metric}`,
          timesOf(401, 1),
          (_time, index) => [
            ...Array.from(
              { length: 60 },
              (_unused, value) => [value, 1] as const,
            ),
            ...(index === 29 ? [[1_000_000, 60] as const] : []),
          ],
        ),
      ).flat(),
    );
    const { packed, fits } = packRunWithin(run);
    expect(fits).toBe(true);
    expect(jsonBytes(packed)).toBeLessThanOrEqual(65_536);
    expect(packed.reduction.packedBytes).toBe(jsonBytes(packed));
    const { maxPoints } = packed.reduction;
    expect(packedBytesAt(run, maxPoints)).toBeLessThanOrEqual(65_536);
    expect(maxPoints).toBeLessThan(99);
    expect(packedBytesAt(run, 99)).toBeLessThanOrEqual(65_536);
  });

  test("an optimisation whose visited points alone exceed the limit doesn't fit, and says so", () => {
    const run: RunSource = {
      ...runOf(
        distributionFrames("metric", timesOf(401), (_, index) => [
          [index % 5, 3],
        ]),
      ),
      sweep: {
        selection: {},
        selectionKey: "",
        runsCompleted: 0,
        runsSampled: 0,
        runTarget: null,
        computing: false,
        visited: Array.from({ length: 3_000 }, (_, visit) => ({
          position: { a: visit % 51, b: (visit * 7) % 51 },
          runsCompleted: 50,
          means: { metric: visit / 3_001 },
          sampleCounts: { metric: 50 },
        })),
      },
    };
    const { packed, fits } = packRunWithin(run);
    expect(fits).toBe(false);
    expect(packed.reduction.maxPoints).toBe(2);
    expect(packed.reduction.packedBytes).toBe(jsonBytes(packed));
    expect(packed.reduction.packedBytes).toBeGreaterThan(65_536);
    // Every visited point is kept.
    expect(packed.sweep?.visited).toHaveLength(3_000);
  });

  // Each frame's whole-numbered values spread differently, so rebinning
  // over more frames can make the copy smaller.
  const unevenRun = runOf(
    distributionFrames("metric", timesOf(401, 1), (_, index) =>
      Array.from(
        { length: 30 + (index % 50) },
        (_unused, value) => [value * (1 + (index % 7)), 1] as const,
      ),
    ),
  );

  /** The most time points whose copy fits, tried at every count. */
  const mostThatFit = (run: RunSource, byteLimit: number) => {
    for (let count = 100; count >= 2; count--)
      if (packedBytesAt(run, count) <= byteLimit) return count;
    return null;
  };

  test.each<[string, RunSource, number]>([
    ["the mixed run", mixedRun, 3_000],
    ["the mixed run", mixedRun, 5_000],
    ["the mixed run", mixedRun, 8_000],
    ["the mixed run", mixedRun, 12_000],
    ["the mixed run", mixedRun, 20_000],
    ["the uneven run", unevenRun, 4_000],
    ["the uneven run", unevenRun, 6_000],
    ["the uneven run", unevenRun, 8_000],
    ["the uneven run", unevenRun, 11_000],
  ])(
    "%s within %d bytes keeps the most time points any count fits at",
    (_name, run, byteLimit) => {
      const { packed, fits } = packRunWithin(run, { byteLimit });
      const most = mostThatFit(run, byteLimit);
      expect(fits).toBe(most !== null);
      expect(packed.reduction.maxPoints).toBe(most ?? 2);
    },
  );

  test("finds the most time points that fit where a smaller count doesn't, which bisection would miss", () => {
    const run = unevenRun;
    const byteLimit = 8_000;
    const { packed, fits } = packRunWithin(run, { byteLimit });
    expect(fits).toBe(true);
    const { maxPoints } = packed.reduction;
    expect(packedBytesAt(run, maxPoints)).toBeLessThanOrEqual(byteLimit);
    for (let larger = maxPoints + 1; larger <= 100; larger++)
      expect(packedBytesAt(run, larger)).toBeGreaterThan(byteLimit);
    const smallerMisses = Array.from(
      { length: maxPoints - 2 },
      (_, index) => index + 2,
    ).filter((count) => packedBytesAt(run, count) > byteLimit);
    expect(smallerMisses.length).toBeGreaterThan(0);
  });
});
