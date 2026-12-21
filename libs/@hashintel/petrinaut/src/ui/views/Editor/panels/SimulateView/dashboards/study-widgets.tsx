/**
 * The cards of a question-first dashboard. Every series is named after the
 * thing the dashboard varies (a candidate's name, or a scenario's name) and
 * nothing else; the fixed items sit in the dashboard header.
 */
import { useMemo } from "react";

import { Chip, SegmentedControl } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import {
  Axes,
  EmptyChart,
  LineChart,
  niceTicks,
  plotArea,
  type Scale,
  scaleValue,
  SERIES_COLORS,
  type Size,
} from "./dashboard-charts";
import { type DashboardExperimentSource, formatNumber } from "./dashboard-data";
import { ExperimentConfig } from "./experiment-config";
import {
  bestColumnStyle,
  bestHeadingRowStyle,
  columnHeadingStyle,
  columnSetUpStyle,
  columnStatGridStyle,
  miniTableStyle,
  statCellStyle,
  statGridStyle,
} from "./optimization-widgets";
import {
  bestCell,
  cellObjective,
  cellPasses,
  describeCandidateSource,
  describeCandidateValues,
  formatLeverValue,
  rangeCurve,
  rateHolds,
  type StudyCell,
  studyCells,
} from "./study-data";

import type {
  Dashboard,
  DashboardCandidate,
  DashboardStudy,
  DashboardStudyWidget,
  DashboardWidget,
} from "../../../../../../react/dashboards/context";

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
  justifyContent: "space-between",
  gap: "2",
  flexShrink: "0",
  minHeight: "[24px]",
  textStyle: "xs",
  color: "neutral.s90",
});

const legendStyle = css({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "3",
  textStyle: "xs",
  color: "neutral.s90",
  "& > span": { display: "inline-flex", alignItems: "center", gap: "1.5" },
  "& i": { display: "inline-block", width: "[10px]", height: "[10px]" },
});

const chartFrameStyle = css({ flex: "[1]", minHeight: "[0]" });

const tableStyle = css({
  flex: "[1]",
  minHeight: "[0]",
  overflow: "auto",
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
    whiteSpace: "nowrap",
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
  "& [data-fails]": {
    color: "red.s90",
    backgroundColor: "red.s05",
  },
  "& [data-wins] td:first-of-type": { fontWeight: "medium" },
});

const bestStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  minHeight: "[0]",
  "& > strong": {
    textStyle: "xl",
    fontWeight: "semibold",
    color: "neutral.s120",
    lineHeight: "[1.1]",
  },
  "& > span": { textStyle: "xs", color: "neutral.s90" },
});

const seriesColor = (index: number): string =>
  SERIES_COLORS[index % SERIES_COLORS.length]!;

const TOOLBAR_HEIGHT = 28;

/** Title the varied axis: "Candidate" or "Perturbation". */
const variedAxisLabel = (study: DashboardStudy): string =>
  study.question === "compare" ? "Candidate" : "Perturbation";

const cellLabel = (study: DashboardStudy, entry: StudyCell): string =>
  study.question === "compare" ? entry.candidate.name : entry.scenario.name;

const metricLabel = (study: DashboardStudy, metricId: string | null): string =>
  metricId === null
    ? study.objective.label
    : (study.metrics.find((metric) => metric.id === metricId)?.label ??
      "Metric");

// -- Objective box plots (min · Q1 · median · Q3 · max) ------------------------------

const BoxPlots = ({
  study,
  cells,
  size,
}: {
  study: DashboardStudy;
  cells: readonly StudyCell[];
  size: Size;
}) => {
  const unordered = cells.map((entry, index) => ({
    label: cellLabel(study, entry),
    result: entry.metrics[study.objective.metricId] ?? null,
    color: seriesColor(index),
    passes: cellPasses(study, entry),
  }));
  // Best candidate first: by median, descending when higher is better.
  const rows = [...unordered].sort((left, right) => {
    const leftMedian = left.result?.box.median;
    const rightMedian = right.result?.box.median;
    if (leftMedian === undefined) {
      return 1;
    }
    if (rightMedian === undefined) {
      return -1;
    }
    return study.objective.direction === "maximize"
      ? rightMedian - leftMedian
      : leftMedian - rightMedian;
  });
  const highs = rows.flatMap((row) => (row.result ? [row.result.box.max] : []));
  const lows = rows.flatMap((row) => (row.result ? [row.result.box.min] : []));
  if (highs.length === 0) {
    return <EmptyChart size={size} message="Nothing to plot yet." />;
  }
  const area = plotArea(size);
  const high = Math.max(...highs);
  const low = Math.min(...lows);
  const pad = (high - low || high || 1) * 0.12;
  const yMin = Math.max(0, low - pad);
  const yMax = high + pad;
  const yScale: Scale = {
    domain: [yMin, yMax],
    range: [area.bottom, area.top],
  };
  const xScale: Scale = {
    domain: [0, rows.length],
    range: [area.left, area.right],
  };
  const slot = (area.right - area.left) / rows.length;
  const boxWidth = Math.min(64, slot * 0.6);
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={variedAxisLabel(study)}
        yLabel={study.objective.label}
        xTicks={[]}
        yTicks={niceTicks(yMin, yMax, 5)}
      />
      {rows.map((row, index) => {
        const centre = scaleValue(xScale, index + 0.5);
        const { result } = row;
        if (result === null) {
          return null;
        }
        const { box } = result;
        const maxY = scaleValue(yScale, box.max);
        const q3Y = scaleValue(yScale, box.q3);
        const medianY = scaleValue(yScale, box.median);
        const q1Y = scaleValue(yScale, box.q1);
        const minY = scaleValue(yScale, box.min);
        const capHalf = boxWidth / 4;
        return (
          <g key={row.label} opacity={row.passes ? 1 : 0.4}>
            <line
              x1={centre}
              x2={centre}
              y1={maxY}
              y2={q3Y}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <line
              x1={centre}
              x2={centre}
              y1={q1Y}
              y2={minY}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <line
              x1={centre - capHalf}
              x2={centre + capHalf}
              y1={maxY}
              y2={maxY}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <line
              x1={centre - capHalf}
              x2={centre + capHalf}
              y1={minY}
              y2={minY}
              stroke="#111827"
              strokeWidth={1.2}
            />
            <rect
              x={centre - boxWidth / 2}
              y={q3Y}
              width={boxWidth}
              height={Math.max(1, q1Y - q3Y)}
              fill={row.color}
              opacity={0.45}
              stroke={row.color}
              strokeWidth={1.2}
              rx={2}
            />
            <line
              x1={centre - boxWidth / 2}
              x2={centre + boxWidth / 2}
              y1={medianY}
              y2={medianY}
              stroke="#111827"
              strokeWidth={1.6}
            />
            <text
              x={centre}
              y={maxY - 6}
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
              fill="#6b7280"
            >
              {row.label.length > 18 ? `${row.label.slice(0, 17)}…` : row.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// -- Two run histograms -------------------------------------------------------------------

const PairedHistograms = ({
  study,
  cells,
  size,
}: {
  study: DashboardStudy;
  cells: readonly StudyCell[];
  size: Size;
}) => {
  const results = cells.map(
    (entry) => entry.metrics[study.objective.metricId] ?? null,
  );
  const allBins = results.flatMap((result) => result?.bins ?? []);
  if (allBins.length === 0) {
    return <EmptyChart size={size} message="Nothing to plot yet." />;
  }
  const values = allBins.map(([value]) => value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const binCount = 14;
  const width = (high - low) / binCount || 1;
  const counts = results.map((result) => {
    const row = Array.from({ length: binCount }, () => 0);
    for (const [value, count] of result?.bins ?? []) {
      const index = Math.min(binCount - 1, Math.floor((value - low) / width));
      row[index] = (row[index] ?? 0) + count;
    }
    return row;
  });
  const area = plotArea(size);
  const yMax = Math.max(1, ...counts.flat()) * 1.1;
  const xScale: Scale = {
    domain: [low, high + width],
    range: [area.left, area.right],
  };
  const yScale: Scale = { domain: [0, yMax], range: [area.bottom, area.top] };
  const binPixels = (area.right - area.left) / binCount;
  const barWidth = Math.max(1, (binPixels - 2) / counts.length);
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={study.objective.label}
        yLabel="Runs"
        xTicks={niceTicks(low, high + width, 6)}
        yTicks={niceTicks(0, yMax, 5)}
      />
      {counts.map((row, seriesIndex) =>
        row.map((count, binIndex) => {
          if (count === 0) {
            return null;
          }
          const binStart = low + binIndex * width;
          const x = scaleValue(xScale, binStart) + 1 + seriesIndex * barWidth;
          const y = scaleValue(yScale, count);
          return (
            <rect
              key={`${cells[seriesIndex]?.candidate.id ?? "?"}:${binStart}`}
              x={x}
              y={y}
              width={barWidth}
              height={area.bottom - y}
              fill={seriesColor(seriesIndex)}
              opacity={0.8}
            />
          );
        }),
      )}
    </svg>
  );
};

// -- Pass rate against the swept condition -------------------------------------------

const RangeChart = ({ study, size }: { study: DashboardStudy; size: Size }) => {
  const curve = rangeCurve(study);
  if (curve === null || study.range === null) {
    return (
      <EmptyChart
        size={size}
        message="Add a range to the stress test to sweep a condition."
      />
    );
  }
  const area = plotArea(size);
  const xs = curve.points.map((point) => point.x);
  const xScale: Scale = {
    domain: [Math.min(...xs), Math.max(...xs)],
    range: [area.left, area.right],
  };
  const yScale: Scale = { domain: [0, 1.05], range: [area.bottom, area.top] };
  const path = curve.points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${scaleValue(xScale, point.x)},${scaleValue(yScale, point.passRate)}`,
    )
    .join(" ");
  const thresholdY = scaleValue(yScale, curve.threshold);
  return (
    <svg width={size.width} height={size.height} role="img">
      <Axes
        size={size}
        xScale={xScale}
        yScale={yScale}
        xLabel={study.range.name}
        yLabel="Pass rate"
        xTicks={niceTicks(xScale.domain[0], xScale.domain[1], 6)}
        yTicks={[0, 0.25, 0.5, 0.75, 1]}
      />
      <line
        x1={area.left}
        x2={area.right}
        y1={thresholdY}
        y2={thresholdY}
        stroke="#9ca3af"
        strokeDasharray="4 4"
      />
      <text
        x={area.right}
        y={thresholdY - 4}
        textAnchor="end"
        fontSize={11}
        fill="#6b7280"
      >
        pass threshold {Math.round(curve.threshold * 100)}%
      </text>
      <path d={path} fill="none" stroke={seriesColor(0)} strokeWidth={2} />
      {curve.points.map((point) => (
        <circle
          key={point.x}
          cx={scaleValue(xScale, point.x)}
          cy={scaleValue(yScale, point.passRate)}
          r={3}
          fill={point.passRate >= curve.threshold ? seriesColor(0) : "#dc2626"}
        />
      ))}
      {curve.breakAt !== null ? (
        <g>
          <line
            x1={scaleValue(xScale, curve.breakAt)}
            x2={scaleValue(xScale, curve.breakAt)}
            y1={area.top}
            y2={area.bottom}
            stroke="#dc2626"
            strokeWidth={1.5}
          />
          <text
            x={scaleValue(xScale, curve.breakAt) + 6}
            y={area.top + 12}
            fontSize={11}
            fill="#dc2626"
          >
            breaks at {formatNumber(curve.breakAt, 2)}
          </text>
        </g>
      ) : null}
    </svg>
  );
};

// -- Tables ------------------------------------------------------------------------------------

const ResultsTable = ({
  study,
  cells,
}: {
  study: DashboardStudy;
  cells: readonly StudyCell[];
}) => {
  const winner = study.question === "compare" ? bestCell(study, cells) : null;
  return (
    <div className={tableStyle}>
      <table data-results-table>
        <thead>
          <tr>
            <th>{variedAxisLabel(study)}</th>
            <th data-numeric>{study.objective.label}</th>
            {study.metrics
              .filter((metric) => metric.id !== study.objective.metricId)
              .map((metric) => (
                <th key={metric.id} data-numeric>
                  {metric.label}
                </th>
              ))}
            {study.constraints.map((constraint) => (
              <th key={constraint.id} data-numeric>
                {constraint.name} pass
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cells.map((entry) => (
            <tr
              key={`${entry.candidate.id}:${entry.scenario.id}`}
              data-wins={entry === winner ? "" : undefined}
            >
              <td>
                {cellLabel(study, entry)}
                {entry === winner ? (
                  <>
                    {" "}
                    <Chip size="xs" variant="soft" color="green">
                      best
                    </Chip>
                  </>
                ) : null}
              </td>
              <td data-numeric>
                {formatNumber(cellObjective(study, entry) ?? Number.NaN, 1)}
              </td>
              {study.metrics
                .filter((metric) => metric.id !== study.objective.metricId)
                .map((metric) => (
                  <td key={metric.id} data-numeric>
                    {formatNumber(
                      entry.metrics[metric.id]?.mean ?? Number.NaN,
                      1,
                    )}
                  </td>
                ))}
              {study.constraints.map((constraint) => {
                const rate = entry.passRates[constraint.id] ?? 1;
                const fails = !rateHolds(rate, constraint.passThreshold);
                return (
                  <td
                    key={constraint.id}
                    data-numeric
                    data-fails={fails ? "" : undefined}
                  >
                    {Math.round(rate * 100)}%
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const ValuesTable = ({ study }: { study: DashboardStudy }) => (
  <div className={tableStyle}>
    <table>
      <thead>
        <tr>
          <th>Candidate</th>
          {study.levers.map((lever) => (
            <th key={lever.identifier} data-numeric>
              {lever.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {study.candidates.map((candidate) => (
          <tr key={candidate.id}>
            <td>{candidate.name}</td>
            {study.levers.map((lever) => (
              <td key={lever.identifier} data-numeric>
                {formatLeverValue(candidate.values[lever.identifier], lever)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

// -- Best candidate ----------------------------------------------------------------------

const BestCandidate = ({
  study,
  cells,
}: {
  study: DashboardStudy;
  cells: readonly StudyCell[];
}) => {
  const winner = bestCell(study, cells);
  if (winner === null) {
    return (
      <div className={bestStyle}>
        <strong>No candidate passes</strong>
        <span>Every candidate breaks at least 1 constraint.</span>
      </div>
    );
  }
  return (
    <div className={bestStyle} data-best-candidate>
      <strong>{winner.candidate.name}</strong>
      <span>
        {study.objective.label}{" "}
        {formatNumber(cellObjective(study, winner) ?? Number.NaN, 1)} · passes
        every constraint
      </span>
      <span>{describeCandidateValues(winner.candidate, study.levers)}</span>
    </div>
  );
};

// -- Candidate configuration -------------------------------------------------------------

/**
 * One experiment's card, shaped like the optimisation report's configuration
 * cards: its stats, the lever values, and the folded set-up.
 */
const CandidateConfiguration = ({
  study,
  cells,
  candidateId,
  sources,
}: {
  study: DashboardStudy;
  cells: readonly StudyCell[];
  /** The candidate the card describes; null for the best. */
  candidateId: string | null;
  sources: readonly DashboardExperimentSource[];
}) => {
  const winner = bestCell(study, cells);
  const candidate: DashboardCandidate | undefined =
    study.candidates.find((entry) => entry.id === candidateId) ??
    winner?.candidate ??
    study.candidates[0];
  if (candidate === undefined) {
    return (
      <div className={bestStyle}>
        <strong>No candidate</strong>
        <span>This dashboard has no candidates.</span>
      </div>
    );
  }
  const cell = cells.find((entry) => entry.candidate.id === candidate.id);
  const result = cell?.metrics[study.objective.metricId] ?? null;
  const passes = cell ? cellPasses(study, cell) : false;
  const isBest = winner?.candidate.id === candidate.id;
  const source =
    candidate.source.kind === "experiment" || candidate.source.kind === "trial"
      ? (sources.find(
          (entry) =>
            candidate.source.kind !== "typed" &&
            candidate.source.kind !== "scenario" &&
            entry.id === candidate.source.experimentId,
        ) ?? null)
      : null;
  return (
    <div className={bestColumnStyle} data-candidate-configuration>
      <div className={columnHeadingStyle}>
        <strong title={candidate.name}>{candidate.name}</strong>
        <Chip size="xs" variant="soft" color={isBest ? "green" : "grey"}>
          {isBest ? "Best" : "Candidate"}
        </Chip>
      </div>
      <div className={bestHeadingRowStyle}>
        <h3>
          {describeCandidateSource(
            candidate,
            (id) => sources.find((entry) => entry.id === id)?.name ?? null,
          )}
        </h3>
      </div>
      <dl className={cx(statGridStyle, columnStatGridStyle)}>
        <div className={statCellStyle}>
          <span>Objective — median</span>
          <strong title={study.objective.label}>
            {result === null ? "—" : formatNumber(result.box.median, 1)}{" "}
            <span className={css({ fontSize: "xs", fontWeight: "normal" })}>
              {study.objective.label}
            </span>
          </strong>
        </div>
        <div className={statCellStyle}>
          <span>Q1–Q3</span>
          <strong>
            {result === null
              ? "—"
              : `${formatNumber(result.box.q1, 1)}–${formatNumber(result.box.q3, 1)}`}
          </strong>
        </div>
        <div className={statCellStyle}>
          <span>Number of runs</span>
          <strong>
            {source?.runCount ??
              (study.alignment.kind === "all"
                ? (study.alignment.settings.runCount ?? "—")
                : "—")}
          </strong>
        </div>
        <div className={statCellStyle}>
          <span>Constraints</span>
          <strong>
            {study.constraints.length === 0
              ? "None"
              : passes
                ? "All pass"
                : "Broken"}
          </strong>
        </div>
      </dl>
      <section
        className={miniTableStyle}
        aria-label={`Parameters of ${candidate.name}`}
      >
        <header>
          Parameters
          <Chip size="xs" variant="soft" color="grey">
            {study.levers.length}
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
              {study.levers.map((lever) => (
                <tr key={lever.identifier}>
                  <td>{lever.name}</td>
                  <td data-numeric>
                    {formatLeverValue(
                      candidate.values[lever.identifier],
                      lever,
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {source ? (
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

// -- Body -----------------------------------------------------------------------------------------

export const StudyWidgetBody = ({
  widget,
  dashboard,
  sources,
  size,
  onChange,
}: {
  widget: DashboardWidget & { study: DashboardStudyWidget };
  dashboard: Dashboard;
  sources: readonly DashboardExperimentSource[];
  /** The card body's size; null before it is measured. */
  size: Size | null;
  /** Writes a card-level toggle (bars ↔ histogram) back to the widget. */
  onChange?: (widget: DashboardWidget) => void;
}) => {
  const study = dashboard.study ?? null;
  const cells = useMemo(() => (study ? studyCells(study) : []), [study]);
  if (size === null) {
    return null;
  }
  if (study === null) {
    return (
      <EmptyChart
        size={size}
        message="This card belongs to a dashboard created from a question."
      />
    );
  }
  const { view } = widget.study;
  const chartSize = (toolbar: boolean): Size => ({
    width: size.width,
    height: Math.max(80, size.height - (toolbar ? TOOLBAR_HEIGHT : 0)),
  });

  switch (view) {
    case "objectiveByCandidate": {
      const canHistogram = cells.length === 2;
      const histogram = canHistogram && widget.study.histogram;
      return (
        <div className={fillStyle}>
          <div className={toolbarStyle}>
            <span className={legendStyle}>
              {cells.map((entry, index) => (
                <span key={entry.candidate.id}>
                  <i style={{ backgroundColor: seriesColor(index) }} />
                  {entry.candidate.name}
                </span>
              ))}
            </span>
            {canHistogram && onChange ? (
              <SegmentedControl
                size="xxs"
                aria-label="Objective plot"
                items={[
                  { value: "bars", label: "Box plot" },
                  { value: "histogram", label: "Histogram" },
                ]}
                value={histogram ? "histogram" : "bars"}
                onChange={(value) =>
                  onChange({
                    ...widget,
                    study: {
                      ...widget.study,
                      histogram: value === "histogram",
                    },
                  })
                }
              />
            ) : (
              <span>min · Q1 · median · Q3 · max</span>
            )}
          </div>
          <div className={chartFrameStyle}>
            {histogram ? (
              <PairedHistograms
                study={study}
                cells={cells}
                size={chartSize(true)}
              />
            ) : (
              <BoxPlots study={study} cells={cells} size={chartSize(true)} />
            )}
          </div>
        </div>
      );
    }
    case "objectiveByScenario":
      return (
        <div className={fillStyle}>
          <div className={toolbarStyle}>
            <span>
              {study.candidates[0]?.name ?? "Candidate"} in each scenario
            </span>
            <span>min · Q1 · median · Q3 · max</span>
          </div>
          <div className={chartFrameStyle}>
            <BoxPlots study={study} cells={cells} size={chartSize(true)} />
          </div>
        </div>
      );
    case "metricTimeline": {
      const metricId = widget.study.metricId ?? study.objective.metricId;
      const series = cells.map((entry, index) => ({
        name: cellLabel(study, entry),
        color: seriesColor(index),
        points: (entry.metrics[metricId]?.timeline ?? []).map((point) => ({
          x: point.time,
          y: point.value,
        })),
      }));
      return (
        <div className={fillStyle}>
          <div className={toolbarStyle}>
            <span className={legendStyle}>
              {series.map((entry) => (
                <span key={entry.name}>
                  <i style={{ backgroundColor: entry.color }} />
                  {entry.name}
                </span>
              ))}
            </span>
          </div>
          <div className={chartFrameStyle}>
            <LineChart
              series={series}
              xLabel="Time"
              yLabel={metricLabel(study, metricId)}
              size={chartSize(true)}
              kind="line"
            />
          </div>
        </div>
      );
    }
    case "resultsTable":
    case "scenarioTable":
      return (
        <div className={fillStyle}>
          <ResultsTable study={study} cells={cells} />
        </div>
      );
    case "valuesTable":
      return (
        <div className={fillStyle}>
          <ValuesTable study={study} />
        </div>
      );
    case "bestCandidate":
      return <BestCandidate study={study} cells={cells} />;
    case "candidateConfiguration":
      return (
        <CandidateConfiguration
          study={study}
          cells={cells}
          candidateId={widget.study.candidateId ?? null}
          sources={sources}
        />
      );
    case "rangeChart":
      return (
        <div className={fillStyle}>
          <RangeChart study={study} size={chartSize(false)} />
        </div>
      );
  }
};
