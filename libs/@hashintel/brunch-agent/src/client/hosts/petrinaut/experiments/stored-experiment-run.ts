/**
 * The reduced copy of a settled experiment run that is kept with the run's
 * result, from which a card redraws Petrinaut's chart after a reload.
 *
 * `reduceRun` keeps a bounded number of time points per metric and rebins
 * each distribution onto one lattice, so the copy's frames are still the
 * chart's frames. `packRun` stores the same copy column by column, and
 * `expandRun` gives back the frames to draw. `packRunWithin` lowers the time
 * points of every metric alike until the packed copy fits a byte limit, and
 * says whether it could.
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
    /** The packed copy's size in bytes of JSON, this field included, when `packRunWithin` packed it. */
    readonly packedBytes?: number;
    /** Frames each metric had before striding. */
    readonly sourceFrames: Readonly<Record<string, number>>;
    readonly binning: Readonly<Record<string, MetricBinning>>;
  };
};

const defaultMaxPoints = 100;
/** The fewest time points a metric keeps: its first and last. */
const minPoints = 2;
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
  /** Significant digits of every stored real number but times and bin values. */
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
      /** Bin `k` spans `[label − half, label + half)`, its label `origin + k * width + half`. */
      labels: number[];
      half: number;
    };

/**
 * One plan per metric, so every kept frame shares a lattice. A metric with
 * no more distinct values than `bins` keeps its bins. Otherwise at most
 * `bins` equal-width bins over the kept frames' range, each labelled by its
 * centre. A metric whose values are all whole numbers gets an odd
 * whole-number width, so each centre is a whole number too. Otherwise the
 * origin and width are decimals three digits finer than the width, so the
 * labels are exact to that precision, stay distinct however far from zero
 * the values sit, and neighbouring bins meet.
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
      labels: Array.from(
        { length: Math.ceil(values / width) },
        (_, index) => min + index * width + (width - 1) / 2,
      ),
      half: width / 2,
    };
  }
  const exponent = Math.floor(Math.log10((max - min) / bins)) - 2;
  const step = 10 ** exponent;
  /** `value` to `decimals` places, beyond which a lattice number is float noise. */
  const toPlaces = (value: number, decimals: number) =>
    Number(value.toFixed(Math.min(100, Math.max(0, decimals))));
  const origin = toPlaces(Math.floor(min / step) * step, -exponent);
  const width = toPlaces(
    Math.ceil((max - origin) / bins / step) * step,
    -exponent,
  );
  // A centre is a multiple of half a step: one place more.
  return {
    kind: "rebinned",
    origin,
    width,
    labels: Array.from({ length: bins }, (_, index) =>
      toPlaces(origin + (index + 0.5) * width, 1 - exponent),
    ),
    half: toPlaces(width / 2, 1 - exponent),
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
  const counts = new Array<number>(plan.labels.length).fill(0);
  for (const [value, frequency] of frame.bins) {
    const index = Math.min(
      plan.labels.length - 1,
      Math.max(0, Math.floor((value - plan.origin) / plan.width)),
    );
    counts[index] = (counts[index] ?? 0) + frequency;
  }
  return {
    ...base,
    bins: mergeBins(
      counts.map((frequency, index) => [plan.labels[index] ?? 0, frequency]),
    ),
    binExtent: { below: plan.half, above: plan.half },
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
          : reduceDistributionFrame(frame, plan),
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

/** A packed copy whose size is recorded. */
type SizedPackedRun = PackedRun & {
  readonly reduction: { readonly packedBytes: number };
};

/**
 * The packed copy with its own size recorded, that field's digits included.
 * It is serialised once, with a one-digit size: the size it records differs
 * from that one only by its extra digits.
 */
const withPackedBytes = (packed: PackedRun): SizedPackedRun => {
  const withSize = (packedBytes: number): SizedPackedRun => ({
    ...packed,
    reduction: { ...packed.reduction, packedBytes },
  });
  const oneDigitBytes = jsonBytes(withSize(0));
  let packedBytes = oneDigitBytes;
  for (;;) {
    const bytes = oneDigitBytes - 1 + String(packedBytes).length;
    if (bytes === packedBytes) return withSize(packedBytes);
    packedBytes = bytes;
  }
};

export type PackedRunWithin = {
  readonly packed: PackedRun;
  /** Whether `packed` is within the byte limit. */
  readonly fits: boolean;
};

/**
 * How far above the estimated count the scan starts: a copy's size is near
 * linear in its time points, but rebinning can make a copy at more points
 * smaller than the line expects.
 */
const estimateSlack = { share: 1.1, points: 5 };

/**
 * The packed copy of a settled run within `byteLimit` bytes of JSON, at the
 * most time points, the same for every metric, that fit at or below an
 * estimated start. The copies at 100 and at two points give a line through
 * size and count; the scan goes down one count at a time from a slack above
 * where that line meets the limit. Size doesn't always grow with the points
 * (rebinning can shrink a copy), so every count below the start is tried.
 * The start is an estimate, not a bound: a frame kept only at some counts
 * changes the binning, so a copy above the start can be smaller than the line
 * predicts, and a run may keep fewer points than would fit. Every returned
 * copy is measured, so one that `fits` is never over the limit. A run that
 * fits at no count tried, such as an optimisation whose visited points alone
 * exceed the limit, is packed at two points a metric, and `fits` is false.
 */
export const packRunWithin = (
  source: RunSource,
  { byteLimit = defaultByteLimit }: { byteLimit?: number } = {},
): PackedRunWithin => {
  const packAt = (maxPoints: number) =>
    withPackedBytes(packRun(reduceRun(source, { maxPoints })));
  const bytesOf = (packed: SizedPackedRun) => packed.reduction.packedBytes;
  const most = packAt(defaultMaxPoints);
  if (bytesOf(most) <= byteLimit) return { packed: most, fits: true };
  const fewest = packAt(minPoints);
  // Every count's copy holds at least what one without metrics does.
  if (jsonBytes({ ...fewest, metrics: [] }) > byteLimit) {
    return { packed: fewest, fits: false };
  }
  const bytesPerPoint =
    (bytesOf(most) - bytesOf(fewest)) / (defaultMaxPoints - minPoints);
  const estimate =
    bytesPerPoint > 0
      ? minPoints + (byteLimit - bytesOf(fewest)) / bytesPerPoint
      : defaultMaxPoints;
  const start = Math.min(
    defaultMaxPoints - 1,
    Math.ceil(estimate * estimateSlack.share) + estimateSlack.points,
  );
  for (let maxPoints = start; maxPoints > minPoints; maxPoints--) {
    const packed = packAt(maxPoints);
    if (bytesOf(packed) <= byteLimit) return { packed, fits: true };
  }
  return { packed: fewest, fits: bytesOf(fewest) <= byteLimit };
};
