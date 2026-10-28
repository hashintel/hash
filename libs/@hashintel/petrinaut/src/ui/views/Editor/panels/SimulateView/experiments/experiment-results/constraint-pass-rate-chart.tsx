/**
 * The pass rate of each state constraint over a study's steps, as one line
 * per constraint on a 0–100% axis, with the study's pass threshold drawn as
 * a dashed rule. uPlot paints the canvas, so the palette comes in as raw
 * hex; the chart is rebuilt when the set of lines changes and resized or
 * re-fed in place otherwise.
 */
import { useEffect, useRef } from "react";
import uPlot from "uplot";

import { css } from "@hashintel/ds-helpers/css";
import "uplot/dist/uPlot.min.css";

import { useElementSize } from "../../../../../../../react/hooks/use-element-size";
import {
  type ConstraintPassRateHistory,
  toConstraintPassRateData,
} from "./constraint-pass-rate-data";

const UPlot = uPlot;

const AXIS_TEXT = "#8d8d8d";
const GRID = "#f3f4f6";
const TICKS = "#e5e7eb";
const THRESHOLD = "#9ca3af";

const frameStyle = css({
  position: "relative",
  width: "full",
  minWidth: "[0]",
});

const chartStyle = css({
  width: "full",
  height: "full",
  minWidth: "[0]",
});

const waitingStyle = css({
  position: "absolute",
  inset: "[0]",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "xs",
  color: "neutral.s70",
  pointerEvents: "none",
});

const stepIncrements = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000];

export type ConstraintPassRateLine = {
  constraintId: string;
  label: string;
  color: string;
};

const chartOptions = ({
  width,
  height,
  lines,
  thresholdPercent,
  xMax,
}: {
  width: number;
  height: number;
  lines: readonly ConstraintPassRateLine[];
  thresholdPercent: number;
  xMax: number | undefined;
}): uPlot.Options => ({
  width,
  height,
  pxAlign: false,
  padding: [8, 8, 0, null],
  cursor: {
    drag: { x: false, y: false, setScale: false },
    lock: true,
  },
  legend: { show: false },
  scales: {
    x: {
      time: false,
      range: (_u, min, max) => [
        Math.min(min, 1) - 0.5,
        Math.max(xMax ?? max, min + 1) + 0.5,
      ],
    },
    y: { range: () => [0, 100] },
  },
  axes: [
    {
      show: true,
      side: 2,
      label: "Trials",
      labelSize: 14,
      labelGap: 0,
      labelFont: "10px system-ui",
      size: 26,
      font: "10px system-ui",
      stroke: AXIS_TEXT,
      grid: { stroke: GRID, width: 1 },
      ticks: { stroke: TICKS, width: 1, size: 6 },
      incrs: stepIncrements,
      values: (_u, values) =>
        values.map((value) => (Number.isInteger(value) ? String(value) : "")),
    },
    {
      show: true,
      label: "Pass rate (%)",
      labelSize: 14,
      labelGap: 0,
      labelFont: "10px system-ui",
      size: 40,
      font: "10px system-ui",
      stroke: AXIS_TEXT,
      grid: { stroke: GRID, width: 1, dash: [4, 4] },
      ticks: { stroke: TICKS, width: 1 },
      incrs: [25, 50],
      values: (_u, values) => values.map((value) => `${value}%`),
    },
  ],
  series: [
    {},
    ...lines.map(
      (line): uPlot.Series => ({
        label: line.label,
        stroke: line.color,
        width: 1.5,
        spanGaps: false,
        points: { show: false },
      }),
    ),
  ],
  hooks: {
    // The pass threshold as a dashed rule across the plot: a step counts as
    // limited where a line dips under it.
    draw: [
      (u) => {
        const y = u.valToPos(thresholdPercent, "y", true);
        const { ctx, bbox } = u;
        ctx.save();
        ctx.strokeStyle = THRESHOLD;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(bbox.left, y);
        ctx.lineTo(bbox.left + bbox.width, y);
        ctx.stroke();
        ctx.restore();
      },
    ],
  },
});

export const ConstraintPassRateChart = ({
  history,
  lines,
  thresholdPercent,
  plotHeight,
  xMax,
  emptyLabel = "Waiting for the first trial",
}: {
  history: ConstraintPassRateHistory;
  /** The constraints drawn, in order, with their colours; hidden ones are left out. */
  lines: readonly ConstraintPassRateLine[];
  /** The study's pass threshold in percent, drawn as a dashed rule. */
  thresholdPercent: number;
  /** The plot's height in pixels; the component is exactly this tall. */
  plotHeight: number;
  /** Pins the x axis's right edge; without it the axis follows the last step. */
  xMax?: number;
  emptyLabel?: string;
}) => {
  const chartRootRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(chartRootRef);
  const plotRef = useRef<uPlot | null>(null);
  const visibleIds = new Set(lines.map((line) => line.constraintId));
  const data = toConstraintPassRateData(history, visibleIds);
  const width = size?.width ?? 0;
  const hasWidth = width > 0;
  // A rebuild (height, threshold or series change) starts from the data of
  // the render that caused it; the data effect below only fires when the data
  // itself changes, so it would leave a rebuilt plot empty.
  const dataRef = useRef(data);
  useEffect(() => {
    dataRef.current = data;
  });

  // The series set is part of the plot's shape, so a change to `lines`
  // rebuilds the plot; callers memoise `lines` so a render alone does not.
  useEffect(() => {
    const root = chartRootRef.current;
    if (!root || !hasWidth) {
      return;
    }
    const plot = new UPlot(
      chartOptions({
        width: root.clientWidth,
        height: plotHeight,
        lines,
        thresholdPercent,
        xMax,
      }),
      dataRef.current,
      root,
    );
    plotRef.current = plot;
    return () => {
      plotRef.current = null;
      plot.destroy();
    };
  }, [hasWidth, plotHeight, thresholdPercent, xMax, lines]);

  useEffect(() => {
    plotRef.current?.setSize({ width, height: plotHeight });
  }, [width, plotHeight]);

  useEffect(() => {
    plotRef.current?.setData(data);
  }, [data, hasWidth]);

  const hasPoint = data
    .slice(1)
    .some((column) => column.some((value) => value !== null));

  return (
    <div
      className={frameStyle}
      style={{ height: plotHeight, minHeight: plotHeight }}
      aria-label="Constraint pass rate history"
    >
      <div ref={chartRootRef} className={chartStyle} />
      {hasPoint ? null : (
        <span className={waitingStyle}>
          {lines.length === 0 ? "No constraint selected" : emptyLabel}
        </span>
      )}
    </div>
  );
};
