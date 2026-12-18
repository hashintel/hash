import { describe, expect, test } from "vitest";

import {
  expandRun,
  packRun,
  reduceRun,
  type StoredRun,
} from "./stored-experiment-run";
import { parseStoredRunMetadata } from "./stored-run-metadata";

import type { MetricFrame, RunSource } from "./experiment-run-source";

const source: RunSource = {
  id: "experiment-1",
  name: "Queue study",
  clock: "time",
  dt: 0.1,
  maxTime: 10,
  runCount: 2,
  metricSpecs: [],
  metricFrames: [],
  parameterAxes: [],
  sweep: null,
};

/**
 * A `brunch.petrinaut-run/1` copy as a call's result metadata stores it. If
 * the test that reads it fails, stored copies no longer read as they did:
 * introduce a new format tag and leave this copy as it is.
 */
const storedCopyV1: unknown = {
  documentRevision: { before: "r1", after: "r1" },
  run: {
    format: "brunch.petrinaut-run/1",
    id: "experiment-1",
    name: "Queue study",
    clock: "time",
    dt: 0.5,
    maxTime: 1,
    runCount: 3,
    metricSpecs: [
      { id: "queue", label: "Queue length" },
      { id: "wait", label: "Wait", runOutput: { type: "distribution" } },
      { id: "served", label: "Served", runOutput: { type: "distribution" } },
    ],
    parameterAxes: [
      {
        identifier: "rate",
        label: "Arrival rate",
        min: 0.5,
        max: 2,
        stepCount: 4,
        integer: false,
      },
    ],
    sweep: {
      selection: { rate: { from: 1, to: 1 } },
      selectionKey: "rate=1",
      runsCompleted: 3,
      runsSampled: 3,
      runTarget: null,
      computing: false,
      visited: [
        {
          position: { rate: 1 },
          runsCompleted: 3,
          means: { queue: 2.5 },
          sampleCounts: { queue: 3 },
        },
      ],
    },
    reduction: {
      maxPoints: 100,
      bins: 40,
      significantDigits: 4,
      packedBytes: 1606,
      sourceFrames: { queue: 2, wait: 2, served: 2 },
      binning: { queue: "scalar", wait: "kept", served: "kept" },
    },
    metrics: [
      {
        id: "queue",
        label: "Queue length",
        frameNumber: [0, 1],
        time: [0, 0.5],
        runSampleCount: [3, 3],
        timeSampleCount: [1, 1],
        outputType: "scalar",
        value: [0, 2.5],
        frameValue: [0, 2.5],
        timeValue: [null, 2],
        runAggregate: {
          count: [3, 3],
          sum: [0, 7.5],
          min: [0, 1],
          max: [0, 4],
          last: [0, 2.5],
        },
        aggregateRuns: "mean",
        aggregateTime: "none",
      },
      {
        id: "wait",
        label: "Wait",
        frameNumber: [0, 1],
        time: [0, 0.5],
        runSampleCount: [3, 3],
        timeSampleCount: [1, 1],
        outputType: "distribution",
        binExtent: { below: 0.5, above: 0.5 },
        binValues: [0, 1, 2],
        counts: [
          [3, 0, 0],
          [1, 0, 2],
        ],
      },
      {
        id: "served",
        label: "Served",
        frameNumber: [0, 1],
        time: [0, 0.5],
        runSampleCount: [3, 3],
        timeSampleCount: [1, 1],
        outputType: "distribution",
        binValues: [1, 3],
        counts: [
          [2, 1],
          [0, 3],
        ],
      },
    ],
  },
};

const storedCopyV1Frames: readonly MetricFrame[] = [
  {
    metricId: "queue",
    label: "Queue length",
    outputType: "scalar",
    frameNumber: 0,
    time: 0,
    value: 0,
    frameValue: 0,
    timeValue: null,
    runSampleCount: 3,
    timeSampleCount: 1,
    runAggregate: { count: 3, sum: 0, min: 0, max: 0, last: 0 },
    aggregateRuns: "mean",
    aggregateTime: "none",
  },
  {
    metricId: "queue",
    label: "Queue length",
    outputType: "scalar",
    frameNumber: 1,
    time: 0.5,
    value: 2.5,
    frameValue: 2.5,
    timeValue: 2,
    runSampleCount: 3,
    timeSampleCount: 1,
    runAggregate: { count: 3, sum: 7.5, min: 1, max: 4, last: 2.5 },
    aggregateRuns: "mean",
    aggregateTime: "none",
  },
  {
    metricId: "wait",
    label: "Wait",
    outputType: "distribution",
    frameNumber: 0,
    time: 0,
    bins: [[0, 3]],
    binExtent: { below: 0.5, above: 0.5 },
    value: null,
    frameValue: null,
    timeValue: null,
    runSampleCount: 3,
    timeSampleCount: 1,
  },
  {
    metricId: "wait",
    label: "Wait",
    outputType: "distribution",
    frameNumber: 1,
    time: 0.5,
    bins: [
      [0, 1],
      [2, 2],
    ],
    binExtent: { below: 0.5, above: 0.5 },
    value: null,
    frameValue: null,
    timeValue: null,
    runSampleCount: 3,
    timeSampleCount: 1,
  },
  {
    metricId: "served",
    label: "Served",
    outputType: "distribution",
    frameNumber: 0,
    time: 0,
    bins: [
      [1, 2],
      [3, 1],
    ],
    value: null,
    frameValue: null,
    timeValue: null,
    runSampleCount: 3,
    timeSampleCount: 1,
  },
  {
    metricId: "served",
    label: "Served",
    outputType: "distribution",
    frameNumber: 1,
    time: 0.5,
    bins: [[3, 3]],
    value: null,
    frameValue: null,
    timeValue: null,
    runSampleCount: 3,
    timeSampleCount: 1,
  },
];

const storedCopyV1Run: StoredRun = {
  format: "brunch.petrinaut-run/1",
  id: "experiment-1",
  name: "Queue study",
  clock: "time",
  dt: 0.5,
  maxTime: 1,
  runCount: 3,
  metricSpecs: [
    { id: "queue", label: "Queue length" },
    { id: "wait", label: "Wait", runOutput: { type: "distribution" } },
    { id: "served", label: "Served", runOutput: { type: "distribution" } },
  ],
  metricFrames: storedCopyV1Frames,
  parameterAxes: [
    {
      identifier: "rate",
      label: "Arrival rate",
      min: 0.5,
      max: 2,
      stepCount: 4,
      integer: false,
    },
  ],
  sweep: {
    selection: { rate: { from: 1, to: 1 } },
    selectionKey: "rate=1",
    runsCompleted: 3,
    runsSampled: 3,
    runTarget: null,
    computing: false,
    visited: [
      {
        position: { rate: 1 },
        runsCompleted: 3,
        means: { queue: 2.5 },
        sampleCounts: { queue: 3 },
      },
    ],
  },
  reduction: {
    maxPoints: 100,
    bins: 40,
    significantDigits: 4,
    packedBytes: 1606,
    sourceFrames: { queue: 2, wait: 2, served: 2 },
    binning: { queue: "scalar", wait: "kept", served: "kept" },
  },
};

describe("parseStoredRunMetadata", () => {
  test("reads a stored /1 copy back to the frames it was stored with", () => {
    const metadata = parseStoredRunMetadata(storedCopyV1);
    if (!metadata || !("run" in metadata)) {
      throw new Error("the stored /1 copy should parse as a run");
    }
    expect(expandRun(metadata.run)).toStrictEqual(storedCopyV1Run);
  });

  test("reads a packed copy from the metadata it sits in", () => {
    const run = packRun(reduceRun(source));
    expect(
      parseStoredRunMetadata({
        documentRevision: { before: "r1" },
        run,
      }),
    ).toEqual({ run });
  });

  test.each(["too-large", "no-record", "failed"])(
    "reads why the copy was left out (%s)",
    (runOmitted) => {
      expect(
        parseStoredRunMetadata({ documentRevision: {}, runOmitted }),
      ).toEqual({ runOmitted });
    },
  );

  test("reads a copy in another format, an unknown reason or no stored-run field as unavailable", () => {
    expect(
      parseStoredRunMetadata({ run: { format: "brunch.petrinaut-run/2" } }),
    ).toBeUndefined();
    expect(parseStoredRunMetadata({ run: "copy" })).toBeUndefined();
    expect(parseStoredRunMetadata({ runOmitted: "lost" })).toBeUndefined();
    expect(parseStoredRunMetadata({ documentRevision: {} })).toBeUndefined();
    expect(parseStoredRunMetadata(undefined)).toBeUndefined();
  });
});
