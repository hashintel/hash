/**
 * Copies of Petrinaut's statistics over a run, so the summary reads the
 * numbers the chart draws. Petrinaut doesn't export them; each copy behaves
 * exactly as its original, and this module goes once Petrinaut exports them:
 *
 * - `sampleCountFromBins`, `meanFromBins` and `percentileFromBins` from
 *   `ui/views/Editor/panels/SimulateView/experiments/results/metric-timeline/shared/distribution-math.ts`
 * - `axisValueAt` from `react/experiments/parameter-grid.ts`
 */
import type { DistributionBin, ParameterAxis } from "./experiment-run-source";

export const sampleCountFromBins = (bins: readonly DistributionBin[]): number =>
  bins.reduce((sum, [, frequency]) => sum + frequency, 0);

export const meanFromBins = (
  bins: readonly DistributionBin[],
): number | null => {
  const sampleCount = sampleCountFromBins(bins);
  if (sampleCount === 0) return null;
  return (
    bins.reduce((sum, [value, frequency]) => sum + value * frequency, 0) /
    sampleCount
  );
};

/**
 * The first bin whose cumulative count reaches `fraction` of the samples, or
 * the last bin when none does.
 */
export const percentileFromBins = (
  bins: readonly DistributionBin[],
  fraction: number,
): number | null => {
  const sampleCount = sampleCountFromBins(bins);
  if (sampleCount === 0) return null;
  const target = fraction * sampleCount;
  let cumulative = 0;
  for (const [value, frequency] of bins) {
    cumulative += frequency;
    if (cumulative >= target) return value;
  }
  return bins.at(-1)?.[0] ?? null;
};

/** Strips float artefacts (such as 0.30000000000000004) from an axis value. */
const normalizeRangeValue = (value: number): number =>
  Number(value.toPrecision(12));

/** The parameter's value at an axis position, clamped to `0..stepCount`. */
export const axisValueAt = (axis: ParameterAxis, position: number): number => {
  const clamped = Math.min(Math.max(position, 0), axis.stepCount);
  const raw = axis.min + ((axis.max - axis.min) * clamped) / axis.stepCount;
  return normalizeRangeValue(axis.integer ? Math.round(raw) : raw);
};
