/**
 * The reduced copy of a settled experiment run that is kept with the run's
 * result, from which a card redraws Petrinaut's chart after a reload.
 *
 * `reduceRun` keeps a bounded number of time points per metric and rebins
 * each distribution onto one lattice, so the copy's frames are still the
 * chart's frames. `packRun` stores the same copy column by column, and
 * `expandRun` gives back the frames to draw. `packRunWithin` lowers the time
 * points of every metric alike until the packed copy fits a byte limit.
 */
import {
  type DistributionBin,
  type DistributionFrame,
  framesByMetric,
  type MetricFrame,
  roundTo,
  type RunSource,
  type ScalarFrame,
  type SweepState,
} from "./experiment-run-source";

type BinExtent = NonNullable<DistributionFrame["binExtent"]>;

/** How a metric's bins were treated. */
export type MetricBinning = "kept" | "rebinned" | "scalar";

export type StoredRun = Omit<RunSource, "metricFrames" | "sweep"> & {
  readonly format: "brunch.petrinaut-run/1";
  readonly metricFrames: readonly MetricFrame[];
  /** A stored run never computes: its sweep is settled. */
  readonly sweep: (SweepState & { computing: false; runTarget: null }) | null;
  readonly reduction: {
    /** Time points kept per metric, first and last included. */
    readonly maxPoints: number;
    readonly bins: number;
    readonly significantDigits: number;
    /** The packed copy's limit in bytes of JSON, when one applied. */
    readonly byteLimit?: number;
    /** Frames each metric had before striding. */
    readonly sourceFrames: Readonly<Record<string, number>>;
    readonly binning: Readonly<Record<string, MetricBinning>>;
  };
};

const defaultMaxPoints = 100;
const defaultBins = 40;
const defaultSignificantDigits = 4;
/** A packed copy's default limit: 64 KB of JSON. */
const defaultByteLimit = 64 * 1024;
/** Times keep enough digits to stay distinct, and lose only float noise. */
const timeDigits = 10;

export type ReduceRunOptions = {
  /** Time points kept per metric, first and last included. */
  maxPoints?: number;
  /** Bins per rebinned distribution; a metric with no more distinct values keeps its own. */
  bins?: number;
  /** Significant digits of every stored real number but times and kept bin values. */
  significantDigits?: number;
};

/** Evenly strided indices into `count` items, first and last included. */
const strideIndices = (count: number, maxPoints: number): number[] => {
  if (count <= maxPoints) return Array.from({ length: count }, (_, i) => i);
  if (maxPoints <= 1) return [0];
  const picked = new Set<number>();
  for (let i = 0; i < maxPoints; i++) {
    picked.add(Math.round((i * (count - 1)) / (maxPoints - 1)));
  }
  return [...picked];
};

type BinPlan =
  | { kind: "kept" }
  | {
      kind: "rebinned";
      origin: number;
      width: number;
      count: number;
      /** Bin `k` is labelled `origin + k * width + labelOffset`. */
      labelOffset: number;
    };

/**
 * One plan per metric, so every kept frame shares a lattice. A metric with
 * no more distinct values than `bins` keeps its bins. Otherwise at most
 * `bins` equal-width bins over the kept frames' range, each labelled by its
 * centre. A metric whose values are all whole numbers gets an odd
 * whole-number width, so each centre is a whole number too.
 */
const planBins = (
  frames: readonly DistributionFrame[],
  bins: number,
): BinPlan => {
  const distinct = new Set<number>();
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let whole = true;
  for (const frame of frames) {
    for (const [value] of frame.bins) {
      distinct.add(value);
      min = Math.min(min, value);
      max = Math.max(max, value);
      whole &&= Number.isInteger(value);
    }
  }
  if (distinct.size <= bins) return { kind: "kept" };
  if (whole) {
    const values = max - min + 1;
    const least = Math.ceil(values / bins);
    const width = least % 2 === 0 ? least + 1 : least;
    return {
      kind: "rebinned",
      origin: min,
      width,
      count: Math.ceil(values / width),
      labelOffset: (width - 1) / 2,
    };
  }
  const width = (max - min) / bins;
  return {
    kind: "rebinned",
    origin: min,
    width,
    count: bins,
    labelOffset: width / 2,
  };
};

/** Bins with equal values merged, ascending, empty ones dropped. */
const mergeBins = (
  entries: Iterable<readonly [number, number]>,
): DistributionBin[] => {
  const byValue = new Map<number, number>();
  for (const [value, frequency] of entries) {
    if (frequency > 0)
      byValue.set(value, (byValue.get(value) ?? 0) + frequency);
  }
  return [...byValue]
    .sort(([left], [right]) => left - right)
    .map(([value, frequency]) => [value, frequency] as const);
};

const reduceDistributionFrame = (
  frame: DistributionFrame,
  plan: BinPlan,
  digits: number,
): DistributionFrame => {
  const base = {
    metricId: frame.metricId,
    label: frame.label,
    outputType: "distribution" as const,
    frameNumber: frame.frameNumber,
    time: roundTo(frame.time, timeDigits),
    value: null,
    frameValue: null,
    timeValue: null,
    runSampleCount: frame.runSampleCount,
    timeSampleCount: frame.timeSampleCount,
  };
  if (plan.kind === "kept") {
    const bins = frame.bins.map(
      ([value, frequency]) => [value, frequency] as const,
    );
    return frame.binExtent
      ? { ...base, bins, binExtent: { ...frame.binExtent } }
      : { ...base, bins };
  }
  const counts = new Array<number>(plan.count).fill(0);
  for (const [value, frequency] of frame.bins) {
    const index = Math.min(
      plan.count - 1,
      Math.max(0, Math.floor((value - plan.origin) / plan.width)),
    );
    counts[index] = (counts[index] ?? 0) + frequency;
  }
  const half = roundTo(plan.width / 2, digits);
  return {
    ...base,
    bins: mergeBins(
      counts.map((frequency, index) => [
        roundTo(plan.origin + index * plan.width + plan.labelOffset, digits),
        frequency,
      ]),
    ),
    binExtent: { below: half, above: half },
  };
};

const roundOrNull = (value: number | null, digits: number): number | null =>
  value === null ? null : roundTo(value, digits);

const reduceScalarFrame = (
  frame: ScalarFrame,
  digits: number,
): ScalarFrame => ({
  metricId: frame.metricId,
  label: frame.label,
  outputType: "scalar",
  frameNumber: frame.frameNumber,
  time: roundTo(frame.time, timeDigits),
  value: roundOrNull(frame.value, digits),
  frameValue: roundOrNull(frame.frameValue, digits),
  timeValue: roundOrNull(frame.timeValue, digits),
  runSampleCount: frame.runSampleCount,
  timeSampleCount: frame.timeSampleCount,
  runAggregate: {
    count: frame.runAggregate.count,
    sum: roundTo(frame.runAggregate.sum, digits),
    min: roundOrNull(frame.runAggregate.min, digits),
    max: roundOrNull(frame.runAggregate.max, digits),
    last: roundOrNull(frame.runAggregate.last, digits),
  },
  aggregateRuns: frame.aggregateRuns,
  aggregateTime: frame.aggregateTime,
});

const isDistributionFrame = (frame: MetricFrame): frame is DistributionFrame =>
  frame.outputType === "distribution";

/** A settled run reduced to at most `maxPoints` time points of at most `bins` bins per metric. */
export const reduceRun = (
  source: RunSource,
  options: ReduceRunOptions = {},
): StoredRun => {
  const maxPoints = options.maxPoints ?? defaultMaxPoints;
  const bins = options.bins ?? defaultBins;
  const digits = options.significantDigits ?? defaultSignificantDigits;

  const sourceFrames: Record<string, number> = {};
  const binning: Record<string, MetricBinning> = {};
  const metricFrames: MetricFrame[] = [];
  for (const [metricId, frames] of framesByMetric(source.metricFrames)) {
    sourceFrames[metricId] = frames.length;
    const kept = strideIndices(frames.length, maxPoints).flatMap((index) => {
      const frame = frames[index];
      return frame ? [frame] : [];
    });
    const distributions = kept.filter(isDistributionFrame);
    const plan = planBins(distributions, bins);
    binning[metricId] = distributions.length === 0 ? "scalar" : plan.kind;
    for (const frame of kept) {
      metricFrames.push(
        frame.outputType === "scalar"
          ? reduceScalarFrame(frame, digits)
          : reduceDistributionFrame(frame, plan, digits),
      );
    }
  }

  const { sweep } = source;
  return {
    format: "brunch.petrinaut-run/1",
    id: source.id,
    name: source.name,
    clock: source.clock,
    dt: source.dt,
    maxTime: source.maxTime,
    runCount: source.runCount,
    metricSpecs: source.metricSpecs.map((spec) => ({
      id: spec.id,
      label: spec.label,
      ...(spec.runOutput ? { runOutput: { type: spec.runOutput.type } } : {}),
    })),
    metricFrames,
    parameterAxes: source.parameterAxes.map((axis) => ({
      identifier: axis.identifier,
      ...(axis.label === undefined ? {} : { label: axis.label }),
      min: axis.min,
      max: axis.max,
      stepCount: axis.stepCount,
      integer: axis.integer,
    })),
    sweep: sweep
      ? {
          selection: sweep.selection,
          selectionKey: sweep.selectionKey,
          runsCompleted: sweep.runsCompleted,
          runsSampled: sweep.runsSampled,
          runTarget: null,
          computing: false,
          visited: sweep.visited.map((cell) => ({
            position: cell.position,
            runsCompleted: cell.runsCompleted,
            means: Object.fromEntries(
              Object.entries(cell.means).map(([id, mean]) => [
                id,
                roundTo(mean, digits),
              ]),
            ),
            sampleCounts: cell.sampleCounts,
          })),
        }
      : null,
    reduction: {
      maxPoints,
      bins,
      significantDigits: digits,
      sourceFrames,
      binning,
    },
  };
};

// ---- the columnar form ------------------------------------------------------

type PackedMetricBase = {
  id: string;
  label: string;
  frameNumber: number[];
  time: number[];
  runSampleCount: number[];
  timeSampleCount: number[];
};

type PackedDistributionMetric = PackedMetricBase & {
  outputType: "distribution";
  binExtent?: BinExtent;
  /** Every bin value any frame has, ascending. */
  binValues: number[];
  /** One row of frequencies per frame, aligned with `binValues`. */
  counts: number[][];
};

type PackedScalarMetric = PackedMetricBase & {
  outputType: "scalar";
  value: (number | null)[];
  frameValue: (number | null)[];
  timeValue: (number | null)[];
  runAggregate: {
    count: number[];
    sum: number[];
    min: (number | null)[];
    max: (number | null)[];
    last: (number | null)[];
  };
  aggregateRuns: ScalarFrame["aggregateRuns"];
  aggregateTime: ScalarFrame["aggregateTime"];
};

export type PackedMetric = PackedDistributionMetric | PackedScalarMetric;

export type PackedRun = Omit<StoredRun, "metricFrames"> & {
  readonly metrics: readonly PackedMetric[];
};

const packMetric = (frames: readonly MetricFrame[]): PackedMetric | null => {
  const [first] = frames;
  if (!first) return null;
  const base: PackedMetricBase = {
    id: first.metricId,
    label: first.label,
    frameNumber: frames.map(({ frameNumber }) => frameNumber),
    time: frames.map(({ time }) => time),
    runSampleCount: frames.map(({ runSampleCount }) => runSampleCount),
    timeSampleCount: frames.map(({ timeSampleCount }) => timeSampleCount),
  };
  if (first.outputType === "scalar") {
    const scalars = frames.filter(
      (frame): frame is ScalarFrame => frame.outputType === "scalar",
    );
    return {
      ...base,
      outputType: "scalar",
      value: scalars.map(({ value }) => value),
      frameValue: scalars.map(({ frameValue }) => frameValue),
      timeValue: scalars.map(({ timeValue }) => timeValue),
      runAggregate: {
        count: scalars.map(({ runAggregate }) => runAggregate.count),
        sum: scalars.map(({ runAggregate }) => runAggregate.sum),
        min: scalars.map(({ runAggregate }) => runAggregate.min),
        max: scalars.map(({ runAggregate }) => runAggregate.max),
        last: scalars.map(({ runAggregate }) => runAggregate.last),
      },
      aggregateRuns: first.aggregateRuns,
      aggregateTime: first.aggregateTime,
    };
  }
  const distributions = frames.filter(isDistributionFrame);
  const binValues = [
    ...new Set(
      distributions.flatMap(({ bins }) => bins.map(([value]) => value)),
    ),
  ].sort((left, right) => left - right);
  const column = new Map(binValues.map((value, index) => [value, index]));
  return {
    ...base,
    outputType: "distribution",
    ...(first.binExtent ? { binExtent: first.binExtent } : {}),
    binValues,
    counts: distributions.map(({ bins }) => {
      const row = new Array<number>(binValues.length).fill(0);
      for (const [value, frequency] of bins) {
        row[column.get(value) ?? 0] = frequency;
      }
      return row;
    }),
  };
};

/** The copy column by column: each metric's bin values once, and a row of counts per frame. */
export const packRun = (stored: StoredRun): PackedRun => {
  const { metricFrames, ...rest } = stored;
  return {
    ...rest,
    metrics: [...framesByMetric(metricFrames).values()].flatMap((frames) => {
      const packed = packMetric(frames);
      return packed ? [packed] : [];
    }),
  };
};

const expandMetric = (metric: PackedMetric): MetricFrame[] =>
  metric.time.map((time, index): MetricFrame => {
    const base = {
      metricId: metric.id,
      label: metric.label,
      frameNumber: metric.frameNumber[index] ?? index,
      time,
      runSampleCount: metric.runSampleCount[index] ?? 0,
      timeSampleCount: metric.timeSampleCount[index] ?? 0,
    };
    if (metric.outputType === "scalar") {
      const { runAggregate } = metric;
      return {
        ...base,
        outputType: "scalar",
        value: metric.value[index] ?? null,
        frameValue: metric.frameValue[index] ?? null,
        timeValue: metric.timeValue[index] ?? null,
        runAggregate: {
          count: runAggregate.count[index] ?? 0,
          sum: runAggregate.sum[index] ?? 0,
          min: runAggregate.min[index] ?? null,
          max: runAggregate.max[index] ?? null,
          last: runAggregate.last[index] ?? null,
        },
        aggregateRuns: metric.aggregateRuns,
        aggregateTime: metric.aggregateTime,
      };
    }
    const row = metric.counts[index] ?? [];
    return {
      ...base,
      outputType: "distribution",
      bins: metric.binValues.flatMap((value, column) => {
        const frequency = row[column] ?? 0;
        return frequency > 0 ? [[value, frequency] as const] : [];
      }),
      ...(metric.binExtent ? { binExtent: metric.binExtent } : {}),
      value: null,
      frameValue: null,
      timeValue: null,
    };
  });

/** The packed copy back to frames the chart draws. */
export const expandRun = (packed: PackedRun): StoredRun => {
  const { metrics, ...rest } = packed;
  return { ...rest, metricFrames: metrics.flatMap(expandMetric) };
};

const jsonBytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * The packed copy of a settled run within `byteLimit` bytes of JSON: at the
 * default time points if they fit, otherwise at the most time points, the
 * same for every metric, that fit. A run that doesn't fit even at two points
 * a metric is packed at two.
 */
export const packRunWithin = (
  source: RunSource,
  { byteLimit = defaultByteLimit }: { byteLimit?: number } = {},
): PackedRun => {
  const packAt = (maxPoints: number): PackedRun => {
    const stored = reduceRun(source, { maxPoints });
    return packRun({
      ...stored,
      reduction: { ...stored.reduction, byteLimit },
    });
  };
  const atDefault = packAt(defaultMaxPoints);
  if (jsonBytes(atDefault) <= byteLimit) return atDefault;
  // The largest point count that fits, by bisection: size grows with points.
  let fits = packAt(2);
  let low = 2;
  let high = defaultMaxPoints - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const packed = packAt(middle);
    if (jsonBytes(packed) <= byteLimit) {
      fits = packed;
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return fits;
};
