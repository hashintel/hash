/**
 * The "Percentile lines" view: which statistics are drawn and how each line
 * is styled. The data builder and the uPlot series read
 * `distributionBandSeries`, so their order agrees. The legend is a second
 * list: it repeats the strokes, with each pair of percentiles as one entry.
 */
import { meanFromBins, percentileFromBins } from "./distribution-math";

import type { DistributionBins } from "./metric-frames";

export const distributionBandSeries: {
  label: string;
  // `null` => arithmetic mean; otherwise the percentile fraction in [0, 1].
  fraction: number | null;
  stroke: string;
  width: number;
  dash?: number[];
}[] = [
  { label: "10th", fraction: 0.1, stroke: "#b4bac5", width: 1, dash: [3, 3] },
  { label: "25th", fraction: 0.25, stroke: "#798191", width: 1 },
  { label: "Median", fraction: 0.5, stroke: "#101828", width: 1.5 },
  { label: "Mean", fraction: null, stroke: "#ff9055", width: 2 },
  { label: "75th", fraction: 0.75, stroke: "#798191", width: 1 },
  { label: "90th", fraction: 0.9, stroke: "#b4bac5", width: 1, dash: [3, 3] },
];

export const distributionBandLegend: {
  label: string;
  stroke: string;
  dash: boolean;
}[] = [
  { label: "Mean", stroke: "#ff9055", dash: false },
  { label: "Median", stroke: "#101828", dash: false },
  { label: "25–75%", stroke: "#798191", dash: false },
  { label: "10–90%", stroke: "#b4bac5", dash: true },
];

export function bandValueFromBins(
  bins: DistributionBins,
  fraction: number | null,
): number | null {
  return fraction === null
    ? meanFromBins(bins)
    : percentileFromBins(bins, fraction);
}
