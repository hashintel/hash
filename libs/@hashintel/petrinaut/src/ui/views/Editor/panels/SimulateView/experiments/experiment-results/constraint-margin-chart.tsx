/**
 * One constraint's safety margin over a study's trials: a line that reads
 * blue while the margin is positive and orange while it is negative, the
 * area between the line and the zero line shaded in the same colour, and
 * the zero line itself drawn as a dashed rule. The line changes colour where
 * it crosses zero, so a segment that spans the crossing is split there.
 * uPlot paints the canvas and tracks the cursor; the line and band are
 * drawn in a hook because uPlot's own paths take one colour per series.
 */
import { useEffect, useRef } from "react";
import uPlot from "uplot";

import { css } from "@hashintel/ds-helpers/css";
import "uplot/dist/uPlot.min.css";

import { useElementSize } from "../../../../../../../react/hooks/use-element-size";
import {
  type ConstraintMarginHistory,
  type ConstraintMarginSeries,
  MARGIN_SAFE_COLOR,
  MARGIN_VIOLATED_COLOR,
  marginRange,
  toConstraintMarginData,
} from "./constraint-margin-data";

const UPlot = uPlot;

const AXIS_TEXT = "#8d8d8d";
const GRID = "#f3f4f6";
const TICKS = "#e5e7eb";
const ZERO_LINE = "#9ca3af";
const BAND_ALPHA = 0.16;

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

const tooltipStyle = css({
  position: "absolute",
  top: "[8px]",
  zIndex: "[2]",
  display: "none",
  flexDirection: "column",
  gap: "0.5",
  minWidth: "[120px]",
  maxWidth: "[220px]",
  padding: "2",
  borderRadius: "md",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  backgroundColor: "neutral.s00",
  boxShadow: "[0 4px 12px rgba(15, 23, 42, 0.08)]",
  fontSize: "xs",
  color: "neutral.s120",
  pointerEvents: "none",
  whiteSpace: "nowrap",
  "&[data-shown='true']": { display: "flex" },
  "& [data-tooltip-title]": { color: "neutral.s90" },
  "& [data-tooltip-margin]": { fontWeight: "semibold" },
  "& [data-tooltip-margin][data-safe='false']": { color: "orange.s100" },
  "& [data-tooltip-margin][data-safe='true']": { color: "blue.s100" },
});

const stepIncrements = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000];

/** What the tooltip says about one trial's point. */
export type MarginPointDescription = {
  title: string;
  /** The margin line, read in its own colour by sign. */
  margin: string;
  safe: boolean;
  /** Further lines under the margin, such as the pass rate it came from. */
  details: string[];
};

type Point = { x: number; y: number };
type SignedRun = { safe: boolean; points: Point[] };

/**
 * Splits the polyline through the non-null points into runs of one sign.
 * Each run is a list of canvas points that ends, where the sign changes, at
 * the interpolated zero crossing, which also starts the next run.
 */
export const signedRuns = (points: readonly (Point | null)[]): SignedRun[] => {
  const runs: SignedRun[] = [];
  let current: SignedRun | null = null;
  const sameSide = (safe: boolean, y: number) => (safe ? y >= 0 : y <= 0);
  for (const point of points) {
    if (point === null) {
      current = null;
      continue;
    }
    if (current === null) {
      current = { safe: point.y >= 0, points: [point] };
      runs.push(current);
      continue;
    }
    const previous: Point = current.points.at(-1)!;
    if (sameSide(current.safe, point.y)) {
      current.points.push(point);
      continue;
    }
    // Crossed zero: finish the run at the crossing and start the next there.
    const t = previous.y / (previous.y - point.y);
    const crossing: Point = {
      x: previous.x + (point.x - previous.x) * t,
      y: 0,
    };
    current.points.push(crossing);
    current = { safe: point.y >= 0, points: [crossing, point] };
    runs.push(current);
  }
  return runs;
};

const drawMargins = (u: uPlot) => {
  const { ctx, bbox } = u;
  const xs = u.data[0];
  const ys = u.data[1] ?? [];
  const points: (Point | null)[] = Array.from(xs, (x, index) => {
    const y = ys[index];
    return y === null || y === undefined ? null : { x, y };
  });
  const toCanvas = (point: Point) => ({
    x: u.valToPos(point.x, "x", true),
    y: u.valToPos(point.y, "y", true),
  });
  const zeroY = u.valToPos(0, "y", true);
  const pixelRatio = UPlot.pxRatio;

  ctx.save();
  ctx.beginPath();
  ctx.rect(bbox.left, bbox.top, bbox.width, bbox.height);
  ctx.clip();

  // The zero line: the boundary between a held and a broken constraint.
  ctx.strokeStyle = ZERO_LINE;
  ctx.lineWidth = pixelRatio;
  ctx.setLineDash([3 * pixelRatio, 3 * pixelRatio]);
  ctx.beginPath();
  ctx.moveTo(bbox.left, zeroY);
  ctx.lineTo(bbox.left + bbox.width, zeroY);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const run of signedRuns(points)) {
    const color = run.safe ? MARGIN_SAFE_COLOR : MARGIN_VIOLATED_COLOR;
    const canvasPoints = run.points.map(toCanvas);
    if (canvasPoints.length === 1) {
      // A trial with no neighbour: a dot where its line would start.
      const [only] = canvasPoints;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(only!.x, only!.y, 2.5 * pixelRatio, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    // The band between the line and the zero line.
    ctx.globalAlpha = BAND_ALPHA;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(canvasPoints[0]!.x, zeroY);
    for (const point of canvasPoints) {
      ctx.lineTo(point.x, point.y);
    }
    ctx.lineTo(canvasPoints.at(-1)!.x, zeroY);
    ctx.closePath();
    ctx.fill();
    ctx.globalAlpha = 1;
    // The line itself.
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5 * pixelRatio;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(canvasPoints[0]!.x, canvasPoints[0]!.y);
    for (const point of canvasPoints.slice(1)) {
      ctx.lineTo(point.x, point.y);
    }
    ctx.stroke();
  }
  ctx.restore();
};

const chartOptions = ({
  width,
  height,
  range,
  xMax,
  formatTick,
  describePoint,
}: {
  width: number;
  height: number;
  range: [number, number];
  xMax: number | undefined;
  formatTick: (value: number) => string;
  describePoint: (index: number) => MarginPointDescription | null;
}): uPlot.Options => ({
  width,
  height,
  pxAlign: false,
  padding: [8, 8, 0, null],
  cursor: {
    drag: { x: false, y: false, setScale: false },
    lock: true,
    points: {
      size: 7,
      fill: (u, seriesIdx) => {
        const index = u.cursor.idx;
        const value =
          index === null || index === undefined
            ? null
            : u.data[seriesIdx]?.[index];
        return value === null || value === undefined || value >= 0
          ? MARGIN_SAFE_COLOR
          : MARGIN_VIOLATED_COLOR;
      },
      stroke: "#ffffff",
      width: 1.5,
    },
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
    y: { range: () => range },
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
      size: 56,
      font: "10px system-ui",
      stroke: AXIS_TEXT,
      grid: { stroke: GRID, width: 1, dash: [4, 4] },
      ticks: { stroke: TICKS, width: 1 },
      values: (_u, values) => values.map(formatTick),
    },
  ],
  series: [
    {},
    {
      label: "Margin",
      // Drawn by the hook below, in two colours.
      paths: () => null,
      points: { show: false },
      spanGaps: false,
    },
  ],
  hooks: {
    // The tooltip lives in the plot area, so the cursor's coordinates place it.
    init: [
      (u) => {
        const element = document.createElement("div");
        element.className = tooltipStyle;
        element.dataset.shown = "false";
        element.dataset.marginTooltip = "";
        u.over.appendChild(element);
      },
    ],
    draw: [drawMargins],
    setCursor: [
      (u) => {
        const tooltip = u.over.querySelector<HTMLDivElement>(
          "[data-margin-tooltip]",
        );
        if (tooltip === null) {
          return;
        }
        const index = u.cursor.idx;
        const description =
          index === null || index === undefined ? null : describePoint(index);
        if (description === null) {
          tooltip.dataset.shown = "false";
          return;
        }
        tooltip.dataset.shown = "true";
        tooltip.replaceChildren(
          Object.assign(document.createElement("span"), {
            textContent: description.title,
          }),
          Object.assign(document.createElement("span"), {
            textContent: description.margin,
          }),
          ...description.details.map((detail) =>
            Object.assign(document.createElement("span"), {
              textContent: detail,
            }),
          ),
        );
        tooltip.children[0]!.setAttribute("data-tooltip-title", "");
        tooltip.children[1]!.setAttribute("data-tooltip-margin", "");
        tooltip.children[1]!.setAttribute(
          "data-safe",
          String(description.safe),
        );
        const left = u.cursor.left ?? 0;
        const overWidth = u.over.clientWidth;
        const flip = left > overWidth / 2;
        tooltip.style.left = flip ? "" : `${left + 12}px`;
        tooltip.style.right = flip ? `${overWidth - left + 12}px` : "";
      },
    ],
  },
});

export const ConstraintMarginChart = ({
  history,
  series,
  plotHeight,
  xMax,
  formatTick,
  describePoint,
  emptyLabel = "Waiting for the first trial",
}: {
  history: ConstraintMarginHistory;
  /** The constraint drawn; null when the study declares none. */
  series: ConstraintMarginSeries | null;
  /** The plot's height in pixels; the component is exactly this tall. */
  plotHeight: number;
  /** Pins the x axis's right edge; without it the axis follows the last trial. */
  xMax?: number;
  /** The y axis's tick text for a margin value. */
  formatTick: (value: number) => string;
  /** The tooltip's text for the trial at an index of the history; null hides it. */
  describePoint: (index: number) => MarginPointDescription | null;
  emptyLabel?: string;
}) => {
  const chartRootRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(chartRootRef);
  const plotRef = useRef<uPlot | null>(null);
  const data = toConstraintMarginData(history, series);
  const [rangeMin, rangeMax] = marginRange(series?.margins ?? []);
  const width = size?.width ?? 0;
  const hasWidth = width > 0;
  // A rebuild (height, range or series change) starts from the data of the
  // render that caused it; the data effect below only fires when the data
  // itself changes, so it would leave a rebuilt plot empty.
  const dataRef = useRef(data);
  const describeRef = useRef(describePoint);
  useEffect(() => {
    dataRef.current = data;
    describeRef.current = describePoint;
  });

  useEffect(() => {
    const root = chartRootRef.current;
    if (!root || !hasWidth) {
      return;
    }
    const plot = new UPlot(
      chartOptions({
        width: root.clientWidth,
        height: plotHeight,
        range: [rangeMin, rangeMax],
        xMax,
        formatTick,
        describePoint: (index) => describeRef.current(index),
      }),
      dataRef.current,
      root,
    );
    plotRef.current = plot;
    return () => {
      plotRef.current = null;
      plot.destroy();
    };
  }, [hasWidth, plotHeight, rangeMin, rangeMax, xMax, formatTick]);

  useEffect(() => {
    plotRef.current?.setSize({ width, height: plotHeight });
  }, [width, plotHeight]);

  useEffect(() => {
    plotRef.current?.setData(data);
  }, [data, hasWidth]);

  const hasPoint = (data[1] ?? []).some((value) => value !== null);

  return (
    <div
      className={frameStyle}
      style={{ height: plotHeight, minHeight: plotHeight }}
      aria-label="Constraint safety margin history"
    >
      <div ref={chartRootRef} className={chartStyle} />
      {hasPoint ? null : (
        <span className={waitingStyle}>
          {series === null ? "No constraint to draw" : emptyLabel}
        </span>
      )}
    </div>
  );
};
