/**
 * One wording for axis titles across the uPlot and SVG charts: the x axis
 * names what the points are spread over, the y axis the quantity and unit.
 * `SurfaceAxisTitles` wraps a surface plot with its parameter names, since a
 * canvas cannot carry its own.
 */
import { css } from "@hashintel/ds-helpers/css";

import {
  timeUnitLabels,
  type TimeUnit,
} from "../../../../../../react/state/time-unit-context";

import type { ReactNode } from "react";

/** The pixels a uPlot axis title reserves (`labelSize`), as "Trials" set it. */
export const AXIS_TITLE_SIZE = 14;

/** The title of an axis over model time: "Time (weeks)". */
export const timeAxisTitle = (unit: TimeUnit): string =>
  `Time (${timeUnitLabels(unit).plural})`;

const frameStyle = css({
  display: "grid",
  gridTemplateColumns: "[auto minmax(0, 1fr)]",
  gridTemplateRows: "[minmax(0, 1fr) auto]",
  flex: "[1]",
  minWidth: "[0]",
});

const titleStyle = css({
  fontSize: "[10px]",
  lineHeight: "[14px]",
  color: "[#475569]",
  textAlign: "center",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "&[data-axis='y']": {
    writingMode: "vertical-rl",
    transform: "rotate(180deg)",
    justifySelf: "center",
  },
});

/**
 * The plot with its axes named: a rotated y title on the left, an x title
 * underneath. The plot gets the frame's remaining cell, so give it a height
 * `AXIS_TITLE_SIZE` short of the row the frame fills.
 */
export const SurfaceAxisTitles = ({
  xTitle,
  yTitle,
  children,
}: {
  xTitle: string;
  yTitle: string;
  children: ReactNode;
}) => (
  <div className={frameStyle}>
    <span className={titleStyle} data-axis="y" title={yTitle}>
      {yTitle}
    </span>
    <div className={css({ minWidth: "[0]" })}>{children}</div>
    <span
      className={titleStyle}
      data-axis="x"
      title={xTitle}
      style={{ gridColumn: 2 }}
    >
      {xTitle}
    </span>
  </div>
);
