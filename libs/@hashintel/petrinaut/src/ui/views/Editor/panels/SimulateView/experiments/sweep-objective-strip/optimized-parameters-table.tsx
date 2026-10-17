import { Fragment } from "react";

import { Slider } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  axisPositionFor,
  axisStep,
  axisValueAt,
  pointSweepSelection,
} from "../../../../../../../react/experiments/parameter-grid";
import { formatAxisValue } from "../../shared/format-axis-value";
import { parameterLabel } from "../shared/parameter-label";

import type {
  ExperimentParameterAxis,
  SweepSelection,
} from "../../../../../../../react/experiments/parameter-grid";
import type { OptimizationBest } from "../../../../../../../react/optimizations/context";

const tableStyle = css({
  display: "grid",
  gridTemplateColumns:
    "minmax(0, 1fr) auto minmax(72px, 1.2fr) auto minmax(40px, auto)",
  columnGap: "3",
  rowGap: "2",
  alignItems: "center",
  minWidth: "[0]",
  fontSize: "xs",
  fontVariantNumeric: "tabular-nums",
});

const headerCellStyle = css({
  fontSize: "[11px]",
  lineHeight: "[16px]",
  color: "neutral.s90",
  whiteSpace: "nowrap",
  "&[data-align=right]": { textAlign: "right" },
  "&[data-align=best]": { textAlign: "right", color: "purple.s100" },
});

const nameStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontSize: "sm",
  lineHeight: "[20px]",
  color: "neutral.s110",
});

const boundStyle = css({
  color: "neutral.s100",
  textAlign: "right",
  whiteSpace: "nowrap",
});

const bestStyle = css({
  fontWeight: "medium",
  color: "purple.s110",
  textAlign: "right",
  whiteSpace: "nowrap",
  "&[data-empty=true]": { color: "neutral.s80", fontWeight: "normal" },
});

// The row's name cell is the visible label; the slider's own label stays
// for assistive technology only.
const sliderStyle = css({
  minWidth: "[0]",
  gap: "[0]",
  "& [data-part=label]": {
    position: "absolute",
    width: "[1px]",
    height: "[1px]",
    margin: "[-1px]",
    padding: "[0]",
    overflow: "hidden",
    clipPath: "[inset(50%)]",
    whiteSpace: "nowrap",
    borderWidth: "[0]",
  },
});

/** The best value snapped to the axis position the sweep actually tests, as `BestTrialCards` shows it. */
export const bestAxisValue = (
  axis: ExperimentParameterAxis,
  best: OptimizationBest | null,
): string | null => {
  const value = best?.parameters[axis.identifier];
  return typeof value === "number"
    ? formatAxisValue(
        axisValueAt(axis, axisPositionFor(axis, value)),
        axisStep(axis),
      )
    : null;
};

/**
 * The optimized parameters as the design lays them out: one row per
 * parameter with its minimum, the sweep's slider, its maximum and the best
 * value found so far. The slider shows which point the results below follow;
 * the readout of its current value is its title.
 */
export const OptimizedParametersTable = ({
  axes,
  selection,
  best,
  disabled,
  onSelectionChange,
}: {
  axes: readonly ExperimentParameterAxis[];
  selection: SweepSelection;
  best: OptimizationBest | null;
  /** The sliders only show the selection: a study drives it, or the experiment is over. */
  disabled: boolean;
  onSelectionChange: (selection: SweepSelection) => void;
}) => {
  const points = pointSweepSelection(axes, selection);

  return (
    <div
      className={tableStyle}
      role="group"
      aria-label="Optimized parameters"
      data-optimized-parameters
    >
      <span className={headerCellStyle}>Parameters</span>
      <span className={headerCellStyle} data-align="right">
        Min
      </span>
      <span className={headerCellStyle} aria-label="Value" />
      <span className={headerCellStyle} data-align="right">
        Max
      </span>
      <span className={headerCellStyle} data-align="best">
        Best
      </span>
      {axes.map((axis) => {
        const position =
          points[axis.identifier]?.from ?? Math.round(axis.stepCount / 2);
        const current = formatAxisValue(
          axisValueAt(axis, position),
          axisStep(axis),
        );
        const bestValue = bestAxisValue(axis, best);
        return (
          <Fragment key={axis.identifier}>
            <span
              className={nameStyle}
              title={axis.identifier}
              data-parameter-row={axis.identifier}
            >
              {parameterLabel(axis)}
            </span>
            <span className={boundStyle}>
              {formatAxisValue(axis.min, axisStep(axis))}
            </span>
            <span title={current}>
              <Slider
                className={sliderStyle}
                variant="plain"
                label={parameterLabel(axis)}
                min={0}
                max={axis.stepCount}
                step={1}
                value={position}
                disabled={disabled}
                onChange={(nextPosition) => {
                  if (!disabled) {
                    onSelectionChange({
                      ...points,
                      [axis.identifier]: {
                        from: nextPosition,
                        to: nextPosition,
                      },
                    });
                  }
                }}
              />
            </span>
            <span className={boundStyle}>
              {formatAxisValue(axis.max, axisStep(axis))}
            </span>
            <span className={bestStyle} data-empty={bestValue === null}>
              {bestValue ?? "—"}
            </span>
          </Fragment>
        );
      })}
    </div>
  );
};
