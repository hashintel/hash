import { useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";

import { useElementSize } from "../../../../../../../react/hooks/use-element-size";
import "uplot/dist/uPlot.min.css";

import { useLatest } from "../../../../../../../react/hooks/use-latest";
import { useStableCallback } from "../../../../../../../react/hooks/use-stable-callback";
import {
  formatTimeWithUnit,
  useTimeUnit,
  type TimeUnit,
} from "../../../../../../../react/state/time-unit-context";
import { timeAxisTitle } from "../../../SimulateView/shared/axis-titles";
import { createRunDataBuilder, createStackedDataBuilder } from "./chart-data";
import {
  tooltipDotStyle,
  tooltipLabelStyle,
  tooltipStyle,
  tooltipValueStyle,
} from "./styles";

import type { TimelineChartType } from "../../../../../../../react/state/editor-context";
import type { StreamingStore, TimelineSeriesMeta } from "./types";
import type { FC, RefObject } from "react";

interface TooltipNodes {
  root: HTMLDivElement;
  dot: HTMLDivElement;
  name: HTMLSpanElement;
  value: HTMLSpanElement;
  time: HTMLDivElement;
  frame: HTMLDivElement;
}

function createTooltip(): TooltipNodes {
  const root = document.createElement("div");
  root.className = tooltipStyle;

  const label = document.createElement("div");
  label.className = tooltipLabelStyle;

  const dot = document.createElement("div");
  dot.className = tooltipDotStyle;

  const name = document.createElement("span");

  const value = document.createElement("span");
  value.className = tooltipValueStyle;

  label.append(dot, name, value);

  const time = document.createElement("div");
  time.style.cssText = "font-size:10px;opacity:0.8;margin-top:2px";

  const frame = document.createElement("div");
  frame.style.cssText = "font-size:9px;opacity:0.6;margin-top:2px";

  root.append(label, time, frame);

  return { root, dot, name, value, time, frame };
}

function hitTestStackedBand(
  store: StreamingStore,
  hiddenSeries: Set<string>,
  idx: number,
  yVal: number,
): { seriesIdx: number; value: number } | null {
  if (yVal < 0) {
    return null;
  }
  let cumul = 0;
  for (let i = 0; i < store.series.length; i++) {
    if (hiddenSeries.has(store.series[i]!.seriesId)) {
      continue;
    }
    const v = store.columns[i + 1]![idx] ?? 0;
    cumul += v;
    if (yVal <= cumul) {
      return { seriesIdx: i, value: v };
    }
  }
  return null;
}

interface HoverHit {
  series: TimelineSeriesMeta;
  value: number;
  idx: number;
  time: number;
}

function resolveHoverTarget(
  u: uPlot,
  store: StreamingStore,
  chartType: TimelineChartType,
  hiddenSeries: Set<string>,
  focusedSeriesIdx: number,
): HoverHit | null {
  const idx = u.cursor.idx;
  if (idx == null || idx < 0 || store.length === 0) {
    return null;
  }

  let seriesIdx: number;
  let value: number;

  if (chartType === "stacked") {
    const top = u.cursor.top;
    if (top == null || top < 0) {
      return null;
    }
    const hit = hitTestStackedBand(
      store,
      hiddenSeries,
      idx,
      u.posToVal(top, "y"),
    );
    if (!hit) {
      return null;
    }
    seriesIdx = hit.seriesIdx;
    value = hit.value;
  } else {
    if (focusedSeriesIdx < 1) {
      return null;
    }
    seriesIdx = focusedSeriesIdx - 1;
    if (hiddenSeries.has(store.series[seriesIdx]?.seriesId ?? "")) {
      return null;
    }
    value = store.columns[focusedSeriesIdx]?.[idx] ?? 0;
  }

  const series = store.series[seriesIdx];
  if (!series) {
    return null;
  }

  return { series, value, idx, time: store.columns[0]![idx] ?? 0 };
}

function positionTooltip(
  tooltip: TooltipNodes,
  u: uPlot,
  hit: HoverHit,
  timeUnit: TimeUnit,
): void {
  const t = tooltip;
  t.dot.style.background = hit.series.color;
  t.name.textContent = hit.series.seriesName;
  t.value.textContent = String(hit.value);
  t.time.textContent = formatTimeWithUnit(hit.time.toFixed(3), timeUnit);
  t.frame.textContent = `Frame ${hit.idx}`;

  t.root.style.display = "block";
  const cx = u.cursor.left ?? 0;
  const cy = u.cursor.top ?? 0;
  const ow = u.over.clientWidth;
  const oh = u.over.clientHeight;
  const tw = t.root.offsetWidth;
  const th = t.root.offsetHeight;
  const margin = 10;

  let left = cx - tw / 2;
  if (left < 0) {
    left = 0;
  } else if (left + tw > ow) {
    left = ow - tw;
  }

  let top = cy - th - margin;
  if (top < 0) {
    top = Math.min(cy + margin, oh - th);
  }

  t.root.style.left = `${left}px`;
  t.root.style.top = `${top}px`;
}

function drawPlayhead(u: uPlot, frameIdx: number, withHead: boolean): void {
  const times = u.data[0]!;
  if (times.length === 0) {
    return;
  }

  const dpr = devicePixelRatio;
  const time = times[Math.min(frameIdx, times.length - 1)]!;
  const cx = u.valToPos(time, "x", true);
  const plotTop = u.bbox.top;
  const plotHeight = u.bbox.height;
  const ctx = u.ctx;

  const headW = 12 * dpr;
  const rectH = 6 * dpr;
  const tipH = 6 * dpr;
  const radius = 3 * dpr;
  const tipY = plotTop;
  const baseY = tipY - tipH;
  const topY = baseY - rectH;
  const leftX = cx - headW / 2;
  const rightX = cx + headW / 2;

  ctx.save();

  if (withHead) {
    ctx.fillStyle = "#1e293b";
    ctx.beginPath();
    ctx.moveTo(leftX, topY + radius);
    ctx.arcTo(leftX, topY, leftX + radius, topY, radius);
    ctx.lineTo(rightX - radius, topY);
    ctx.arcTo(rightX, topY, rightX, topY + radius, radius);
    ctx.lineTo(rightX, baseY);
    ctx.lineTo(cx, tipY);
    ctx.lineTo(leftX, baseY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 1 * dpr;
    ctx.stroke();
  }

  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 1.5 * dpr;
  ctx.beginPath();
  ctx.moveTo(cx, withHead ? tipY - 4 * dpr : tipY);
  ctx.lineTo(cx, tipY + plotHeight);
  ctx.stroke();

  ctx.restore();
}

/** Width of one firing tick, in CSS pixels. */
const TICK_WIDTH = 1.5;
/** Ticks closer than this (CSS pixels) would overlap, so the stretch is shaded. */
const TICK_MERGE_GAP = 3;
/** Fewest ticks that are shaded as one stretch rather than drawn one by one. */
const TICK_MERGE_MIN = 3;

/**
 * Draws a series of per-frame event counts as one vertical tick per frame
 * with a count above 0. Where firings come so close that the ticks would
 * overlap, the stretch is shaded instead of drawn as a wall of lines.
 */
function drawEventTicks(u: uPlot, seriesIdx: number, color: string): void {
  const times = u.data[0]!;
  const values = u.data[seriesIdx];
  if (!values || times.length === 0) {
    return;
  }

  const dpr = devicePixelRatio;
  const ctx = u.ctx;
  const inset = 4 * dpr;
  const top = u.bbox.top + inset;
  const height = u.bbox.height - inset * 2;
  const tickW = TICK_WIDTH * dpr;
  const mergeGap = TICK_MERGE_GAP * dpr;

  // A run of ticks that would overlap; flushed as ticks or as one shaded box.
  const run: number[] = [];
  const flush = () => {
    if (run.length === 0) {
      return;
    }
    if (run.length >= TICK_MERGE_MIN) {
      // Shade the stretch and mark where it starts and ends, so a burst of
      // firings keeps a firm edge on either side.
      const first = run[0]!;
      const last = run[run.length - 1]!;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(first - tickW / 2, top, last - first + tickW, height);
      ctx.globalAlpha = 1;
      ctx.fillRect(first - tickW / 2, top, tickW, height);
      ctx.fillRect(last - tickW / 2, top, tickW, height);
    } else {
      for (const x of run) {
        ctx.fillRect(x - tickW / 2, top, tickW, height);
      }
    }
    run.length = 0;
  };

  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < times.length; i++) {
    const value = values[i];
    if (value == null || !(value > 0)) {
      continue;
    }
    const x = u.valToPos(times[i]!, "x", true);
    if (run.length > 0 && x - run[run.length - 1]! < mergeGap) {
      run.push(x);
    } else {
      flush();
      run.push(x);
    }
  }
  flush();
  ctx.restore();
}

/**
 * `full` is the one-chart timeline with both axes. `lane` is one row of the
 * split timeline: a single series, no value axis, the time axis only when
 * asked for, so stacked lanes line up and read as one chart.
 */
export type ChartVariant = "full" | "lane";

/**
 * How a lane draws its series: `line` for a quantity over time (a token
 * count), `ticks` for events (one tick per frame in which a transition
 * fired). The one-chart variant always draws lines.
 */
export type LanePlot = "line" | "ticks";

interface ChartOptions {
  store: StreamingStore;
  storeRef: RefObject<StreamingStore>;
  chartType: TimelineChartType;
  variant: ChartVariant;
  lanePlot: LanePlot;
  showTimeAxis: boolean;
  /** The y axis's title; the one-chart variant only, lanes carry none. */
  yLabel: string | undefined;
  hiddenSeries: Set<string>;
  size: { width: number; height: number };
  onScrub: (frameIndex: number) => void;
  getPlayheadFrame: () => number;
  tooltip: TooltipNodes;
  /** PROTOTYPE: the net's time unit, for the time axis and tooltip. */
  timeUnit: TimeUnit;
}

function buildUPlotOptions(opts: ChartOptions): uPlot.Options {
  const {
    store,
    storeRef,
    chartType,
    variant,
    lanePlot,
    showTimeAxis,
    yLabel,
    hiddenSeries,
    size,
    onScrub,
    getPlayheadFrame,
    tooltip: t,
    timeUnit,
  } = opts;
  const lane = variant === "lane";
  const ticks = lane && lanePlot === "ticks";

  let focused = -1;

  const updateTooltip = (u: uPlot) => {
    const hit = resolveHoverTarget(
      u,
      storeRef.current,
      chartType,
      hiddenSeries,
      focused,
    );
    if (!hit) {
      t.root.style.display = "none";
      return;
    }
    positionTooltip(t, u, hit, timeUnit);
  };

  const series: uPlot.Series[] = [{ label: "Time" }];
  let bands: uPlot.Band[] | undefined;

  if (chartType === "stacked") {
    const visible = store.series
      .filter((p) => !hiddenSeries.has(p.seriesId))
      .reverse();
    for (const p of visible) {
      series.push({
        label: p.seriesName,
        stroke: p.color,
        fill: `color-mix(in srgb, ${p.color} 53%, transparent)`,
        width: 2,
      });
    }
    if (visible.length > 1) {
      bands = [];
      for (let i = 1; i < visible.length; i++) {
        bands.push({ series: [i, i + 1] as [number, number] });
      }
    }
  } else {
    for (const p of store.series) {
      series.push({
        label: p.seriesName,
        stroke: p.color,
        fill:
          lane && !ticks
            ? `color-mix(in srgb, ${p.color} 18%, transparent)`
            : undefined,
        width: 2,
        show: !hiddenSeries.has(p.seriesId),
        // Ticks are drawn by hand in the draw hook; uPlot draws no path.
        ...(ticks ? { paths: () => null, points: { show: false } } : {}),
      });
    }
  }

  return {
    width: size.width,
    height: size.height,
    series,
    bands,
    pxAlign: false,
    padding: lane ? [showTimeAxis ? 0 : 6, 8, 2, 8] : [0, 8, 4, null],
    cursor: {
      lock: false,
      drag: { x: false, y: false, setScale: false },
      focus: { prox: 16 },
      bind: {
        mousedown: (u, _targ, handler) => (e: MouseEvent) => {
          handler(e);
          if (u.cursor.left != null && u.cursor.left >= 0) {
            onScrub(u.posToIdx(u.cursor.left));
          }
          return null;
        },
        mousemove: (u, _targ, handler) => (e: MouseEvent) => {
          handler(e);
          if (e.buttons === 1 && u.cursor.left != null && u.cursor.left >= 0) {
            onScrub(u.posToIdx(u.cursor.left));
          }
          return null;
        },
      },
    },
    legend: { show: false },
    focus: { alpha: chartType === "stacked" ? 1 : 0.3 },
    axes: [
      {
        show: showTimeAxis,
        side: 0,
        ...(lane
          ? {}
          : {
              label: timeAxisTitle(timeUnit),
              labelSize: 14,
              labelGap: 0,
              labelFont: "10px system-ui",
            }),
        size: 26,
        font: "10px system-ui",
        stroke: "#475569",
        grid: { stroke: "#f3f4f6", width: 1 },
        ticks: { stroke: "#cbd5e1", width: 1, size: 6 },
        values: (_u, vals) => vals.map((v) => formatTimeWithUnit(v, timeUnit)),
      },
      {
        show: !lane,
        ...(lane || yLabel === undefined
          ? {}
          : {
              label: yLabel,
              labelSize: 14,
              labelGap: 0,
              labelFont: "10px system-ui",
            }),
        size: 54,
        font: "10px system-ui",
        stroke: "#999",
        grid: { stroke: "#f3f4f6", width: 1, dash: [4, 4] },
        ticks: { stroke: "#e5e7eb", width: 1 },
      },
    ],
    scales: {
      x: { time: false, range: (_u, min, max) => [min, max] },
      y: ticks
        ? { auto: false, range: [0, 1] }
        : {
            auto: true,
            range: (_u, min, max) => [
              Math.min(0, min),
              Math.max(1, max * 1.05),
            ],
          },
    },
    hooks: {
      drawClear: [
        (u) => {
          const { ctx } = u;
          const { left: bx, width: bw, top: by } = u.bbox;
          const dpr = devicePixelRatio;
          ctx.save();
          ctx.strokeStyle = "#cbd5e1";
          ctx.lineWidth = dpr;
          ctx.beginPath();
          ctx.moveTo(bx, by - 0.5 * dpr);
          ctx.lineTo(bx + bw, by - 0.5 * dpr);
          ctx.stroke();
          ctx.restore();
        },
      ],
      setSeries: [
        (u, sIdx) => {
          focused = sIdx ?? -1;
          updateTooltip(u);
        },
      ],
      setCursor: [(u) => updateTooltip(u)],
      draw: [
        (u) => {
          if (ticks) {
            // Series i is store series i - 1; take its colour from the store.
            for (let i = 1; i < u.series.length; i++) {
              const meta = storeRef.current.series[i - 1];
              if (u.series[i]!.show !== false && meta) {
                drawEventTicks(u, i, meta.color);
              }
            }
          }
          drawPlayhead(u, getPlayheadFrame(), showTimeAxis);
        },
      ],
    },
  };
}

function attachRulerScrubbing(
  u: uPlot,
  onScrub: (frameIndex: number) => void,
): () => void {
  let dragging = false;
  let overRect: DOMRect | null = null;

  const onDown = (e: PointerEvent) => {
    overRect = u.over.getBoundingClientRect();
    if (e.clientY >= overRect.top) {
      return;
    }
    if (e.clientX < overRect.left || e.clientX > overRect.right) {
      return;
    }
    dragging = true;
    u.root.setPointerCapture(e.pointerId);
    const x = Math.max(0, Math.min(e.clientX - overRect.left, overRect.width));
    onScrub(u.posToIdx(x));
  };

  const onMove = (e: PointerEvent) => {
    if (dragging && overRect) {
      const x = Math.max(
        0,
        Math.min(e.clientX - overRect.left, overRect.width),
      );
      onScrub(u.posToIdx(x));
    }
  };

  const onUp = (e: PointerEvent) => {
    if (dragging) {
      dragging = false;
      u.root.releasePointerCapture(e.pointerId);
    }
  };

  u.root.addEventListener("pointerdown", onDown);
  u.root.addEventListener("pointermove", onMove);
  u.root.addEventListener("pointerup", onUp);
  u.root.addEventListener("pointercancel", onUp);

  return () => {
    u.root.removeEventListener("pointerdown", onDown);
    u.root.removeEventListener("pointermove", onMove);
    u.root.removeEventListener("pointerup", onUp);
    u.root.removeEventListener("pointercancel", onUp);
  };
}

export const UPlotChart: FC<{
  store: StreamingStore;
  chartType: TimelineChartType;
  hiddenSeries: Set<string>;
  totalFrames: number;
  currentFrameIndex: number;
  onScrub: (frameIndex: number) => void;
  className?: string;
  /**
   * Hold the chart as it stands. Data and playhead updates are skipped and
   * applied together when it resumes, so an off-screen chart costs nothing.
   */
  paused?: boolean;
  variant?: ChartVariant;
  /** Lanes only: plot this one series and treat every other as hidden. */
  onlySeriesId?: string;
  /** Lanes only: draw the time axis (and the playhead's head) above the plot. */
  showTimeAxis?: boolean;
  /** Lanes only: a line over time (default) or one tick per event frame. */
  lanePlot?: LanePlot;
  /** The y axis's title, e.g. "Tokens"; the one-chart variant only. */
  yLabel?: string;
}> = ({
  store,
  chartType: requestedChartType,
  hiddenSeries: requestedHiddenSeries,
  totalFrames,
  currentFrameIndex,
  onScrub,
  className,
  paused = false,
  variant = "full",
  onlySeriesId,
  showTimeAxis: requestedShowTimeAxis,
  lanePlot = "line",
  yLabel,
}) => {
  "use no memo";

  const { unit: timeUnit } = useTimeUnit();
  const showTimeAxis = requestedShowTimeAxis ?? variant === "full";

  // A lane is always a plain line chart of one series.
  const chartType: TimelineChartType =
    variant === "lane" ? "run" : requestedChartType;
  const hiddenSeries = useMemo(
    () =>
      onlySeriesId === undefined
        ? requestedHiddenSeries
        : new Set(
            store.series
              .map((series) => series.seriesId)
              .filter((seriesId) => seriesId !== onlySeriesId),
          ),
    [onlySeriesId, requestedHiddenSeries, store.series],
  );

  const wrapperRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<uPlot | null>(null);
  const playheadFrameRef = useRef(currentFrameIndex);
  const storeRef = useLatest(store);

  // One builder per chart: each keeps the columns it has already made.
  const [buildRunData] = useState(createRunDataBuilder);
  const [buildStackedData] = useState(createStackedDataBuilder);

  const size = useElementSize(wrapperRef);
  const hasSize = size != null;
  const dataLength = store.length;

  const onScrubFrame = useStableCallback((idx: number) => {
    onScrub(Math.max(0, Math.min(idx, totalFrames - 1)));
  });

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper || !hasSize) {
      return;
    }

    const initialSize = {
      width: wrapper.clientWidth,
      height: wrapper.clientHeight,
    };

    const initialData =
      chartType === "stacked"
        ? buildStackedData(store, hiddenSeries)
        : buildRunData(store, hiddenSeries);

    const tooltip = createTooltip();

    const opts = buildUPlotOptions({
      store,
      storeRef,
      chartType,
      variant,
      lanePlot,
      showTimeAxis,
      yLabel,
      hiddenSeries,
      size: initialSize,
      onScrub: onScrubFrame,
      getPlayheadFrame: () => playheadFrameRef.current,
      tooltip,
      timeUnit,
    });

    chartRef.current?.destroy();

    // eslint-disable-next-line new-cap -- uPlot's constructor is lowercase by convention
    const u = new uPlot(opts, initialData, wrapper);
    chartRef.current = u;

    u.over.appendChild(tooltip.root);

    const cleanupRuler = attachRulerScrubbing(u, onScrubFrame);

    return () => {
      cleanupRuler();
      u.destroy();
      chartRef.current = null;
    };
  }, [
    buildRunData,
    buildStackedData,
    chartType,
    hiddenSeries,
    store,
    store.series.length,
    storeRef,
    hasSize,
    onScrubFrame,
    variant,
    lanePlot,
    showTimeAxis,
    yLabel,
    timeUnit,
  ]);

  useEffect(() => {
    if (chartRef.current && size && size.width > 0 && size.height > 0) {
      chartRef.current.setSize(size);
    }
  }, [size]);

  useEffect(() => {
    if (paused) {
      return;
    }

    const data =
      chartType === "stacked"
        ? buildStackedData(store, hiddenSeries, dataLength)
        : buildRunData(store, hiddenSeries, dataLength);

    chartRef.current?.setData(data);
  }, [
    buildRunData,
    buildStackedData,
    chartType,
    dataLength,
    hiddenSeries,
    paused,
    store,
  ]);

  useEffect(() => {
    playheadFrameRef.current = currentFrameIndex;
    if (!paused) {
      chartRef.current?.redraw(false, false);
    }
  }, [currentFrameIndex, paused]);

  return <div ref={wrapperRef} className={className} />;
};
