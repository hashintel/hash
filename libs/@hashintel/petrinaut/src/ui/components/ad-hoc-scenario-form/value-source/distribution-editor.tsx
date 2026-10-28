/**
 * A distribution for one value: the family, its parameters, the density
 * drawn over a two-thumb slider that sets where draws are cut off, and the
 * same cut-offs as numbers.
 */
import { Slider } from "@ark-ui/react/slider";
import { useState } from "react";

import {
  NumberInput,
  SegmentedControl,
  Select,
  type SegmentedControlItem,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  FAMILIES,
  defaultDistribution,
  density,
  distributionError,
  familiesFor,
  isDiscrete,
  plotRange,
  roundForDisplay,
  withParameter,
  withSdPercent,
  withSdPercentValue,
} from "./distribution";

import type {
  Distribution,
  DistributionFamily,
  ValueKind,
} from "./distribution";

const PLOT_WIDTH = 400;
const PLOT_HEIGHT = 110;
const CURVE_POINTS = 160;

const rootStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  paddingBottom: "2",
});

const rowStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
  minHeight: "[30px]",
});

const labelStyle = css({
  textStyle: "sm",
  color: "neutral.s90",
});

const plotStyle = css({
  position: "relative",
  marginTop: "1",
});

const svgStyle = css({
  display: "block",
  width: "full",
  height: "[110px]",
});

const sliderRootStyle = css({
  position: "relative",
  width: "full",
  marginTop: "[-4px]",
});

const sliderControlStyle = css({
  position: "relative",
  display: "flex",
  alignItems: "center",
  height: "[22px]",
});

const sliderTrackStyle = css({
  position: "relative",
  flex: "1",
  height: "[4px]",
  borderRadius: "full",
  backgroundColor: "neutral.s40",
});

const sliderRangeStyle = css({
  position: "absolute",
  height: "full",
  borderRadius: "full",
  backgroundColor: "neutral.s90",
});

const sliderThumbStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "[2px]",
  width: "[16px]",
  height: "[20px]",
  borderRadius: "md",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.s50",
  backgroundColor: "neutral.s00",
  boxShadow: "[0 1px 2px rgba(0, 0, 0, 0.08)]",
  cursor: "grab",
  outline: "none",
  "&[data-focus-visible]": {
    boxShadow: "[0 0 0 2px rgba(0, 0, 0, 0.3)]",
  },
  "& span": {
    width: "[1px]",
    height: "[8px]",
    backgroundColor: "neutral.s60",
  },
});

const errorStyle = css({
  textStyle: "xs",
  color: "red.s100",
});

const SPREAD_ITEMS: SegmentedControlItem<"value" | "percent">[] = [
  { value: "value", label: "Value" },
  { value: "percent", label: "% of mean" },
];

const parameterControlsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
});

const percentSignStyle = css({
  textStyle: "sm",
  color: "neutral.s90",
});

const numberInputStyle = css({
  "& input": { textAlign: "right" },
});

/** The share of the distribution's mass between its min and max. */
const keptMass = (distribution: Distribution): number => {
  const [supportLow, supportHigh] = plotRange({
    ...distribution,
    min: null,
    max: null,
  });
  const low = Math.max(distribution.min ?? supportLow, supportLow);
  const high = Math.min(distribution.max ?? supportHigh, supportHigh);
  if (!(high > low)) {
    return 0;
  }
  if (isDiscrete(distribution.family)) {
    let total = 0;
    for (let k = Math.ceil(low); k <= Math.floor(high); k++) {
      total += density(distribution, k);
    }
    return total;
  }
  const steps = 400;
  const width = (high - low) / steps;
  let total = 0;
  for (let i = 0; i < steps; i++) {
    total += density(distribution, low + (i + 0.5) * width);
  }
  return total * width;
};

/**
 * The density with draws outside [min, max] discarded: zero outside, the
 * rest scaled up by the share it keeps, so moving a limit reshapes it.
 */
const truncatedDensity = (distribution: Distribution) => {
  const mass = keptMass(distribution);
  const low = distribution.min ?? Number.NEGATIVE_INFINITY;
  const high = distribution.max ?? Number.POSITIVE_INFINITY;
  return (x: number): number =>
    mass > 1e-12 && x >= low && x <= high ? density(distribution, x) / mass : 0;
};

type PlotFrame = {
  family: Distribution["family"];
  from: number;
  to: number;
  yMax: number;
};

/** The axis for the values a distribution needs, with a little room each side. */
const paddedRange = ([low, high]: [number, number]): [number, number] => {
  const pad = (high - low) * 0.05;
  return [low - pad, high + pad];
};

/** One SVG area path through (x, y) samples, closed along the bottom. */
const areaPath = (
  samples: readonly { x: number; y: number }[],
  toY: (y: number) => number,
): string =>
  `${samples
    .map(
      (sample, i) =>
        `${i === 0 ? "M" : "L"}${sample.x.toFixed(1)},${toY(sample.y).toFixed(1)}`,
    )
    .join(" ")} L${PLOT_WIDTH},${PLOT_HEIGHT} L0,${PLOT_HEIGHT} Z`;

export const DistributionEditor = ({
  name,
  kind,
  distribution,
  onChange,
  disabled = false,
}: {
  /** The value's name, used in the controls' accessible names. */
  name: string;
  kind: ValueKind;
  distribution: Distribution;
  onChange: (next: Distribution) => void;
  disabled?: boolean;
}) => {
  const spec = FAMILIES[distribution.family];
  const discrete = isDiscrete(distribution.family);
  const needed = plotRange(distribution);

  // The axes stay put while values change, so a new mean moves the curve
  // and a new spread widens or flattens it. They re-fit when the curve
  // leaves them or shrinks to a small part of them, and for a new family.
  const [frame, setFrame] = useState<PlotFrame | null>(null);
  const axisFits =
    frame !== null &&
    frame.family === distribution.family &&
    needed[0] >= frame.from &&
    needed[1] <= frame.to &&
    needed[1] - needed[0] >= 0.35 * (frame.to - frame.from);
  const [from, to] =
    axisFits && frame ? [frame.from, frame.to] : paddedRange(needed);
  const toX = (value: number) => ((value - from) / (to - from)) * PLOT_WIDTH;

  const full = (x: number) => {
    const y = density(distribution, x);
    return Number.isFinite(y) ? y : 0;
  };
  const kept = truncatedDensity(distribution);
  const samplePoints: number[] = [];
  if (discrete && to - from <= 200) {
    for (let k = Math.ceil(from); k <= Math.floor(to); k++) {
      samplePoints.push(k);
    }
  } else {
    for (let i = 0; i <= CURVE_POINTS; i++) {
      const value = from + ((to - from) * i) / CURVE_POINTS;
      samplePoints.push(discrete ? Math.round(value) : value);
    }
  }
  const fullSamples = samplePoints.map((value) => ({
    x: toX(value),
    y: full(value),
  }));
  const keptSamples = samplePoints.map((value) => ({
    x: toX(value),
    y: kept(value),
  }));
  const peak = Math.max(
    ...keptSamples.map((sample) => sample.y),
    ...fullSamples.map((sample) => sample.y),
    1e-12,
  );
  const yFits =
    axisFits &&
    frame !== null &&
    peak <= frame.yMax &&
    peak >= 0.35 * frame.yMax;
  const yMax = yFits && frame ? frame.yMax : peak * 1.1;
  if (
    frame === null ||
    frame.family !== distribution.family ||
    frame.from !== from ||
    frame.to !== to ||
    frame.yMax !== yMax
  ) {
    setFrame({ family: distribution.family, from, to, yMax });
  }
  const toY = (y: number) => PLOT_HEIGHT - (y / yMax) * (PLOT_HEIGHT - 6);
  const bars = discrete && to - from <= 200;

  const step = discrete ? 1 : roundForDisplay((to - from) / 200) || 0.01;
  const low = distribution.min ?? from;
  const high = distribution.max ?? to;
  const error = distributionError(distribution);

  const setParameter = (index: number, value: number | null) =>
    onChange(withParameter(distribution, index, value ?? Number.NaN));
  const sdPercent = distribution.sdPercent ?? null;

  return (
    <div className={rootStyle} data-distribution-editor>
      <div className={rowStyle}>
        <span className={labelStyle}>Distribution</span>
        <Select
          required
          size="sm"
          width="sm"
          aria-label={`Distribution of ${name}`}
          items={familiesFor(kind).map((family) => ({
            value: family,
            text: FAMILIES[family].label,
          }))}
          value={distribution.family}
          disabled={disabled}
          onChange={(family) =>
            onChange(defaultDistribution(family as DistributionFamily))
          }
        />
      </div>
      {spec.parameters.map((parameter, index) => {
        // A Normal's standard deviation can be given as a share of its mean.
        const spread =
          distribution.family === "normal" && parameter.id === "sd";
        const asPercent = spread && sdPercent !== null;
        return (
          <div key={parameter.id} className={rowStyle}>
            <span className={labelStyle}>{parameter.label}</span>
            <div className={parameterControlsStyle}>
              {spread ? (
                <SegmentedControl
                  size="xxs"
                  aria-label={`Give the ${parameter.label} of ${name} as`}
                  items={SPREAD_ITEMS}
                  value={asPercent ? "percent" : "value"}
                  disabled={disabled}
                  onChange={(unit) =>
                    onChange(withSdPercent(distribution, unit === "percent"))
                  }
                />
              ) : null}
              <NumberInput
                size="sm"
                width="xs"
                hideStepper
                step="any"
                min={Number.MIN_SAFE_INTEGER}
                className={numberInputStyle}
                aria-label={
                  asPercent
                    ? `${parameter.label} of ${name} (percent of the mean)`
                    : `${parameter.label} of ${name}`
                }
                value={
                  asPercent
                    ? sdPercent
                    : Number.isFinite(distribution.parameters[index])
                      ? (distribution.parameters[index] ?? null)
                      : null
                }
                disabled={disabled}
                onChange={(value) =>
                  asPercent
                    ? onChange(
                        withSdPercentValue(distribution, value ?? Number.NaN),
                      )
                    : setParameter(index, value)
                }
              />
              {asPercent ? <span className={percentSignStyle}>%</span> : null}
            </div>
          </div>
        );
      })}
      <div className={plotStyle}>
        <svg
          className={svgStyle}
          viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Density of ${name}`}
        >
          {bars ? (
            fullSamples.map((sample, index) => (
              <g key={sample.x}>
                <rect
                  x={sample.x - 3}
                  y={toY(sample.y)}
                  width={6}
                  height={PLOT_HEIGHT - toY(sample.y)}
                  fill="#f2f2f2"
                />
                <rect
                  x={sample.x - 3}
                  y={toY(keptSamples[index]?.y ?? 0)}
                  width={6}
                  height={PLOT_HEIGHT - toY(keptSamples[index]?.y ?? 0)}
                  fill="#d4d4d4"
                />
              </g>
            ))
          ) : (
            <>
              {/* The untruncated density, faint, for reference. */}
              <path
                d={areaPath(fullSamples, toY)}
                fill="none"
                stroke="#e4e4e4"
                strokeWidth={1}
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
              {/* The density draws actually follow, after the min and max. */}
              <path
                d={areaPath(keptSamples, toY)}
                fill="#ececec"
                stroke="#c9c9c9"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            </>
          )}
        </svg>
        <Slider.Root
          className={sliderRootStyle}
          min={from}
          max={to}
          step={step}
          value={[Math.max(from, low), Math.min(to, high)]}
          disabled={disabled}
          aria-label={[`Min value of ${name}`, `Max value of ${name}`]}
          // The slider snaps both thumbs to its step grid; only the thumb
          // that moved by a step or more writes its value back.
          onValueChange={({ value: [nextLow, nextHigh] }) =>
            onChange({
              ...distribution,
              limitsSet: true,
              min:
                nextLow === undefined || Math.abs(nextLow - low) < step
                  ? distribution.min
                  : roundForDisplay(nextLow),
              max:
                nextHigh === undefined || Math.abs(nextHigh - high) < step
                  ? distribution.max
                  : roundForDisplay(nextHigh),
            })
          }
        >
          <Slider.Control className={sliderControlStyle}>
            <Slider.Track className={sliderTrackStyle}>
              <Slider.Range className={sliderRangeStyle} />
            </Slider.Track>
            {[0, 1].map((index) => (
              <Slider.Thumb
                key={index}
                index={index}
                className={sliderThumbStyle}
              >
                <span />
                <span />
                <Slider.HiddenInput />
              </Slider.Thumb>
            ))}
          </Slider.Control>
        </Slider.Root>
      </div>
      <div className={rowStyle}>
        <span className={labelStyle}>Min value</span>
        <NumberInput
          size="sm"
          width="xs"
          hideStepper
          step="any"
          min={Number.MIN_SAFE_INTEGER}
          className={numberInputStyle}
          aria-label={`Min value of ${name} (number)`}
          value={distribution.min}
          disabled={disabled}
          onChange={(value) =>
            onChange({ ...distribution, min: value, limitsSet: true })
          }
        />
      </div>
      <div className={rowStyle}>
        <span className={labelStyle}>Max value</span>
        <NumberInput
          size="sm"
          width="xs"
          hideStepper
          step="any"
          min={Number.MIN_SAFE_INTEGER}
          className={numberInputStyle}
          aria-label={`Max value of ${name} (number)`}
          value={distribution.max}
          disabled={disabled}
          onChange={(value) =>
            onChange({ ...distribution, max: value, limitsSet: true })
          }
        />
      </div>
      {error === null ? null : (
        <span className={errorStyle} role="alert">
          {error}
        </span>
      )}
    </div>
  );
};
