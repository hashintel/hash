/**
 * A settled experiment run summarised for the model, as one Markdown string:
 * how each metric's mean moved, a table of the first three metrics over
 * time, and for an optimisation the points it tried. Its statistics are
 * Petrinaut's own, so the model reads the numbers the chart draws.
 */
import {
  framesByMetric,
  type MetricFrame,
  type ParameterAxis,
  roundTo,
  type RunSource,
} from "./experiment-run-source";
import {
  axisValueAt,
  meanFromBins,
  percentileFromBins,
} from "./petrinaut-run-statistics";

import type {
  PetrinautExperimentRequest,
  PetrinautExperimentResult,
} from "@hashintel/petrinaut-core";

const significantDigits = 4;
/** Times the table samples a metric at, first and last included. */
const tableTimes = 9;
/** Metrics that get a table; every metric gets its line. */
const tabledMetrics = 3;
/** Best and worst points an optimisation lists. */
const listedPoints = 5;
/**
 * How the mean ends, read over the last quarter of the span against a
 * least-squares line through it. Its trend is how far the line moves there;
 * its noise is the standard deviation of the means about the line. Its shift
 * is how far the last quarter's average lies from the quarter before's; the
 * shift's standard error comes from the noise about each quarter's own line,
 * pooled, and the last quarter's slope's from the noise about its line alone.
 *
 * - "still rising" or "still falling": the trend exceeds `trendOverNoise`
 *   times the noise and `trendFloor` of the mean's whole range, and the mean
 *   itself moves that way across the quarter by more than `trendOverNoise`
 *   times the noise. The last test keeps a full wave, which a straight line
 *   fits with a steep slope, from reading as a trend. Or else the shift
 *   exceeds `shiftOverError` times its standard error and `trendFloor` of the
 *   whole range: the level is still moving, though noise hides it within one
 *   quarter. The shift is the evidence of movement, so only a clear contrary
 *   sign overrides it: the last quarter's own line falling short of the rate
 *   the shift implies between the quarters by more than `shortfallOverError`
 *   times that shortfall's standard error, as a rise that ended before the
 *   last quarter leaves it.
 * - "settled": otherwise, when the mean stays within `settledShare` of its
 *   whole range over the quarter, or when its variation there is jagged: its
 *   variance about the quarter's average is under `swingOverNoise` times what
 *   noise alone gives, read from the steps between neighbouring means (half
 *   their mean square). Noise about a level has a variance near that; a
 *   swing, sampled finely, varies far more than its steps are rough.
 * - "fluctuates": otherwise. It swings by more than noise does, without a
 *   trend or a shift.
 */
const trendOverNoise = 2;
const trendFloor = 0.01;
const shiftOverError = 3;
const shortfallOverError = 3;
const settledShare = 0.1;
const swingOverNoise = 4;

const format = (value: number | null): string =>
  value === null ? "–" : String(roundTo(value, significantDigits));

const frameMean = (frame: MetricFrame): number | null =>
  frame.outputType === "scalar" ? frame.value : meanFromBins(frame.bins);

const framePercentile = (frame: MetricFrame, fraction: number): number | null =>
  frame.outputType === "scalar"
    ? null
    : percentileFromBins(frame.bins, fraction);

type MeanAt = { time: number; mean: number };

/** The frame nearest `time`. */
const frameNear = (
  frames: readonly MetricFrame[],
  time: number,
): MetricFrame | undefined =>
  frames.reduce<MetricFrame | undefined>(
    (nearest, frame) =>
      nearest === undefined ||
      Math.abs(frame.time - time) < Math.abs(nearest.time - time)
        ? frame
        : nearest,
    undefined,
  );

/**
 * The least-squares line of the means over time, with its spread: the sum of
 * squared distances of the times from their average.
 */
const lineOf = (
  points: readonly MeanAt[],
): { slope: number; intercept: number; spread: number } | null => {
  if (points.length < 2) return null;
  const meanTime =
    points.reduce((sum, { time }) => sum + time, 0) / points.length;
  const meanMean =
    points.reduce((sum, { mean }) => sum + mean, 0) / points.length;
  let covariance = 0;
  let variance = 0;
  for (const { time, mean } of points) {
    covariance += (time - meanTime) * (mean - meanMean);
    variance += (time - meanTime) ** 2;
  }
  if (variance === 0) return null;
  const slope = covariance / variance;
  return { slope, intercept: meanMean - slope * meanTime, spread: variance };
};

/** The sum of squared distances of the means from `line`. */
const squaresAbout = (
  points: readonly MeanAt[],
  { slope, intercept }: { slope: number; intercept: number },
): number =>
  points.reduce(
    (sum, { time, mean }) => sum + (mean - (intercept + slope * time)) ** 2,
    0,
  );

const averageOf = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/**
 * How far the last quarter's average lies from the quarter before's, and how
 * far the last quarter's own slope falls short, in the shift's direction, of
 * the rate the shift implies between the quarters' average times.
 *
 * The shift's standard error rests on the noise about both quarters' own
 * lines, pooled. The shortfall's adds the slope's, which rests on the noise
 * about the last quarter's line alone: the quarter before may hold a bend a
 * line can't follow, such as the end of a rise, and that misfit is not noise
 * in the last quarter's slope.
 *
 * Null when the quarter before has fewer than two means or the last fewer
 * than three: two means fit their line exactly and leave no noise to judge
 * the last quarter's slope by. The trend over that quarter still reads its
 * ending.
 */
const shiftOf = (
  previous: readonly MeanAt[],
  last: readonly MeanAt[],
): {
  shift: number;
  error: number;
  shortfall: number;
  shortfallError: number;
} | null => {
  const previousLine = lineOf(previous);
  const lastLine = lineOf(last);
  if (previousLine === null || lastLine === null || last.length < 3)
    return null;
  const lastSquares = squaresAbout(last, lastLine);
  const variance =
    (squaresAbout(previous, previousLine) + lastSquares) /
    (previous.length + last.length - 4);
  const shift =
    averageOf(last.map(({ mean }) => mean)) -
    averageOf(previous.map(({ mean }) => mean));
  const error = Math.sqrt(variance * (1 / previous.length + 1 / last.length));
  const between =
    averageOf(last.map(({ time }) => time)) -
    averageOf(previous.map(({ time }) => time));
  return {
    shift,
    error,
    shortfall: Math.sign(shift) * (shift / between - lastLine.slope),
    // The slope is independent of the last quarter's average, so of the shift.
    shortfallError: Math.sqrt(
      (error / between) ** 2 +
        lastSquares / (last.length - 2) / lastLine.spread,
    ),
  };
};

/** How the mean ends, as the constants above define each word. */
const endingOf = (
  means: readonly MeanAt[],
  range: number,
  start: number,
  end: number,
): string | null => {
  const span = end - start;
  if (span <= 0) return null;
  if (range === 0) return "settled";
  const lastQuarter = means.filter(({ time }) => time >= start + 0.75 * span);
  const first = lastQuarter[0];
  const last = lastQuarter.at(-1);
  const line = lineOf(lastQuarter);
  if (!first || !last || line === null) return null;
  const trend = line.slope * (last.time - first.time);
  const noise = Math.sqrt(squaresAbout(lastQuarter, line) / lastQuarter.length);
  const net = last.mean - first.mean;
  if (
    Math.abs(trend) > trendOverNoise * noise &&
    Math.abs(trend) > trendFloor * range &&
    Math.sign(net) === Math.sign(trend) &&
    Math.abs(net) > trendOverNoise * noise
  )
    return trend > 0 ? "still rising" : "still falling";
  const shifted = shiftOf(
    means.filter(
      ({ time }) => time >= start + 0.5 * span && time < start + 0.75 * span,
    ),
    lastQuarter,
  );
  if (
    shifted !== null &&
    Math.abs(shifted.shift) > shiftOverError * shifted.error &&
    Math.abs(shifted.shift) > trendFloor * range &&
    shifted.shortfall <= shortfallOverError * shifted.shortfallError
  )
    return shifted.shift > 0 ? "still rising" : "still falling";
  const quarterMeans = lastQuarter.map(({ mean }) => mean);
  const quarterRange = Math.max(...quarterMeans) - Math.min(...quarterMeans);
  if (quarterRange < settledShare * range) return "settled";
  const quarterAverage = averageOf(quarterMeans);
  const variance = averageOf(
    quarterMeans.map((mean) => (mean - quarterAverage) ** 2),
  );
  const steps = quarterMeans
    .slice(1)
    .map((mean, index) => (mean - (quarterMeans[index] ?? mean)) ** 2);
  const noiseVariance = steps.length === 0 ? 0 : averageOf(steps) / 2;
  return variance < swingOverNoise * noiseVariance ? "settled" : "fluctuates";
};

const metricLine = (
  label: string,
  frames: readonly MetricFrame[],
  unit: string,
): string => {
  const first = frames[0];
  const last = frames.at(-1);
  if (!first || !last) return `**${label}**: no frames.`;
  const means = frames.flatMap((frame): MeanAt[] => {
    const mean = frameMean(frame);
    return mean === null ? [] : [{ time: frame.time, mean }];
  });
  const firstMean = means[0];
  const lastMean = means.at(-1);
  if (!firstMean || !lastMean)
    return `**${label}** (${first.outputType}): no samples.`;
  let lowest = firstMean;
  let highest = firstMean;
  for (const point of means) {
    if (point.mean < lowest.mean) lowest = point;
    if (point.mean > highest.mean) highest = point;
  }
  const runs = frames.reduce(
    (most, frame) => Math.max(most, frame.runSampleCount),
    0,
  );
  const ending = endingOf(
    means,
    highest.mean - lowest.mean,
    first.time,
    last.time,
  );
  return (
    `**${label}** (${first.outputType}, ${runs} runs, ${unit} ${format(first.time)}–${format(last.time)}): ` +
    `mean ${format(firstMean.mean)} → ${format(lastMean.mean)}, ` +
    `min ${format(lowest.mean)} at ${format(lowest.time)}, ` +
    `max ${format(highest.mean)} at ${format(highest.time)}` +
    (ending === null ? "." : `; ${ending}.`)
  );
};

const metricTable = (
  frames: readonly MetricFrame[],
  unit: string,
): string[] => {
  const start = frames[0]?.time ?? 0;
  const end = frames.at(-1)?.time ?? 0;
  const rows: string[] = [];
  let previous: MetricFrame | undefined;
  for (let i = 0; i < tableTimes; i++) {
    const frame = frameNear(
      frames,
      start + ((end - start) * i) / (tableTimes - 1),
    );
    if (!frame || frame === previous) continue;
    previous = frame;
    rows.push(
      `| ${[
        frame.time,
        frameMean(frame),
        framePercentile(frame, 0.1),
        framePercentile(frame, 0.5),
        framePercentile(frame, 0.9),
      ]
        .map(format)
        .join(" | ")} |`,
    );
  }
  return [
    `| ${unit} | mean | p10 | p50 | p90 |`,
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ];
};

type Optimisation = Extract<
  PetrinautExperimentRequest["execution"],
  { mode: "optimize" }
>;

/**
 * The distinct points an optimisation visited, best first; ties in visit
 * order. A point's runs are those behind its objective value, on the last
 * frame that carries samples, not every run it completed.
 */
const rankedPoints = (
  source: RunSource,
  { objectiveMetricId, direction }: Optimisation,
) => {
  const points = (source.sweep?.visited ?? []).flatMap((cell, visit) => {
    const value = cell.means[objectiveMetricId];
    const runs = cell.sampleCounts[objectiveMetricId];
    if (value === undefined || runs === undefined) return [];
    const parameters = source.parameterAxes.map((axis) => {
      const position = cell.position[axis.identifier];
      return position === undefined ? null : axisValueAt(axis, position);
    });
    return [
      {
        position: cell.position,
        parameters,
        value,
        runs,
        visit,
      },
    ];
  });
  const sign = direction === "minimize" ? 1 : -1;
  return points.sort(
    (left, right) =>
      sign * (left.value - right.value) || left.visit - right.visit,
  );
};

type RankedPoint = ReturnType<typeof rankedPoints>[number];

/** Whether the record's selection, whose frames it holds, is exactly `point`. */
const isSelected = (source: RunSource, point: RankedPoint): boolean =>
  source.sweep !== null &&
  source.parameterAxes.every(({ identifier }) => {
    const range = source.sweep?.selection[identifier];
    const position = point.position[identifier];
    return (
      range !== undefined && range.from === position && range.to === position
    );
  });

const optimisationLines = (
  source: RunSource,
  { objectiveMetricId, direction }: Optimisation,
  ranked: readonly RankedPoint[],
): string[] => {
  const objective =
    source.metricSpecs.find(({ id }) => id === objectiveMetricId)?.label ??
    objectiveMetricId;
  const axisName = (axis: ParameterAxis) => axis.label ?? axis.identifier;
  const ranges = source.parameterAxes
    .map(
      (axis) =>
        `${axisName(axis)} ${format(axis.min)}–${format(axis.max)}${axis.integer ? " (whole numbers)" : ""}`,
    )
    .join(", ");
  const lines = [
    `**Optimisation**: ${direction === "minimize" ? "minimise" : "maximise"} ${objective} over ${ranges}; ${ranked.length} distinct points tried.`,
  ];
  const [best] = ranked;
  if (!best) return lines;
  const named = (point: RankedPoint) =>
    source.parameterAxes
      .map(
        (axis, index) =>
          `${axisName(axis)} ${format(point.parameters[index] ?? null)}`,
      )
      .join(", ");
  lines.push(
    "",
    `Best: ${named(best)}, ${objective} ${format(best.value)} from the ${best.runs} runs at the last frame with samples of ${objective}.`,
  );
  const row = (point: RankedPoint, rank: number) =>
    `| ${[
      String(rank),
      ...point.parameters.map(format),
      format(point.value),
      String(point.runs),
    ].join(" | ")} |`;
  const names = source.parameterAxes.map(axisName);
  const header = [
    "",
    `| rank | ${names.join(" | ")} | ${objective} | runs at last sampled frame |`,
    `| --- | ${names.map(() => "---").join(" | ")} | --- | --- |`,
  ];
  if (ranked.length <= 2 * listedPoints) {
    lines.push(
      ...header,
      ...ranked.map((point, index) => row(point, index + 1)),
    );
    return lines;
  }
  const worst = ranked.slice(-listedPoints);
  lines.push(
    ...header,
    ...ranked
      .slice(0, listedPoints)
      .map((point, index) => row(point, index + 1)),
    `| … | ${names.map(() => "").join(" | ")} |  |  |`,
    ...worst.map((point, index) =>
      row(point, ranked.length - listedPoints + index + 1),
    ),
  );
  return lines;
};

/**
 * The model's summary of a settled run. `execution` is the parsed request's:
 * an optimisation's objective and direction come from it, since the record
 * doesn't hold them.
 */
export const summariseRun = (
  source: RunSource,
  execution: PetrinautExperimentRequest["execution"],
): string => {
  const unit = source.clock === "time" ? "t" : "step";
  const optimisation = execution.mode === "optimize" ? execution : null;
  const ranked = optimisation ? rankedPoints(source, optimisation) : [];
  const [best] = ranked;
  const byMetric = framesByMetric(source.metricFrames);
  const seriesPoint = best && isSelected(source, best) ? "best" : "selected";
  const lines = [
    !optimisation
      ? `**${source.name}**, ${source.runCount} runs.`
      : optimisation.runsPerStep === source.runCount
        ? `**${source.name}**, ${source.runCount} runs per point; the series below are the ${seriesPoint} point's.`
        : `**${source.name}**, ${optimisation.runsPerStep} runs per point searched; the series below are the ${seriesPoint} point's, over ${source.runCount} runs.`,
  ];
  source.metricSpecs.forEach(({ id, label }, index) => {
    const frames = byMetric.get(id) ?? [];
    lines.push("", metricLine(label, frames, unit));
    if (index < tabledMetrics && frames.length > 0) {
      lines.push("", ...metricTable(frames, unit));
    }
  });
  if (optimisation)
    lines.push("", ...optimisationLines(source, optimisation, ranked));
  return lines.join("\n");
};

/**
 * A short summary of a settled run from its result's own fields, for when
 * `summariseRun` throws: each metric's value as the result reports it, and an
 * optimisation's objective value.
 */
export const summariseResult = (result: PetrinautExperimentResult): string =>
  [
    `**${result.name}**, ${result.runsCompleted} runs. The run finished, but its full summary could not be built; these are the metric values its result reports.`,
    "",
    ...result.metrics.map(
      ({ label, value }) => `- **${label}**: ${format(value)}`,
    ),
    ...(result.optimization
      ? [`- **Objective value**: ${format(result.optimization.objectiveValue)}`]
      : []),
  ].join("\n");
