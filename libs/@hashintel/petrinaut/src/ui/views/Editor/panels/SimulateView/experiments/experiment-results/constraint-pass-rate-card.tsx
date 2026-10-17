import { useMemo, useState } from "react";

/**
 * The study's constraints as a chart: each state constraint's pass rate per
 * optimisation step as a line, the pass threshold as a dashed rule, a legend
 * naming the lines, and a footer that picks which constraints are drawn and
 * swaps the chart for a table of the same numbers. The card sits in the
 * metric grid, so its body is sized to leave the row height for the footer,
 * and Enlarge spans it across the grid like a metric card.
 */
import {
  Button,
  Icon,
  type ItemOrGroup,
  Menu,
  type MenuItem,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import {
  constraintAlpha,
  passThresholdPercent,
  type StudyConstraintRates,
} from "../../../../../../../react/optimizations/constraint-rates";
import {
  isOptimizationActive,
  type OptimizationRecord,
} from "../../../../../../../react/optimizations/context";
import { Table, type TableColumn } from "../../../../../../components/table";
import {
  CHART_CARD_FOOTER_CHROME,
  CHART_CARD_GRID_GAP,
  ChartCard,
  type ChartCardTone,
  chartCardBodyHeight,
  chartCardHeight,
} from "../../shared/chart-card";
import { ConstraintPassRateChart } from "./constraint-pass-rate-chart";
import {
  type ConstraintPassRateHistory,
  constraintPassRateHistory,
  constraintSeriesColor,
} from "./constraint-pass-rate-data";

/** The footer's content height in pixels: the picker and the view button. */
const FOOTER_HEIGHT = 24;
/** The legend row above the chart, in pixels, including the gap under it. */
const LEGEND_HEIGHT = 24;

const largeCardStyle = css({
  gridColumn: "[1 / -1]",
  gridRow: "[span 2]",
});

const bodyStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "full",
  minHeight: "[0]",
});

const legendStyle = css({
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "flex-end",
  alignItems: "center",
  columnGap: "1",
  height: "[20px]",
  marginBottom: "1",
  overflow: "hidden",
});

const legendItemStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  paddingX: "2",
  paddingY: "1",
  borderRadius: "sm",
  fontSize: "xs",
  fontWeight: "medium",
  color: "neutral.s120",
  minWidth: "[0]",
  "& > span:last-child": {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
});

const legendSwatchStyle = css({
  flexShrink: "0",
  width: "[14px]",
  height: "[3px]",
  borderRadius: "xs",
});

const tableFrameStyle = css({
  flex: "[1]",
  minHeight: "[0]",
  overflow: "auto",
  scrollbarWidth: "[thin]",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  fontVariantNumeric: "tabular-nums",
});

const rateCellStyle = css({
  whiteSpace: "nowrap",
  // The Table sizes the text it wraps itself; a custom cell inherits the page
  // size, so match the Step column.
  fontSize: "sm",
  "&[data-below='true']": { color: "orange.s100" },
  "&[data-missing='true']": { color: "neutral.s70" },
});

const pickerTriggerStyle = css({
  marginLeft: "[-6px]",
});

type View = "chart" | "table";

type StepRow = {
  step: number;
  /** Null when the step reported nothing for it; otherwise the fraction. */
  cells: Record<string, { passed: number; total: number } | null>;
  verdict: "simulated" | "infeasible" | "pruned";
};

/** The table's rows: one per step, with the raw fractions the lines are drawn from. */
export const passRateRows = (
  optimization: Pick<OptimizationRecord, "trials">,
  history: ConstraintPassRateHistory,
): StepRow[] =>
  [...optimization.trials]
    .sort((a, b) => a.trial - b.trial)
    .map((trial) => {
      const simulated = trial.state === "complete";
      const cells = Object.fromEntries(
        history.series.map((series) => {
          const result = trial.constraints?.state.find(
            (candidate) => candidate.constraintId === series.constraintId,
          );
          return [
            series.constraintId,
            simulated && result && result.runsTotal > 0
              ? { passed: result.runsPassed, total: result.runsTotal }
              : null,
          ];
        }),
      );
      return {
        step: trial.trial + 1,
        cells,
        verdict: simulated
          ? "simulated"
          : trial.constraints?.infeasible !== undefined
            ? "infeasible"
            : "pruned",
      };
    });

const subtitleFor = (
  thresholdPercent: number,
  parameterConstraints: number,
  rates: StudyConstraintRates,
): string => {
  const parts = [`pass threshold ${thresholdPercent}%`];
  if (parameterConstraints > 0) {
    parts.push(
      `${parameterConstraints} parameter ${parameterConstraints === 1 ? "constraint" : "constraints"} checked before each trial`,
    );
  }
  if (rates.infeasibleDraws > 0) {
    parts.push(
      `${rates.infeasibleDraws} infeasible ${rates.infeasibleDraws === 1 ? "draw" : "draws"}`,
    );
  }
  return parts.join(" · ");
};

export const ConstraintPassRateCard = ({
  optimization,
  rates,
  plotHeight,
  tone,
}: {
  optimization: OptimizationRecord;
  /** The study's rates, computed once by the model for the strip and this card. */
  rates: StudyConstraintRates;
  /** The grid's plot height in pixels; the card fits one grid row at this height. */
  plotHeight: number;
  /** How the card reads: `optimizing` while the study drives the sweep. */
  tone?: ChartCardTone;
}) => {
  const { input, trials } = optimization;
  const alpha = constraintAlpha(input);
  const thresholdPercent = passThresholdPercent(alpha);
  const parameterConstraints = (input.constraints ?? []).filter(
    (constraint) => constraint.space === "parameters",
  ).length;
  const history = useMemo(
    () => constraintPassRateHistory(input, trials),
    [input, trials],
  );

  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [view, setView] = useState<View>("chart");
  const [large, setLarge] = useState(false);

  const lines = useMemo(
    () =>
      history.series
        .map((series, index) => ({
          constraintId: series.constraintId,
          label: series.label,
          color: constraintSeriesColor(index),
        }))
        .filter((line) => !hiddenIds.has(line.constraintId)),
    [history, hiddenIds],
  );
  const selectedCount = lines.length;

  // One grid row by default, two rows and the full width when enlarged; in
  // both the footer's height comes out of the body's.
  const rowHeight = chartCardHeight({ bodyHeight: plotHeight });
  const cardHeight = large ? 2 * rowHeight + CHART_CARD_GRID_GAP : rowHeight;
  const bodyHeight =
    chartCardBodyHeight(cardHeight) - FOOTER_HEIGHT - CHART_CARD_FOOTER_CHROME;
  const chartHeight = Math.max(0, bodyHeight - LEGEND_HEIGHT);
  const sizeLabel = large ? "Shrink" : "Enlarge";

  const pickerItems: ItemOrGroup<MenuItem>[] = history.series.map(
    (series): MenuItem => ({
      id: series.constraintId,
      text: series.label,
      selected: !hiddenIds.has(series.constraintId),
      selectedStyle: "checkbox",
      keepOpenOnSelect: true,
      onClick: () =>
        setHiddenIds((current) => {
          const next = new Set(current);
          if (next.has(series.constraintId)) {
            next.delete(series.constraintId);
          } else {
            next.add(series.constraintId);
          }
          return next;
        }),
    }),
  );

  const rows = view === "table" ? passRateRows(optimization, history) : [];
  const tableColumns: TableColumn<StepRow>[] = [
    {
      id: "step",
      header: "Trial",
      width: 56,
      flex: "0 0 auto",
      tone: "subtle",
      render: (row) => row.step,
    },
    ...lines.map(
      (line): TableColumn<StepRow> => ({
        id: line.constraintId,
        header: line.label,
        flex: 1,
        minWidth: 120,
        render: (row) => {
          const cell = row.cells[line.constraintId];
          if (cell === null || cell === undefined) {
            return (
              <span className={rateCellStyle} data-missing="true">
                {row.verdict === "infeasible" ? "infeasible" : "—"}
              </span>
            );
          }
          const percent = Math.round((cell.passed / cell.total) * 100);
          return (
            <span
              className={rateCellStyle}
              data-below={percent < thresholdPercent}
            >
              {cell.passed} / {cell.total} · {percent}%
            </span>
          );
        },
      }),
    ),
  ];

  return (
    <ChartCard
      title="Constraint pass rate"
      subtitle={subtitleFor(thresholdPercent, parameterConstraints, rates)}
      help="Each line is one state constraint: the share of a trial's runs on which its condition held on every sampled frame. The dashed rule is the pass threshold; a trial is limited where a line dips under it, and a trial whose parameters broke a parameter constraint ran nothing, so its point is a gap. The objective counts every run whatever the verdicts."
      actions={
        <Button
          iconName={large ? "collapse" : "expand"}
          variant="ghost"
          size="xs"
          pressed={large}
          aria-label={sizeLabel}
          tooltip={sizeLabel}
          onClick={() => setLarge((current) => !current)}
        />
      }
      bodyHeight={bodyHeight}
      footer={
        <>
          <Menu
            items={pickerItems}
            position="top-start"
            trigger={
              <Button
                variant="ghost"
                size="xxs"
                className={pickerTriggerStyle}
                aria-label="Constraints shown"
                suffix={<Icon name="chevronDown" size="xs" />}
              >
                {selectedCount} selected
              </Button>
            }
          />
          <Button
            variant="subtle"
            size="xxs"
            pressed={view === "table"}
            aria-label={view === "chart" ? "Table view" : "Chart view"}
            suffix={<Icon name="arrowUpRight" size="xs" />}
            onClick={() =>
              setView((current) => (current === "chart" ? "table" : "chart"))
            }
          >
            {view === "chart" ? "Table view" : "Chart view"}
          </Button>
        </>
      }
      footerHeight={FOOTER_HEIGHT}
      tone={tone}
      className={cx(large && largeCardStyle)}
    >
      <div className={bodyStyle} data-constraint-pass-rate>
        {view === "chart" ? (
          <>
            <div className={legendStyle} aria-label="Constraints drawn">
              {lines.map((line) => (
                <span
                  key={line.constraintId}
                  className={legendItemStyle}
                  data-constraint-legend={line.constraintId}
                >
                  <span
                    className={legendSwatchStyle}
                    style={{ backgroundColor: line.color }}
                  />
                  <span>{line.label}</span>
                </span>
              ))}
            </div>
            <ConstraintPassRateChart
              history={history}
              lines={lines}
              thresholdPercent={thresholdPercent}
              plotHeight={chartHeight}
              // A running study holds its right edge where its steps will
              // end, as the objective strip does; a settled one fits its steps.
              xMax={
                isOptimizationActive(optimization)
                  ? Math.max(history.steps.length, optimization.requestedTrials)
                  : undefined
              }
            />
          </>
        ) : (
          <div className={tableFrameStyle} data-constraint-pass-rate-table>
            <Table
              columns={tableColumns}
              rows={rows}
              getRowId={(row) => String(row.step)}
              emptyLabel="No trial reported yet"
              density="compact"
            />
          </div>
        )}
      </div>
    </ChartCard>
  );
};
