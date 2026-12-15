import { LoadingSpinner, Slider } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import {
  axisStep,
  axisValueAt,
  pointSweepSelection,
} from "../../../../../../../react/experiments/parameter-grid";
import { formatAxisValue } from "./format-axis-value";
import { formatCount } from "./format-value";
import { parameterLabel } from "./parameter-label";

import type {
  ExperimentParameterAxis,
  SweepSelection,
} from "../../../../../../../react/experiments/parameter-grid";

/** Progress shown under the sliders. */
type SweepNavigatorStatus = {
  /** Whether a batch is currently running for the selection. */
  computing: boolean;
  /**
   * The study behind the selection: the step it follows while a study
   * drives the sweep, or the settled study's outcome in one line. Null when
   * no study was started.
   */
  following:
    | { kind: "following"; step: number }
    | { kind: "settled"; summary: string }
    | null;
  /** Runs finished for the selection so far. */
  runsCompleted: number;
  /** Runs finished within the currently running batch's target. */
  runsSampled: number;
  /** The running batch's run target; null when idle. */
  runTarget: number | null;
  /** The selection's full run budget, reached when sampling saturates. */
  runCount: number;
};

const navigatorStyle = css({
  containerType: "inline-size",
  display: "flex",
  flexDirection: "column",
  gap: "3",
});

const controlsStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  columnGap: "8",
  rowGap: "4",
  "@container (max-width: 639px)": {
    gridTemplateColumns: "minmax(0, 1fr)",
  },
});

const rowStyle = css({
  minWidth: "[0]",
});

const labelStyle = cva({
  base: {
    minWidth: "[0]",
    fontSize: "sm",
    fontWeight: "medium",
    lineHeight: "[20px]",
    color: "neutral.s110",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  variants: {
    disabled: {
      true: { color: "fg.body.disabled" },
    },
  },
});

const readoutStyle = cva({
  base: {
    marginInlineStart: "3",
    paddingX: "2",
    minWidth: "[56px]",
    borderRadius: "md",
    backgroundColor: "neutral.s20",
    lineHeight: "[20px]",
    fontWeight: "medium",
    color: "neutral.s120",
    textAlign: "right",
  },
  variants: {
    disabled: {
      true: { color: "neutral.s110" },
    },
  },
});

const statusStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[6px]",
  minWidth: "[0]",
  fontSize: "xs",
  color: "neutral.s90",
  fontVariantNumeric: "tabular-nums",
  height: "[16px]",
  "& > span:last-child": {
    minWidth: "[0]",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const SamplingStatus = ({
  selection,
  status,
}: {
  selection: SweepSelection;
  status: SweepNavigatorStatus;
}) => {
  const isRange = Object.values(selection).some(
    (range) => range.from !== range.to,
  );
  const activity = isRange
    ? "Sampling selected ranges"
    : "Sampling selected values";
  const { following } = status;
  const sampling = status.computing
    ? ` · ${formatCount(status.runsSampled)} / ${formatCount(status.runTarget ?? status.runCount)} runs`
    : "";

  return (
    <div className={statusStyle}>
      {status.computing || following?.kind === "following" ? (
        <LoadingSpinner size="xs" />
      ) : null}
      {following?.kind === "following" ? (
        <span>
          Testing step {following.step}
          {sampling}
        </span>
      ) : following?.kind === "settled" && !status.computing ? (
        <span>
          {following.summary}
          {sampling}
        </span>
      ) : status.computing ? (
        <span>
          {activity}
          {sampling}
        </span>
      ) : status.runsCompleted === 0 ? (
        <span>Move a slider to explore results.</span>
      ) : (
        <span>
          {formatCount(status.runsCompleted)}{" "}
          {status.runsCompleted === 1 ? "run" : "runs"} sampled
        </span>
      )}
    </div>
  );
};

export const SweepNavigator = ({
  axes,
  selection,
  status,
  disabled,
  onSelectionChange,
}: {
  axes: readonly ExperimentParameterAxis[];
  selection: SweepSelection;
  status: SweepNavigatorStatus;
  /** The controls only show the selection: a study drives it, or the experiment is over. */
  disabled: boolean;
  onSelectionChange: (selection: SweepSelection) => void;
}) => {
  const points = pointSweepSelection(axes, selection);

  return (
    <div className={navigatorStyle}>
      <div className={controlsStyle}>
        {axes.map((axis) => {
          const position =
            points[axis.identifier]?.from ?? Math.round(axis.stepCount / 2);
          const label = parameterLabel(axis);
          const step = axisStep(axis);
          return (
            <div
              className={rowStyle}
              key={axis.identifier}
              title={axis.identifier}
            >
              <Slider
                aria-label={label}
                size="xs"
                tone="brand"
                min={0}
                max={axis.stepCount}
                step={1}
                value={position}
                disabled={disabled}
                formatValue={(shownPosition) =>
                  formatAxisValue(axisValueAt(axis, shownPosition), step)
                }
                minLabel={
                  <span className={labelStyle({ disabled })}>{label}</span>
                }
                maxLabel={
                  <span className={readoutStyle({ disabled })}>
                    {formatAxisValue(axisValueAt(axis, position), step)}
                  </span>
                }
                marks={[
                  {
                    value: 0,
                    label: formatAxisValue(axis.min, step),
                    showTick: false,
                  },
                  {
                    value: axis.stepCount,
                    label: formatAxisValue(axis.max, step),
                    showTick: false,
                  },
                ]}
                onDrag={(nextPosition) => {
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
            </div>
          );
        })}
      </div>
      <SamplingStatus selection={selection} status={status} />
    </div>
  );
};
