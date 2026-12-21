/**
 * PROTOTYPE: generated results for a question-first dashboard.
 *
 * A "Compare values" dashboard needs every candidate run in the one
 * scenario; a "Stress-test values" dashboard needs the one candidate run in
 * every scenario. Neither run exists yet (creating a dashboard starts no
 * simulation), so the cards draw results generated here: deterministic from
 * the candidate's values and the scenario's name, shaped like the metric
 * frames an experiment records, and different enough between candidates and
 * scenarios that the cards read as they would with real data.
 */
import { createRandom, gaussian } from "./sample-random";

import type {
  DashboardCandidate,
  DashboardConstraintRef,
  DashboardLever,
  DashboardScenarioRef,
  DashboardStudy,
} from "../../../../../../react/dashboards/context";

const RUN_COUNT = 80;
const FRAME_COUNT = 40;
const MAX_TIME = 52;

/** A hash of `text` in [0, 1). */
export const hashUnit = (text: string): number => {
  // A multiplicative hash kept below 2^31 so the arithmetic stays exact.
  let hash = 7;
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) % 2147483647;
  }
  // 3 Lehmer steps so texts that differ only in their last character
  // (`metric:0` vs `metric:3`) land far apart.
  for (let step = 0; step < 3; step += 1) {
    hash = (hash * 48271) % 2147483647;
  }
  return hash / 2147483647;
};

type MetricShape = { start: number; end: number; spread: number };

/** A base curve per metric; the scale grows with the index so no 2 metrics read alike. */
const shapeForIndex = (index: number): MetricShape => {
  const scale = 1 + hashUnit(`metric:${index}`) * 2.5;
  switch (index % 3) {
    case 0:
      return { start: 12 * scale, end: 20 * scale, spread: 3 * scale };
    case 1:
      return { start: 2 * scale, end: 9 * scale, spread: 2.5 * scale };
    default:
      return { start: 5 * scale, end: 14 * scale, spread: 1.5 * scale };
  }
};

const STRESS_WORDS =
  /surge|outage|fragile|peak|strike|failure|disruption|shortage|delay|late/i;

/** How hard a scenario is on every metric: 0.85–1.35, more for a scenario named after a disruption. */
export const scenarioMultiplier = (scenario: DashboardScenarioRef): number =>
  0.85 +
  hashUnit(`scenario:${scenario.name}`) * 0.5 +
  (STRESS_WORDS.test(scenario.name) ? 0.25 : 0);

/** A candidate's pull on one metric: ±18 %, from its values. */
const candidateEffect = (
  candidate: DashboardCandidate,
  metricIndex: number,
): number =>
  (hashUnit(
    `candidate:${JSON.stringify(candidate.values)}:${candidate.source.kind}:${metricIndex}`,
  ) -
    0.5) *
  0.36;

export type StudyBoxStats = {
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
};

export type StudyMetricResult = {
  mean: number;
  /** Five-number summary of the run values. */
  box: StudyBoxStats;
  timeline: { time: number; value: number }[];
  /** Run values binned: [value, count][] sorted by value. */
  bins: [number, number][];
};

/** Quantile of a sorted sample, by linear interpolation. */
const quantile = (sorted: readonly number[], share: number): number => {
  const position = (sorted.length - 1) * share;
  const low = Math.floor(position);
  const high = Math.ceil(position);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low);
};

export type StudyCell = {
  candidate: DashboardCandidate;
  scenario: DashboardScenarioRef;
  metrics: Record<string, StudyMetricResult>;
  /** Share of runs (0..1) that held each constraint. */
  passRates: Record<string, number>;
};

const metricResult = (
  candidate: DashboardCandidate,
  scenario: DashboardScenarioRef,
  metricIndex: number,
): StudyMetricResult => {
  const shape = shapeForIndex(metricIndex);
  const multiplier = scenarioMultiplier(scenario);
  const effect = candidateEffect(candidate, metricIndex);
  const mean = shape.end * multiplier * (1 + effect);
  const sd = shape.spread * multiplier * (1 + Math.abs(effect));
  const random = createRandom(
    Math.floor(
      hashUnit(`${candidate.id}:${scenario.id}:${metricIndex}`) * 1e9,
    ) + 1,
  );
  const start = shape.start * multiplier;
  const timeline = Array.from({ length: FRAME_COUNT }, (_, frame) => {
    const progress = frame / (FRAME_COUNT - 1);
    const eased = 1 - (1 - progress) ** 2;
    return {
      time: progress * MAX_TIME,
      value: Math.max(
        0,
        start + (mean - start) * eased + gaussian(random) * sd * 0.12,
      ),
    };
  });
  const step = Math.max(0.5, Math.round((sd / 4) * 2) / 2);
  const histogram = new Map<number, number>();
  const runValues: number[] = [];
  for (let run = 0; run < RUN_COUNT; run += 1) {
    const value =
      Math.max(0, Math.round((mean + gaussian(random) * sd) / step)) * step;
    runValues.push(value);
    histogram.set(value, (histogram.get(value) ?? 0) + 1);
  }
  runValues.sort((left, right) => left - right);
  return {
    mean,
    box: {
      min: runValues[0]!,
      q1: quantile(runValues, 0.25),
      median: quantile(runValues, 0.5),
      q3: quantile(runValues, 0.75),
      max: runValues[runValues.length - 1]!,
    },
    timeline,
    bins: [...histogram.entries()].sort(([a], [b]) => a - b),
  };
};

const passRate = (
  candidate: DashboardCandidate,
  scenario: DashboardScenarioRef,
  constraint: DashboardConstraintRef,
): number => {
  const multiplier = scenarioMultiplier(scenario);
  const own = hashUnit(
    `pass:${JSON.stringify(candidate.values)}:${constraint.id}`,
  );
  // Most candidates hold in a calm scenario; harsher scenarios erode the rate.
  const rate = 1 - own * 0.07 - Math.max(0, multiplier - 1.2) * 0.6;
  return Math.min(1, Math.max(0.4, Math.round(rate * 1000) / 1000));
};

const cell = (
  study: DashboardStudy,
  candidate: DashboardCandidate,
  scenario: DashboardScenarioRef,
): StudyCell => ({
  candidate,
  scenario,
  metrics: Object.fromEntries(
    study.metrics.map((metric, index) => [
      metric.id,
      metricResult(candidate, scenario, index),
    ]),
  ),
  passRates: Object.fromEntries(
    study.constraints.map((constraint) => [
      constraint.id,
      passRate(candidate, scenario, constraint),
    ]),
  ),
});

/**
 * Every candidate × scenario pair the study runs: the candidates in the
 * fixed scenario for a comparison, the candidate in each scenario for a
 * stress test.
 */
export const studyCells = (study: DashboardStudy): StudyCell[] => {
  if (study.question === "compare") {
    const scenario = study.scenario ?? { id: "", name: "No scenario" };
    return study.candidates.map((candidate) =>
      cell(study, candidate, scenario),
    );
  }
  const candidate = study.candidates[0];
  return candidate === undefined
    ? []
    : study.scenarios.map((scenario) => cell(study, candidate, scenario));
};

/** True when the cell held every constraint at its pass threshold. */
/** A rate holds when the whole percentage the table shows reaches the threshold. */
export const rateHolds = (rate: number, passThreshold: number): boolean =>
  Math.round(rate * 100) >= Math.round(passThreshold * 100);

export const cellPasses = (study: DashboardStudy, entry: StudyCell): boolean =>
  study.constraints.every((constraint) =>
    rateHolds(entry.passRates[constraint.id] ?? 1, constraint.passThreshold),
  );

/** The objective's mean in a cell. */
export const cellObjective = (
  study: DashboardStudy,
  entry: StudyCell,
): number | null => entry.metrics[study.objective.metricId]?.mean ?? null;

/** Better objective first: lower when minimising. */
export const compareObjectives = (
  study: DashboardStudy,
  left: number,
  right: number,
): number =>
  study.objective.direction === "minimize" ? left - right : right - left;

/**
 * The comparison's winner: the candidate with the best objective among those
 * that pass every constraint; null when none passes or nothing ran.
 */
export const bestCell = (
  study: DashboardStudy,
  cells: readonly StudyCell[],
): StudyCell | null =>
  cells
    .filter((entry) => cellPasses(study, entry))
    .toSorted((left, right) =>
      compareObjectives(
        study,
        cellObjective(study, left) ?? Number.POSITIVE_INFINITY,
        cellObjective(study, right) ?? Number.POSITIVE_INFINITY,
      ),
    )[0] ?? null;

export type RangePoint = {
  /** The swept condition's value. */
  x: number;
  /** The lowest pass rate across the constraints at that value, 0..1. */
  passRate: number;
  objective: number;
};

export type RangeCurve = {
  points: RangePoint[];
  /** The condition value where the pass rate first drops below the threshold; null when it never does. */
  breakAt: number | null;
  threshold: number;
};

/**
 * A stress test's sweep of one condition: pass rate falls off past a
 * breaking point that depends on the candidate's values.
 */
export const rangeCurve = (study: DashboardStudy): RangeCurve | null => {
  const { range } = study;
  const candidate = study.candidates[0];
  if (range === null || candidate === undefined || range.steps < 2) {
    return null;
  }
  const threshold =
    study.constraints.length === 0
      ? 0.95
      : Math.max(...study.constraints.map((entry) => entry.passThreshold));
  const own = hashUnit(`range:${JSON.stringify(candidate.values)}`);
  const span = range.to - range.from;
  const breakpoint = range.from + span * (0.4 + own * 0.35);
  const width = Math.abs(span) * 0.06 || 1;
  const firstScenario = study.scenarios[0] ?? { id: "", name: "Range" };
  const baseObjective =
    cell(study, candidate, firstScenario).metrics[study.objective.metricId]
      ?.mean ?? 0;
  const points = Array.from({ length: range.steps }, (_, index) => {
    const x = range.from + (span * index) / (range.steps - 1);
    const rate = 0.995 / (1 + Math.exp((x - breakpoint) / width));
    return {
      x,
      passRate: Math.round(rate * 1000) / 1000,
      objective: baseObjective * (1 + (0.4 * (x - range.from)) / (span || 1)),
    };
  });
  let breakAt: number | null = null;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]!;
    const current = points[index]!;
    if (previous.passRate >= threshold && current.passRate < threshold) {
      const share =
        (previous.passRate - threshold) /
        (previous.passRate - current.passRate || 1);
      breakAt = previous.x + (current.x - previous.x) * share;
      break;
    }
  }
  if (breakAt === null && points[0] !== undefined) {
    breakAt = points[0].passRate < threshold ? points[0].x : null;
  }
  return { points, breakAt, threshold };
};

export const formatLeverValue = (
  value: number | undefined,
  lever?: DashboardLever,
): string =>
  value === undefined || !Number.isFinite(value)
    ? "—"
    : lever?.integer
      ? `${Math.round(value)}`
      : `${Number(value.toPrecision(4))}`;

/**
 * "machines 4 · repair rate 0.6" for a candidate's values. Levers the
 * candidate does not set (a trial only varies its search's parameters) are
 * left out; they keep the scenario's value.
 */
export const describeCandidateValues = (
  candidate: DashboardCandidate,
  levers: readonly DashboardLever[],
): string =>
  levers
    .filter((lever) => candidate.values[lever.identifier] !== undefined)
    .map(
      (lever) =>
        `${lever.name} ${formatLeverValue(candidate.values[lever.identifier], lever)}`,
    )
    .join(" · ");

/** "Trial 12 of Line optimisation", "Values of Baseline", "Typed values". */
export const describeCandidateSource = (
  candidate: DashboardCandidate,
  experimentName: (id: string) => string | null,
): string => {
  const { source } = candidate;
  switch (source.kind) {
    case "experiment":
      return `Values of ${experimentName(source.experimentId) ?? "an experiment"}`;
    case "trial":
      return `Trial ${source.trial + 1} of ${experimentName(source.experimentId) ?? "an experiment"}`;
    case "scenario":
      return "Scenario values";
    case "typed":
      return "Typed values";
  }
};

/** What the dashboard varies, for series names and the header: candidate names or scenario names. */
export const variedLabels = (study: DashboardStudy): string[] =>
  study.question === "compare"
    ? study.candidates.map((candidate) => candidate.name)
    : study.scenarios.map((scenario) => scenario.name);
