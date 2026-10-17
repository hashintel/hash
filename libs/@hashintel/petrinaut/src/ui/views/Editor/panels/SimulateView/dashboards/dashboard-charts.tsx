/**
 * Plain SVG charts for dashboard widgets: line, scatter, bar, histogram,
 * heatmap, and a number card. They size to the pixels they are given and
 * draw their own axes, so a card's body is the only layout they need.
 */
import { css } from "@hashintel/ds-helpers/css";

import { formatNumber } from "./dashboard-data";

import type { DashboardHeatmap, DashboardHistogram } from "./dashboard-data";

export const SERIES_COLORS = [
  "#2563eb",
  "#d97706",
  "#059669",
  "#7c3aed",
  "#db2777",
  "#0891b2",
] as const;

const AXIS_COLOR = "#cbd5e1";
const GRID_COLOR = "#f1f5f9";
const TICK_TEXT_COLOR = "#64748b";
const LABEL_TEXT_COLOR = "#334155";

const MARGIN = { top: 12, right: 16, bottom: 46, left: 60 };

const defaultTickFormat = (value: number): string => formatNumber(value, 1);

// -- Empty ---------------------------------------------------------------------------

const emptyStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  textStyle: "sm",
  color: "neutral.s80",
  textAlign: "center",
  paddingX: "4",
});

export const EmptyChart = ({
  size,
  message = "No data for this widget yet",
}: {
  size: Size;
  message?: string;
}) => (
  <div
    className={emptyStyle}
    style={{ width: size.width, height: size.height }}
  >
    {message}
  </div>
);

const truncate = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;

export type Size = { width: number; height: number };

export type Scale = { domain: [number, number]; range: [number, number] };

export const scaleValue = ({ domain, range }: Scale, value: number): number => {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  if (d1 === d0) {
    return (r0 + r1) / 2;
  }
  return r0 + ((value - d0) / (d1 - d0)) * (r1 - r0);
};

/** `count` round-numbered ticks covering `[min, max]`. */
export const niceTicks = (min: number, max: number, count = 5): number[] => {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return [];
  }
  if (max === min) {
    return [min];
  }
  const rawStep = (max - min) / Math.max(1, count - 1);
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const residual = rawStep / magnitude;
  const step =
    (residual >= 5 ? 5 : residual >= 2 ? 2 : residual >= 1 ? 1 : 0.5) *
    magnitude;
  const start = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let tick = start; tick <= max + step * 1e-6; tick += step) {
    ticks.push(Number(tick.toFixed(10)));
  }
  return ticks;
};

const padDomain = (min: number, max: number): [number, number] => {
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    return [0, 1];
  }
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    return [min - pad, max + pad];
  }
  const pad = (max - min) * 0.05;
  return [min - pad, max + pad];
};

export const Axes = ({
  size,
  xScale,
  yScale,
  xLabel,
  yLabel,
  xTicks,
  yTicks,
  xTickFormat,
}: {
  size: Size;
  xScale: Scale;
  yScale: Scale;
  xLabel: string;
  yLabel: string;
  xTicks: number[];
  yTicks: number[];
  xTickFormat?: (value: number) => string;
}) => {
  const plotLeft = MARGIN.left;
  const plotRight = size.width - MARGIN.right;
  const plotTop = MARGIN.top;
  const plotBottom = size.height - MARGIN.bottom;
  const formatXTick = xTickFormat ?? defaultTickFormat;
  return (
    <g>
      {yTicks.map((tick) => {
        const y = scaleValue(yScale, tick);
        return (
          <g key={`y-${tick}`}>
            <line
              x1={plotLeft}
              x2={plotRight}
              y1={y}
              y2={y}
              stroke={GRID_COLOR}
            />
            <text
              x={plotLeft - 8}
              y={y}
              dy="0.32em"
              textAnchor="end"
              fontSize={11}
              fill={TICK_TEXT_COLOR}
            >
              {formatNumber(tick, 2)}
            </text>
          </g>
        );
      })}
      {xTicks.map((tick) => {
        const x = scaleValue(xScale, tick);
        return (
          <text
            key={`x-${tick}`}
            x={x}
            y={plotBottom + 16}
            textAnchor="middle"
            fontSize={11}
            fill={TICK_TEXT_COLOR}
          >
            {formatXTick(tick)}
          </text>
        );
      })}
      <line
        x1={plotLeft}
        x2={plotRight}
        y1={plotBottom}
        y2={plotBottom}
        stroke={AXIS_COLOR}
      />
      <line
        x1={plotLeft}
        x2={plotLeft}
        y1={plotTop}
        y2={plotBottom}
        stroke={AXIS_COLOR}
      />
      {xLabel ? (
        <text
          x={(plotLeft + plotRight) / 2}
          y={size.height - 8}
          textAnchor="middle"
          fontSize={11}
          fontWeight={500}
          fill={LABEL_TEXT_COLOR}
        >
          {xLabel}
        </text>
      ) : null}
      {yLabel ? (
        <text
          transform={`translate(14 ${(plotTop + plotBottom) / 2}) rotate(-90)`}
          textAnchor="middle"
          fontSize={11}
          fontWeight={500}
          fill={LABEL_TEXT_COLOR}
        >
          {yLabel}
        </text>
      ) : null}
    </g>
  );
};

export const plotArea = (size: Size) => ({
  left: MARGIN.left,
  right: size.width - MARGIN.right,
  top: MARGIN.top,
  bottom: size.height - MARGIN.bottom,
});

// -- Line and scatter ---------------------------------------------------------

export type ChartPoint = { x: number; y: number };

export type ChartSeries = {
  name: string;
  color: string;
  points: readonly ChartPoint[];
};

export const LineChart = ({
  series,
  xLabel,
  yLabel,
  size,
  kind,
}: {
  series: readonly ChartSeries[];
  xLabel: string;
  yLabel: string;
  size: Size;
  kind: "line" | "scatter";
}) => {
  const points = series.flatMap((entry) => entry.points);
  if (points.length === 0) {
    return <EmptyChart size={size} />;
  }
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const area = plotArea(size);
  const xDomain: [number, number] =
    kind === "scatter"
      ? padDomain(Math.min(...xs), Math.max(...xs))
      : [Math.min(...xs), Math.max(...xs)];
  const yDomain = padDomain(Math.min(0, ...ys), Math.max(...ys));
  const xScale: Scale = { domain: xDomain, range: [area.left, area.right] };
  const yScale: Scale = { domain: yDomain, range: [area.bottom, area.top] };
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={xLabel}
        yLabel={yLabel}
        xTicks={niceTicks(xDomain[0], xDomain[1], 6)}
        yTicks={niceTicks(yDomain[0], yDomain[1], 5)}
      />
      {series.map((entry) =>
        kind === "line" ? (
          <path
            key={entry.name}
            d={entry.points
              .map(
                (point, index) =>
                  `${index === 0 ? "M" : "L"}${scaleValue(xScale, point.x).toFixed(1)} ${scaleValue(yScale, point.y).toFixed(1)}`,
              )
              .join(" ")}
            fill="none"
            stroke={entry.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ) : (
          <path
            key={entry.name}
            d={entry.points
              .map((point) => {
                const cx = scaleValue(xScale, point.x).toFixed(1);
                const cy = scaleValue(yScale, point.y).toFixed(1);
                return `M${cx} ${cy} m-3.5 0 a3.5 3.5 0 1 0 7 0 a3.5 3.5 0 1 0 -7 0`;
              })
              .join(" ")}
            fill={entry.color}
            fillOpacity={0.75}
          />
        ),
      )}
    </svg>
  );
};

// -- Bar -------------------------------------------------------------------------

export type ChartBar = { label: string; value: number | null; color: string };

export const BarChart = ({
  bars,
  xLabel,
  yLabel,
  size,
}: {
  bars: readonly ChartBar[];
  xLabel: string;
  yLabel: string;
  size: Size;
}) => {
  const values = bars.flatMap((bar) => (bar.value === null ? [] : [bar.value]));
  if (values.length === 0) {
    return <EmptyChart size={size} />;
  }
  const area = plotArea(size);
  const yDomain = padDomain(Math.min(0, ...values), Math.max(0, ...values));
  const yScale: Scale = { domain: yDomain, range: [area.bottom, area.top] };
  const xScale: Scale = {
    domain: [0, bars.length],
    range: [area.left, area.right],
  };
  const slot = (area.right - area.left) / Math.max(1, bars.length);
  const barWidth = Math.min(72, slot * 0.6);
  const zeroY = scaleValue(yScale, 0);
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={xLabel}
        yLabel={yLabel}
        xTicks={[]}
        yTicks={niceTicks(yDomain[0], yDomain[1], 5)}
      />
      {bars.map((bar, index) => {
        const centre = area.left + slot * (index + 0.5);
        const y = bar.value === null ? zeroY : scaleValue(yScale, bar.value);
        return (
          <g key={bar.label}>
            {bar.value !== null ? (
              <rect
                x={centre - barWidth / 2}
                y={Math.min(y, zeroY)}
                width={barWidth}
                height={Math.max(1, Math.abs(zeroY - y))}
                rx={3}
                fill={bar.color}
              />
            ) : null}
            <text
              x={centre}
              y={area.bottom + 16}
              textAnchor="middle"
              fontSize={11}
              fill={TICK_TEXT_COLOR}
            >
              {truncate(bar.label, Math.max(6, Math.floor(slot / 7)))}
            </text>
            {bar.value !== null ? (
              <text
                x={centre}
                y={Math.min(y, zeroY) - 4}
                textAnchor="middle"
                fontSize={11}
                fontWeight={500}
                fill={LABEL_TEXT_COLOR}
              >
                {formatNumber(bar.value, 2)}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
};

// -- Histogram -----------------------------------------------------------------

export const HistogramChart = ({
  histogram,
  xLabel,
  yLabel,
  size,
  color,
}: {
  histogram: DashboardHistogram;
  xLabel: string;
  yLabel: string;
  size: Size;
  color: string;
}) => {
  const area = plotArea(size);
  const { edges, counts } = histogram;
  const xDomain: [number, number] = [edges[0] ?? 0, edges.at(-1) ?? 1];
  const yMax = Math.max(1, ...counts);
  const yDomain: [number, number] = [0, yMax * 1.08];
  const xScale: Scale = { domain: xDomain, range: [area.left, area.right] };
  const yScale: Scale = { domain: yDomain, range: [area.bottom, area.top] };
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={xLabel}
        yLabel={yLabel}
        xTicks={niceTicks(xDomain[0], xDomain[1], 6)}
        yTicks={niceTicks(0, yDomain[1], 5)}
      />
      {counts.map((count, index) => {
        const x0 = scaleValue(xScale, edges[index] ?? 0);
        const x1 = scaleValue(xScale, edges[index + 1] ?? 0);
        const y = scaleValue(yScale, count);
        return (
          <rect
            key={edges[index]}
            x={x0 + 1}
            y={y}
            width={Math.max(1, x1 - x0 - 2)}
            height={Math.max(0, area.bottom - y)}
            fill={color}
            fillOpacity={0.85}
          />
        );
      })}
    </svg>
  );
};

// -- Heatmap ---------------------------------------------------------------------

const heatColor = (share: number): string => {
  // White to blue (#2563eb), with a floor so a tiny share stays visible.
  const t = share <= 0 ? 0 : Math.min(1, 0.12 + share * 0.88);
  const r = Math.round(255 + (37 - 255) * t);
  const g = Math.round(255 + (99 - 255) * t);
  const b = Math.round(255 + (235 - 255) * t);
  return `rgb(${r} ${g} ${b})`;
};

export const HeatmapChart = ({
  heatmap,
  xLabel,
  yLabel,
  size,
}: {
  heatmap: DashboardHeatmap;
  xLabel: string;
  yLabel: string;
  size: Size;
}) => {
  const area = plotArea(size);
  const { times, edges, cells } = heatmap;
  const xDomain: [number, number] = [times[0] ?? 0, times.at(-1) ?? 1];
  const yDomain: [number, number] = [edges[0] ?? 0, edges.at(-1) ?? 1];
  const xScale: Scale = { domain: xDomain, range: [area.left, area.right] };
  const yScale: Scale = { domain: yDomain, range: [area.bottom, area.top] };
  const columnWidth = (area.right - area.left) / Math.max(1, cells.length);
  return (
    <svg width={size.width} height={size.height} role="img">
      {cells.map((column, columnIndex) => {
        const x = area.left + columnIndex * columnWidth;
        return column.map((share, binIndex) => {
          const y0 = scaleValue(yScale, edges[binIndex + 1] ?? 0);
          const y1 = scaleValue(yScale, edges[binIndex] ?? 0);
          return (
            <rect
              key={`${times[columnIndex]}-${edges[binIndex]}`}
              x={x}
              y={y0}
              width={columnWidth + 0.5}
              height={Math.max(0, y1 - y0) + 0.5}
              fill={heatColor(share)}
            />
          );
        });
      })}
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={xLabel}
        yLabel={yLabel}
        xTicks={niceTicks(xDomain[0], xDomain[1], 6)}
        yTicks={niceTicks(yDomain[0], yDomain[1], 5)}
      />
    </svg>
  );
};

// -- Number card -------------------------------------------------------------------

const numberValueStyle = css({
  fontSize: "[34px]",
  lineHeight: "[1.1]",
  fontWeight: "semibold",
  color: "neutral.s120",
  fontVariantNumeric: "tabular-nums",
  letterSpacing: "[-0.02em]",
});

const numberUnitStyle = css({
  marginLeft: "1.5",
  fontSize: "lg",
  fontWeight: "medium",
  color: "neutral.s90",
});

const numberCaptionStyle = css({
  marginTop: "2",
  textStyle: "xs",
  color: "neutral.s80",
});

export const NumberCardBody = ({
  value,
  unit,
  decimals,
  caption,
}: {
  value: number | null;
  unit: string;
  decimals: number;
  caption: string;
}) => (
  <div>
    <div className={numberValueStyle}>
      {value === null ? "–" : formatNumber(value, decimals)}
      {unit && value !== null ? (
        <span className={numberUnitStyle}>{unit}</span>
      ) : null}
    </div>
    <div className={numberCaptionStyle}>{caption}</div>
  </div>
);
