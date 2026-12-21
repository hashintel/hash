/**
 * The bodies of the optimisation report's widgets: the best configuration
 * (stat cells plus parameter and constraint tables), the baseline-vs-best
 * objective distribution, the parameter importance ranking, and the two
 * interpolated surfaces over a pair of optimised parameters with a colour
 * bar. Each reads one experiment source's optimisation summary.
 */
import { use, useState } from "react";

import { Chip, SegmentedControl, Select } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { ExperimentsContext } from "../../../../../../react/experiments/context";
import { OptimizationsContext } from "../../../../../../react/optimizations/context";
import {
  ContourSurface,
  type ContourSurfaceRamp,
} from "../../../../../components/contour-surface";
import { RED_GREEN_STOPS } from "../../../../../shared/color-ramp";
import {
  type BestScenarioSave,
  SaveBestAsScenarioButton,
  useSaveBestAsScenario,
} from "../experiments/shared/save-best-as-scenario";
import { AXIS_TITLE_SIZE, SurfaceAxisTitles } from "../shared/axis-titles";
import {
  SurfaceLegend,
  surfacePlotStyle,
  surfaceRowStyle,
} from "../shared/surface-legend";
import { comparisonTrialOf } from "./comparison-field";
import {
  Axes,
  EmptyChart,
  niceTicks,
  plotArea,
  type Scale,
  scaleValue,
  type Size,
} from "./dashboard-charts";
import { type DashboardExperimentSource, formatNumber } from "./dashboard-data";
import { ExperimentConfig } from "./experiment-config";
import { OPTIMIZATION_VIEW_LABELS } from "./optimization-template";
import {
  bestConfiguration,
  boxFromCounts,
  comparisonMetricId,
  comparisonObjective,
  trialConfiguration,
  importanceRows,
  objectiveDistribution,
  SURFACE_GRID_SIZE,
  trialSurfaceField,
} from "./optimization-widget-data";

import type { DashboardOptimizationWidget } from "../../../../../../react/dashboards/context";
import type { ExperimentRecord } from "../../../../../../react/experiments/context";
import type { OptimizationRecord } from "../../../../../../react/optimizations/context";
import type {
  DashboardOptimizationSummary,
  DashboardOptimizationTrial,
} from "./optimization-summary";
import type {
  DistributionComparison,
  ObjectiveDistribution,
} from "./optimization-widget-data";

const BASELINE_COLOR = "#cbd5e1";
const BEST_COLOR = "#3b82f6";
const LABEL_COLOR = "#2563eb";
const TICK_TEXT_COLOR = "#64748b";
const AXIS_COLOR = "#cbd5e1";

// -- Shared ---------------------------------------------------------------------

const fillStyle = css({
  display: "flex",
  flexDirection: "column",
  width: "full",
  height: "full",
  minWidth: "[0]",
  minHeight: "[0]",
});

const toolbarStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "flex-end",
  gap: "2",
  flexShrink: "0",
  minHeight: "[24px]",
});

const legendStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  textStyle: "xs",
  color: "neutral.s90",
  "& > span": { display: "inline-flex", alignItems: "center", gap: "1.5" },
  "& i": { display: "inline-block", width: "[10px]", height: "[10px]" },
});

const axisLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[6px]",
});

const footerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "4",
  flexShrink: "0",
  paddingTop: "2",
  marginTop: "1",
  borderTopWidth: "[1px]",
  borderTopStyle: "solid",
  borderTopColor: "neutral.bd.subtle",
  textStyle: "xs",
  color: "neutral.s90",
  "& > label": {
    display: "inline-flex",
    alignItems: "center",
    gap: "1.5",
    minWidth: "[0]",
  },
});

const chartFrameStyle = css({ flex: "[1]", minHeight: "[0]" });

const TOOLBAR_HEIGHT = 28;
const FOOTER_HEIGHT = 40;

// -- Best configuration -------------------------------------------------------------

const bestStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  width: "full",
  height: "full",
  minHeight: "[0]",
  overflow: "hidden",
});

// A column grows with its stacked content; the columns' grid scrolls.
export const bestColumnStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  minWidth: "[0]",
});

export const bestHeadingRowStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
  "& > h3": {
    textStyle: "base",
    fontWeight: "semibold",
    color: "neutral.s120",
  },
  "& > div": { display: "flex", alignItems: "center", gap: "2" },
});

export const statGridStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: "[1px]",
  backgroundColor: "neutral.bd.subtle",
  borderRadius: "lg",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  overflow: "hidden",
  flexShrink: "0",
});

export const statCellStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  paddingX: "3",
  paddingY: "2.5",
  backgroundColor: "neutral.s00",
  minWidth: "[0]",
  "& > span": {
    textStyle: "xs",
    color: "neutral.s80",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "& > strong": {
    fontSize: "[18px]",
    lineHeight: "[24px]",
    fontWeight: "semibold",
    color: "neutral.s120",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "&[data-objective] > strong": { color: "[#15803d]" },
});

// With a comparison experiment the card splits into one column per
// experiment: everything in a column stacks.
const bestColumnsStyle = css({
  display: "grid",
  gap: "4",
  width: "full",
  height: "full",
  minHeight: "[0]",
  overflow: "auto",
});

export const columnStatGridStyle = css({
  gridTemplateColumns: "[repeat(2, minmax(0, 1fr))]",
});

// Stacked tables take their full height; the columns' grid scrolls instead.
const columnTablesStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  "& > section > div": { overflow: "visible" },
});

export const columnHeadingStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
  "& > strong": {
    textStyle: "sm",
    fontWeight: "semibold",
    color: "neutral.s120",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

export const columnSetUpStyle = css({
  borderTopWidth: "[1px]",
  borderTopStyle: "solid",
  borderTopColor: "neutral.bd.subtle",
  paddingTop: "3",
  "& > summary": {
    display: "flex",
    alignItems: "center",
    gap: "1",
    width: "fit",
    cursor: "pointer",
    textStyle: "xs",
    fontWeight: "medium",
    color: "neutral.s90",
    listStyle: "none",
    "&::-webkit-details-marker": { display: "none" },
    "&::before": {
      content: '"▸"',
      display: "inline-block",
      transition: "[transform 120ms ease]",
    },
    _hover: { color: "neutral.s110" },
  },
  "&[open] > summary": { marginBottom: "2" },
  "&[open] > summary::before": { transform: "rotate(90deg)" },
});

const tablesRowStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "3",
  flex: "[1]",
  minHeight: "[0]",
});

export const miniTableStyle = css({
  display: "flex",
  flexDirection: "column",
  minHeight: "[0]",
  borderRadius: "lg",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  overflow: "hidden",
  "& > header": {
    display: "flex",
    alignItems: "center",
    gap: "2",
    paddingX: "3",
    paddingY: "2",
    textStyle: "sm",
    fontWeight: "medium",
    color: "neutral.s120",
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.bd.subtle",
    flexShrink: "0",
  },
  "& > div": { overflow: "auto", minHeight: "[0]" },
  "& table": { width: "full", borderCollapse: "collapse", textStyle: "xs" },
  "& th": {
    textAlign: "left",
    fontWeight: "normal",
    color: "neutral.s80",
    paddingX: "3",
    paddingY: "1.5",
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.bd.subtle",
    position: "sticky",
    top: "[0]",
    backgroundColor: "neutral.s00",
  },
  "& td": {
    paddingX: "3",
    paddingY: "1.5",
    color: "neutral.s120",
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.a20",
  },
  "& [data-numeric]": {
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
});

const formatValue = (value: number, integer: boolean): string =>
  Number.isNaN(value)
    ? "—"
    : integer
      ? String(Math.round(value))
      : formatNumber(value, 2);

const SAMPLE_SAVE: BestScenarioSave = {
  save: null,
  reason: "A sample experiment has no scenario to save",
  savedName: null,
};

const ExperimentBestSave = ({
  experiment,
  study,
}: {
  experiment: ExperimentRecord;
  study: OptimizationRecord | null;
}) => {
  const save = useSaveBestAsScenario(experiment, study);
  return <SaveBestAsScenarioButton variant="solid" save={save} />;
};

/**
 * Save as scenario over the dashboard's best configuration: the session's
 * experiment record and study behind the source, when the source is one of
 * them rather than a built-in sample.
 */
const BestConfigurationSave = ({
  source,
}: {
  source: DashboardExperimentSource;
}) => {
  const { experiments } = use(ExperimentsContext);
  const { optimizations } = use(OptimizationsContext);
  const experiment =
    experiments.find((candidate) => candidate.id === source.id) ?? null;
  if (experiment === null) {
    return <SaveBestAsScenarioButton variant="solid" save={SAMPLE_SAVE} />;
  }
  const study =
    optimizations.find(
      (candidate) => candidate.origin.experimentId === experiment.id,
    ) ?? null;
  return <ExperimentBestSave experiment={experiment} study={study} />;
};

const BestConfigurationView = ({
  source,
  summary,
  layout = "row",
  comparisonTrial = null,
}: {
  source: DashboardExperimentSource;
  summary: DashboardOptimizationSummary;
  /** `column`: one experiment's column beside a comparison's, everything stacked. */
  layout?: "row" | "column";
  /** Set out this trial of the study as the comparison instead of the best trial. */
  comparisonTrial?: number | null;
}) => {
  const column = layout === "column";
  const comparing = comparisonTrial !== null;
  const best =
    comparisonTrial === null
      ? bestConfiguration(source, summary)
      : trialConfiguration(source, summary, comparisonTrial);
  const tableLabel = comparing ? `Trial ${comparisonTrial + 1}` : "Best";
  if (best === null) {
    return (
      <p className={css({ textStyle: "sm", color: "neutral.s80" })}>
        {comparing
          ? "This trial is no longer in the study."
          : "No completed trial yet."}
      </p>
    );
  }
  const range =
    best.p10 === null || best.p90 === null
      ? "—"
      : `${formatNumber(best.p10, 1)}–${formatNumber(best.p90, 1)}`;
  return (
    <div
      className={column ? bestColumnStyle : bestStyle}
      data-best-configuration={comparing ? undefined : true}
      data-comparison-configuration={comparing ? true : undefined}
    >
      {column ? (
        <div className={columnHeadingStyle}>
          <strong title={source.name}>{source.name}</strong>
          <Chip size="xs" variant="soft" color={comparing ? "grey" : "purple"}>
            {comparing ? "Comparison" : "Optimisation"}
          </Chip>
        </div>
      ) : null}
      <div className={bestHeadingRowStyle}>
        <h3>Trial {best.trial + 1}</h3>
        {comparing ? null : (
          <div>
            <BestConfigurationSave source={source} />
          </div>
        )}
      </div>
      <dl className={cx(statGridStyle, column && columnStatGridStyle)}>
        <div className={statCellStyle} data-objective>
          <span>Objective — median</span>
          <strong title={best.objectiveLabel}>
            {best.objective === null
              ? "pruned"
              : formatNumber(best.objective, 1)}{" "}
            <span className={css({ fontSize: "xs", fontWeight: "normal" })}>
              {best.objectiveLabel}
            </span>
          </strong>
        </div>
        <div className={statCellStyle}>
          <span>P10–P90</span>
          <strong>{range}</strong>
        </div>
        <div className={statCellStyle}>
          <span>Number of runs</span>
          <strong>{best.runs}</strong>
        </div>
        <div className={statCellStyle}>
          <span>Constraints violated</span>
          <strong>
            {summary.constraints.length === 0
              ? "—"
              : `${best.violatedCount} of ${summary.constraints.length}`}
          </strong>
        </div>
      </dl>
      <div className={column ? columnTablesStyle : tablesRowStyle}>
        <section
          className={miniTableStyle}
          aria-label={`${tableLabel} parameters`}
        >
          <header>
            Parameters
            <Chip size="xs" variant="soft" color="grey">
              {best.parameters.length}
            </Chip>
          </header>
          <div>
            <table>
              <thead>
                <tr>
                  <th>name</th>
                  <th data-numeric>Value</th>
                </tr>
              </thead>
              <tbody>
                {best.parameters.map((row) => (
                  <tr key={row.name}>
                    <td>{row.name}</td>
                    <td data-numeric>{formatValue(row.value, row.integer)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section
          className={miniTableStyle}
          aria-label={`${tableLabel} constraints`}
        >
          <header>
            Constraints
            <Chip size="xs" variant="soft" color="grey">
              {best.constraints.length}
            </Chip>
          </header>
          <div>
            {best.constraints.length === 0 ? (
              <p
                className={css({
                  textStyle: "xs",
                  color: "neutral.s80",
                  padding: "3",
                })}
              >
                This study has no constraints.
              </p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>name</th>
                    <th data-numeric>Violated in</th>
                  </tr>
                </thead>
                <tbody>
                  {best.constraints.map((row) => (
                    <tr key={row.name}>
                      <td>{row.name}</td>
                      <td data-numeric>{row.violatedPercent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
      {column ? (
        <details
          className={columnSetUpStyle}
          aria-label={`Set-up of ${source.name}`}
        >
          <summary>Set-up</summary>
          <ExperimentConfig source={source} />
        </details>
      ) : null}
    </div>
  );
};

/** The comparison experiment's column: its objective and its set-up. */
const ComparisonColumn = ({
  source,
  summary,
  metricId,
}: {
  source: DashboardExperimentSource;
  summary: DashboardOptimizationSummary;
  /** The comparison's metric read as the objective; null for the default. */
  metricId: string | null;
}) => {
  const result = comparisonObjective(source, summary, metricId);
  const resolvedMetricId = comparisonMetricId(source, summary, metricId);
  const metricLabel =
    source.metrics.find((metric) => metric.id === resolvedMetricId)?.label ??
    summary.objectiveLabel;
  const range =
    result.p10 === null || result.p90 === null
      ? "—"
      : `${formatNumber(result.p10, 1)}–${formatNumber(result.p90, 1)}`;
  return (
    <div className={bestColumnStyle} data-comparison-configuration>
      <div className={columnHeadingStyle}>
        <strong title={source.name}>{source.name}</strong>
        <Chip size="xs" variant="soft" color="grey">
          Comparison
        </Chip>
      </div>
      {/* What the comparison stands for, set like the best card's trial: its
          own best trial when it ran an optimisation, else its scenario. */}
      <div className={bestHeadingRowStyle}>
        <h3>
          {source.optimization?.best
            ? `Trial ${source.optimization.best.trial + 1}`
            : (source.config.scenarioName ?? "No scenario")}
        </h3>
      </div>
      <dl className={cx(statGridStyle, columnStatGridStyle)}>
        <div className={statCellStyle}>
          <span>Objective — median</span>
          <strong title={metricLabel}>
            {result.objective === null
              ? "—"
              : formatNumber(result.objective, 1)}{" "}
            <span className={css({ fontSize: "xs", fontWeight: "normal" })}>
              {metricLabel}
            </span>
          </strong>
        </div>
        <div className={statCellStyle}>
          <span>P10–P90</span>
          <strong>{range}</strong>
        </div>
        <div className={statCellStyle}>
          <span>Number of runs</span>
          <strong>{result.runs}</strong>
        </div>
        <div className={statCellStyle}>
          <span>Scenario</span>
          <strong>{source.config.scenarioName ?? "No scenario"}</strong>
        </div>
      </dl>
      <details
        className={columnSetUpStyle}
        aria-label={`Set-up of ${source.name}`}
      >
        <summary>Set-up</summary>
        <ExperimentConfig source={source} />
      </details>
    </div>
  );
};

// -- Objective distribution -----------------------------------------------------------

/** The run distributions as box plots: min, Q1, median, Q3, max. */
const DistributionBoxes = ({
  distribution,
  size,
}: {
  distribution: ObjectiveDistribution;
  size: Size;
}) => {
  const { edges, best, baseline: base } = distribution;
  const series = [
    ...(base
      ? [
          {
            label: "Comparison",
            color: BASELINE_COLOR,
            box: boxFromCounts(edges, base.counts),
          },
        ]
      : []),
    {
      label: `Best trial ${best.trial + 1}`,
      color: BEST_COLOR,
      box: boxFromCounts(edges, best.counts),
    },
  ].flatMap((entry) =>
    entry.box === null ? [] : [{ ...entry, box: entry.box }],
  );
  if (series.length === 0) {
    return <EmptyChart size={size} message="Nothing to plot yet." />;
  }
  const area = plotArea(size);
  const low = Math.min(...series.map((entry) => entry.box.min));
  const high = Math.max(...series.map((entry) => entry.box.max));
  const pad = (high - low || 1) * 0.1;
  const yScale: Scale = {
    domain: [low - pad, high + pad],
    range: [area.bottom, area.top],
  };
  const xScale: Scale = {
    domain: [0, series.length],
    range: [area.left, area.right],
  };
  const slot = (area.right - area.left) / series.length;
  const boxWidth = Math.min(64, slot * 0.4);
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel=""
        yLabel="objective"
        xTicks={[]}
        yTicks={niceTicks(low - pad, high + pad, 5)}
      />
      {series.map((entry, index) => {
        const { box } = entry;
        const centre = scaleValue(xScale, index + 0.5);
        const capHalf = boxWidth / 4;
        const y = (value: number) => scaleValue(yScale, value);
        return (
          <g key={entry.label}>
            <line
              x1={centre}
              x2={centre}
              y1={y(box.max)}
              y2={y(box.q3)}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <line
              x1={centre}
              x2={centre}
              y1={y(box.q1)}
              y2={y(box.min)}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <line
              x1={centre - capHalf}
              x2={centre + capHalf}
              y1={y(box.max)}
              y2={y(box.max)}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <line
              x1={centre - capHalf}
              x2={centre + capHalf}
              y1={y(box.min)}
              y2={y(box.min)}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <rect
              x={centre - boxWidth / 2}
              y={y(box.q3)}
              width={boxWidth}
              height={Math.max(1, y(box.q1) - y(box.q3))}
              fill={entry.color}
              opacity={0.45}
              stroke={entry.color}
              strokeWidth={1.2}
              rx={2}
            />
            <line
              x1={centre - boxWidth / 2}
              x2={centre + boxWidth / 2}
              y1={y(box.median)}
              y2={y(box.median)}
              stroke="#111827"
              strokeWidth={1.6}
            />
            <text
              x={centre}
              y={y(box.max) - 6}
              textAnchor="middle"
              fontSize={11}
              fill="#374151"
            >
              {formatNumber(box.median, 1)}
            </text>
            <text
              x={centre}
              y={area.bottom + 16}
              textAnchor="middle"
              fontSize={11}
              fill={TICK_TEXT_COLOR}
            >
              {entry.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const ObjectiveDistributionView = ({
  source,
  summary,
  baseline,
  comparison,
  size,
  plot,
  onPlotChange,
}: {
  source: DashboardExperimentSource;
  summary: DashboardOptimizationSummary;
  baseline: DashboardExperimentSource | null;
  comparison: DistributionComparison;
  size: Size;
  plot: "histogram" | "box";
  onPlotChange?: (plot: "histogram" | "box") => void;
}) => {
  const distribution = objectiveDistribution(
    source,
    summary,
    baseline,
    undefined,
    comparison,
  );
  if (distribution === null) {
    return (
      <EmptyChart
        size={size}
        message="The objective keeps one value per frame, so the runs cannot be binned."
      />
    );
  }
  const chartSize = { width: size.width, height: size.height - TOOLBAR_HEIGHT };
  const area = plotArea(chartSize);
  const { edges, best, baseline: base } = distribution;
  const binCount = edges.length - 1;
  const yMax = Math.max(1, ...best.counts, ...(base?.counts ?? []));
  const xScale: Scale = {
    domain: [edges[0]!, edges[binCount]!],
    range: [area.left, area.right],
  };
  const yScale: Scale = {
    domain: [0, yMax * 1.15],
    range: [area.bottom, area.top],
  };
  const binWidth = (area.right - area.left) / binCount;
  const barWidth = Math.max(4, (binWidth - 10) / (base ? 2 : 1));
  const meanLine = (mean: number, color: string, label: string, dx: number) => {
    const x = scaleValue(xScale, mean);
    return (
      <g key={label}>
        <line
          x1={x}
          x2={x}
          y1={area.top}
          y2={area.bottom}
          stroke={color}
          strokeDasharray="3 3"
        />
        <text
          x={x + dx}
          y={area.top + 10}
          textAnchor={dx < 0 ? "end" : "start"}
          fontSize={10}
          fill={color}
        >
          {label}
        </text>
      </g>
    );
  };
  return (
    <div className={fillStyle}>
      <div className={toolbarStyle}>
        <div className={legendStyle}>
          {base ? (
            <span>
              <i style={{ background: BASELINE_COLOR }} /> Comparison
            </span>
          ) : null}
          <span>
            <i style={{ background: BEST_COLOR }} /> Best trial {best.trial + 1}
          </span>
        </div>
        {onPlotChange ? (
          <SegmentedControl
            size="xxs"
            aria-label="Objective distribution plot"
            items={[
              { value: "histogram", label: "Histogram" },
              { value: "box", label: "Box plot" },
            ]}
            value={plot}
            onChange={(value) => onPlotChange(value as "histogram" | "box")}
          />
        ) : null}
      </div>
      {plot === "box" ? (
        <DistributionBoxes distribution={distribution} size={chartSize} />
      ) : (
        <svg width={chartSize.width} height={chartSize.height} role="img">
          <Axes
            size={chartSize}
            xScale={xScale}
            yScale={yScale}
            xLabel="bins"
            yLabel="number of runs"
            xTicks={[]}
            yTicks={niceTicks(0, yMax * 1.15, 5)}
          />
          {best.counts.map((count, index) => {
            const x0 = scaleValue(xScale, edges[index]!);
            const centre = x0 + binWidth / 2;
            const baseCount = base?.counts[index] ?? 0;
            const bestX = base ? centre + 1 : centre - barWidth / 2;
            return (
              <g key={edges[index]}>
                {base ? (
                  <rect
                    x={centre - 1 - barWidth}
                    y={scaleValue(yScale, baseCount)}
                    width={barWidth}
                    height={Math.max(
                      0,
                      area.bottom - scaleValue(yScale, baseCount),
                    )}
                    fill={BASELINE_COLOR}
                  />
                ) : null}
                <rect
                  x={bestX}
                  y={scaleValue(yScale, count)}
                  width={barWidth}
                  height={Math.max(0, area.bottom - scaleValue(yScale, count))}
                  fill={BEST_COLOR}
                />
                <text
                  x={centre}
                  y={area.bottom + 16}
                  textAnchor="middle"
                  fontSize={11}
                  fill={TICK_TEXT_COLOR}
                >
                  {formatNumber(edges[index]!, 1)}–
                  {formatNumber(edges[index + 1]!, 1)}
                </text>
              </g>
            );
          })}
          {base
            ? meanLine(base.mean, "#64748b", "Mean of comparison", -4)
            : null}
          {meanLine(best.mean, LABEL_COLOR, "Mean of best", 4)}
        </svg>
      )}
    </div>
  );
};

// -- Parameter importance -------------------------------------------------------------

/**
 * The "Sensitivity analysis: parameter importance" view, one bar per
 * optimised parameter. Also the body of the live results' Sensitivity
 * analysis card, so the two read the same.
 */
export const ParameterImportanceView = ({
  summary,
  size,
}: {
  summary: DashboardOptimizationSummary;
  size: Size;
}) => {
  const [order, setOrder] = useState<"importance" | "name">("importance");
  const rows = importanceRows(summary, order);
  const chartSize = { width: size.width, height: size.height - TOOLBAR_HEIGHT };
  if (rows === null || rows.length === 0) {
    return (
      <EmptyChart
        size={size}
        message="No importance estimate yet. The optimizer reports one once enough trials complete."
      />
    );
  }
  const left = 16;
  const right = chartSize.width - 24;
  const top = 8;
  const bottom = chartSize.height - 40;
  const rowHeight = (bottom - top) / rows.length;
  const xScale: Scale = { domain: [0, 1], range: [left, right] };
  const barHeight = Math.min(14, rowHeight * 0.35);
  return (
    <div className={fillStyle}>
      <div className={toolbarStyle}>
        <SegmentedControl
          size="xxs"
          aria-label="Order parameters by"
          items={[
            { value: "importance", label: "Importance" },
            { value: "name", label: "A → Z" },
          ]}
          value={order}
          onChange={(value) => setOrder(value as "importance" | "name")}
        />
      </div>
      <svg width={chartSize.width} height={chartSize.height} role="img">
        {niceTicks(0, 1, 6).map((tick) => {
          const x = scaleValue(xScale, tick);
          return (
            <g key={tick}>
              <line
                x1={x}
                x2={x}
                y1={top}
                y2={bottom}
                stroke={AXIS_COLOR}
                strokeDasharray="2 4"
              />
              <text
                x={x}
                y={bottom + 16}
                textAnchor="middle"
                fontSize={11}
                fill={TICK_TEXT_COLOR}
              >
                {tick.toFixed(1)}
              </text>
            </g>
          );
        })}
        {rows.map((row, index) => {
          const y = top + rowHeight * index;
          return (
            <g key={row.identifier} data-importance-row={row.identifier}>
              <text
                x={left}
                y={y + rowHeight * 0.4}
                fontSize={11}
                fontWeight={500}
                fill={LABEL_COLOR}
              >
                {row.name}
              </text>
              <rect
                x={left}
                y={y + rowHeight * 0.5}
                width={Math.max(2, scaleValue(xScale, row.share) - left)}
                height={barHeight}
                rx={3}
                fill="#93c5fd"
              />
            </g>
          );
        })}
        <text
          x={(left + right) / 2}
          y={chartSize.height - 8}
          textAnchor="middle"
          fontSize={11}
          fontWeight={500}
          fill="#334155"
        >
          Parameter importance
        </text>
      </svg>
    </div>
  );
};

// -- Surfaces -----------------------------------------------------------------------

/**
 * The constraint-margin surface's colours: a margin below zero is a violated
 * constraint and paints red, above zero a satisfied one and paints green,
 * each darker the larger the margin. Zero sits at the ramp's near-white
 * middle whichever side the sampled margins lean to.
 */
const MARGIN_RAMP: ContourSurfaceRamp = { stops: RED_GREEN_STOPS, center: 0 };

const SurfaceView = ({
  summary,
  size,
  kind,
}: {
  summary: DashboardOptimizationSummary;
  size: Size;
  kind: "objective" | "constraintMargin";
}) => {
  const { parameters, constraints } = summary;
  const [xId, setXId] = useState(parameters[0]?.identifier ?? "");
  const [yId, setYId] = useState(parameters[1]?.identifier ?? "");
  const [zId, setZId] = useState<string>("all");
  const xParameter = parameters.find(
    (parameter) => parameter.identifier === xId,
  );
  const yParameter = parameters.find(
    (parameter) => parameter.identifier === yId,
  );
  const chartSize = { width: size.width, height: size.height - FOOTER_HEIGHT };

  if (parameters.length < 2) {
    return (
      <EmptyChart
        size={size}
        message="A surface needs 2 optimised parameters."
      />
    );
  }
  if (kind === "constraintMargin" && constraints.length === 0) {
    return <EmptyChart size={size} message="This study has no constraints." />;
  }

  const zOf = (trial: DashboardOptimizationTrial): number | null => {
    if (kind === "objective") {
      return trial.objective;
    }
    if (zId === "all") {
      return trial.constraintMargin;
    }
    const share = trial.violatedShare[zId];
    return share === undefined ? null : 1 - share - summary.passThreshold;
  };
  const field =
    xParameter && yParameter && xParameter !== yParameter
      ? trialSurfaceField({
          trials: summary.trials,
          xParameter,
          yParameter,
          z: zOf,
          bestTrial: summary.best?.trial ?? null,
        })
      : null;
  const zLabel =
    kind === "objective"
      ? summary.objectiveLabel
      : zId === "all"
        ? "Constraint margin"
        : (constraints.find((constraint) => constraint.id === zId)?.name ??
          "Constraint margin");
  const parameterItems = parameters.map((parameter) => ({
    value: parameter.identifier,
    text: parameter.name,
  }));
  const zItems =
    kind === "objective"
      ? [{ value: "all", text: "Objective" }]
      : [
          { value: "all", text: "All constraints (smallest margin)" },
          ...constraints.map((constraint) => ({
            value: constraint.id,
            text: constraint.name,
          })),
        ];

  return (
    <div className={fillStyle}>
      <div className={chartFrameStyle}>
        {field === null ? (
          <EmptyChart
            size={chartSize}
            message={
              xParameter === yParameter
                ? "Choose 2 different parameters."
                : "No completed trial to draw."
            }
          />
        ) : (
          <div className={surfaceRowStyle}>
            <div className={surfacePlotStyle}>
              <SurfaceAxisTitles
                xTitle={xParameter?.name ?? "X"}
                yTitle={yParameter?.name ?? "Y"}
              >
                <ContourSurface
                  nx={SURFACE_GRID_SIZE}
                  ny={SURFACE_GRID_SIZE}
                  height={chartSize.height - AXIS_TITLE_SIZE}
                  contentKey={`${xId}|${yId}|${kind}|${zId}`}
                  values={field.values}
                  markers={field.markers}
                  sampleMarks="none"
                  ramp={kind === "constraintMargin" ? MARGIN_RAMP : undefined}
                  aria-label={`${zLabel} surface`}
                />
              </SurfaceAxisTitles>
            </div>
            <SurfaceLegend
              values={field.values}
              height={chartSize.height - AXIS_TITLE_SIZE}
              metricLabel={zLabel}
              ramp={kind === "constraintMargin" ? MARGIN_RAMP : undefined}
              direction={
                kind === "objective"
                  ? summary.direction
                  : // A larger margin is a safer configuration.
                    "maximize"
              }
            />
          </div>
        )}
      </div>
      <div className={footerStyle}>
        <span className={axisLabelStyle}>
          Y
          <Select
            size="xs"
            aria-label="Surface Y parameter"
            items={parameterItems}
            value={yId}
            onChange={(value) => setYId(value ?? "")}
            width="sm"
          />
        </span>
        <span className={axisLabelStyle}>
          X
          <Select
            size="xs"
            aria-label="Surface X parameter"
            items={parameterItems}
            value={xId}
            onChange={(value) => setXId(value ?? "")}
            width="sm"
          />
        </span>
        <span className={axisLabelStyle}>
          Z
          <Select
            size="xs"
            aria-label="Surface Z value"
            items={zItems}
            value={kind === "objective" ? "all" : zId}
            disabled={kind === "objective"}
            onChange={(value) => setZId(value ?? "all")}
            width="md"
          />
        </span>
      </div>
    </div>
  );
};

// -- Dispatch -------------------------------------------------------------------------

export const OptimizationWidgetBody = ({
  optimization,
  sources,
  size,
  onDistributionChange,
}: {
  optimization: DashboardOptimizationWidget;
  sources: readonly DashboardExperimentSource[];
  /** The card body's size; null before it is measured. */
  size: Size | null;
  /** Writes the objective distribution's histogram ↔ box toggle back to the widget. */
  onDistributionChange?: (plot: "histogram" | "box") => void;
}) => {
  const source =
    sources.find((candidate) => candidate.id === optimization.experimentId) ??
    null;
  const summary = source?.optimization ?? null;
  if (size === null) {
    return null;
  }
  if (source === null || summary === null) {
    return (
      <EmptyChart
        size={size}
        message={
          source === null
            ? "The optimisation experiment is no longer available."
            : "This experiment has no optimisation study."
        }
      />
    );
  }
  switch (optimization.view) {
    case "bestConfiguration":
      // Beside a comparison card the best configuration reads as a column,
      // everything stacked; on its own it spreads across the row.
      return optimization.baselineExperimentId === null ? (
        <BestConfigurationView source={source} summary={summary} />
      ) : (
        <div className={bestColumnsStyle}>
          <BestConfigurationView
            source={source}
            summary={summary}
            layout="column"
          />
        </div>
      );
    case "comparisonConfiguration": {
      const comparison =
        sources.find(
          (candidate) => candidate.id === optimization.baselineExperimentId,
        ) ?? null;
      if (comparison === null) {
        return (
          <EmptyChart
            size={size}
            message="Choose a comparison experiment for this card."
          />
        );
      }
      const trial = comparisonTrialOf(comparison, optimization.comparisonTrial);
      return (
        <div className={bestColumnsStyle}>
          {trial !== null && comparison.optimization !== null ? (
            <BestConfigurationView
              source={comparison}
              summary={comparison.optimization}
              layout="column"
              comparisonTrial={trial}
            />
          ) : (
            <ComparisonColumn
              source={comparison}
              summary={summary}
              metricId={optimization.comparisonMetricId ?? null}
            />
          )}
        </div>
      );
    }
    case "objectiveDistribution":
      return (
        <ObjectiveDistributionView
          source={source}
          summary={summary}
          baseline={
            sources.find(
              (candidate) => candidate.id === optimization.baselineExperimentId,
            ) ?? null
          }
          comparison={{
            trial: comparisonTrialOf(
              sources.find(
                (candidate) =>
                  candidate.id === optimization.baselineExperimentId,
              ) ?? source,
              optimization.comparisonTrial,
            ),
            metricId: optimization.comparisonMetricId ?? null,
          }}
          size={size}
          plot={optimization.distribution ?? "histogram"}
          onPlotChange={onDistributionChange}
        />
      );
    case "parameterImportance":
      return <ParameterImportanceView summary={summary} size={size} />;
    case "objectiveSurface":
      return <SurfaceView summary={summary} size={size} kind="objective" />;
    case "constraintMarginSurface":
      return (
        <SurfaceView summary={summary} size={size} kind="constraintMargin" />
      );
  }
};

export const optimizationWidgetLabel = (
  optimization: DashboardOptimizationWidget,
): string => OPTIMIZATION_VIEW_LABELS[optimization.view];
