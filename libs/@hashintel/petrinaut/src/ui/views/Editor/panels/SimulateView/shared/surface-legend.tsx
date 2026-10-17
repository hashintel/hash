/**
 * The colour legend of a contour surface: a vertical colour bar beside the
 * plot, the plot's height, running from the highest sampled value (darkest,
 * top) to the lowest (lightest, bottom), with numbered ticks at round values
 * and the metric's name along it.
 */
import { css } from "@hashintel/ds-helpers/css";

import {
  BLUES_STOPS,
  divergingRange,
  type RampStop,
} from "../../../../../shared/color-ramp";

import type {
  ContourSurfaceRamp,
  ContourSurfaceValues,
} from "../../../../../components/contour-surface";
import type { PetrinautOptimizationDirection } from "@hashintel/petrinaut-core/optimization";

/** A row holding the plot and, to its right, the legend. */
export const surfaceRowStyle = css({
  display: "flex",
  alignItems: "stretch",
  gap: "3",
  width: "full",
});

/** The plot's cell in the row: it takes whatever width the legend leaves. */
export const surfacePlotStyle = css({
  flex: "[1]",
  minWidth: "[0]",
});

const legendStyle = css({
  display: "flex",
  alignItems: "stretch",
  gap: "1",
  flexShrink: 0,
  fontSize: "[12px]",
  lineHeight: "[12px]",
  color: "neutral.s90",
  fontVariantNumeric: "tabular-nums",
  pointerEvents: "none",
  userSelect: "none",
});

const barStyle = css({
  width: "[18px]",
  borderRadius: "sm",
  boxShadow: "[inset 0 0 0 1px rgba(15, 23, 42, 0.12)]",
});

const ticksStyle = css({
  position: "relative",
  minWidth: "[36px]",
});

const tickStyle = css({
  position: "absolute",
  left: "[0]",
  display: "flex",
  alignItems: "center",
  gap: "1",
  whiteSpace: "nowrap",
  transform: "translateY(-50%)",
});

const tickMarkStyle = css({
  width: "[4px]",
  height: "[1px]",
  backgroundColor: "neutral.s70",
});

const axisLabelStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[14px]",
});

const axisLabelTextStyle = css({
  writingMode: "vertical-rl",
  transform: "rotate(180deg)",
  maxHeight: "full",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

/** The ramp as a CSS gradient from position 0 to 1 along the given CSS angle. */
export const rampGradient = (
  stops: readonly RampStop[],
  angle = "90deg",
): string =>
  `linear-gradient(${angle}, ${stops
    .map(
      ([position, r, g, b]) =>
        `rgb(${r}, ${g}, ${b}) ${Math.round(position * 100)}%`,
    )
    .join(", ")})`;

/** A legend tick: integers whole, the rest to 4 significant digits with trailing zeros dropped. */
export const formatLegendValue = (value: number): string =>
  Number.isInteger(value)
    ? String(value)
    : String(Number(value.toPrecision(4)));

/** The field's sampled range; null before the first value. */
export const surfaceValueRange = (
  values: ContourSurfaceValues,
): { min: number; max: number } | null => {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values.values()) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return min <= max ? { min, max } : null;
};

const STEP_MULTIPLIERS = [1, 2, 2.5, 5, 10];

/**
 * Round values to number the bar with, ascending, about `target` of them
 * inside [min, max]. A range too narrow for 2 round values is numbered by
 * its ends instead; a flat range by its single value.
 */
export const legendTicks = (min: number, max: number, target = 5): number[] => {
  if (!(max > min)) {
    return [min];
  }
  const span = max - min;
  const rough = span / (target - 1);
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  // The round step whose interval count comes closest to the target.
  const step = STEP_MULTIPLIERS.map(
    (multiplier) => multiplier * magnitude,
  ).reduce((best, candidate) =>
    Math.abs(span / candidate - (target - 1)) <
    Math.abs(span / best - (target - 1))
      ? candidate
      : best,
  );
  const ticks: number[] = [];
  const tolerance = step * 1e-9;
  for (
    let index = Math.ceil(min / step - 1e-9);
    index * step <= max + tolerance;
    index += 1
  ) {
    ticks.push(Number((index * step).toPrecision(12)));
  }
  return ticks.length < 2 ? [min, max] : ticks;
};

const betterEnd = (
  direction: PetrinautOptimizationDirection | null,
): string => {
  if (direction === "minimize") {
    return "; lower is better";
  }
  if (direction === "maximize") {
    return "; higher is better";
  }
  return "";
};

export const SurfaceLegend = ({
  values,
  metricLabel,
  direction = null,
  height,
  ramp,
}: {
  /** The values the surface is painted from. */
  values: ContourSurfaceValues;
  /** The metric the shading encodes; written along the bar. */
  metricLabel: string;
  /** The direction a study optimizes this metric in; null when it is not the objective. */
  direction?: PetrinautOptimizationDirection | null;
  /** The plot's height in pixels, which the bar matches. */
  height: number;
  /**
   * The ramp the surface is painted with, as the plot received it; the
   * sequential Blues ramp by default. A diverging ramp's bar spans the
   * symmetric range the plot paints over, with `center` at its middle.
   */
  ramp?: ContourSurfaceRamp;
}) => {
  const sampled = surfaceValueRange(values);
  if (sampled === null) {
    return null;
  }
  const stops = ramp?.stops ?? BLUES_STOPS;
  const range =
    ramp?.center === undefined
      ? sampled
      : divergingRange(sampled.min, sampled.max, ramp.center);
  const flat = range.min === range.max;
  const ticks = legendTicks(range.min, range.max);
  const fractionFromTop = (value: number): number =>
    flat ? 0.5 : 1 - (value - range.min) / (range.max - range.min);
  return (
    <div
      className={legendStyle}
      style={{ height }}
      role="img"
      aria-label={
        flat
          ? `${metricLabel} colour scale: every sampled point is ${formatLegendValue(range.min)}`
          : ramp?.center === undefined
            ? `${metricLabel} colour scale: light is ${formatLegendValue(range.min)}, dark is ${formatLegendValue(range.max)}${betterEnd(direction)}`
            : `${metricLabel} colour scale: red below ${formatLegendValue(ramp.center)} down to ${formatLegendValue(range.min)}, green above it up to ${formatLegendValue(range.max)}, darker further from ${formatLegendValue(ramp.center)}${betterEnd(direction)}`
      }
      data-surface-legend
    >
      <span
        className={barStyle}
        style={{ background: rampGradient(stops, "0deg") }}
      />
      <div className={ticksStyle}>
        {ticks.map((tick) => (
          <span
            key={tick}
            className={tickStyle}
            style={{ top: `${fractionFromTop(tick) * 100}%` }}
            data-surface-legend-tick
          >
            <span className={tickMarkStyle} />
            {formatLegendValue(tick)}
          </span>
        ))}
      </div>
      <span className={axisLabelStyle}>
        <span className={axisLabelTextStyle} title={metricLabel}>
          {metricLabel}
        </span>
      </span>
    </div>
  );
};
