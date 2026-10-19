import { useMemo, useState } from "react";

/**
 * One constraint's safety margin per optimisation trial as a chart: blue
 * while the trial held the constraint, orange while it broke it, with the
 * area to the zero line shaded, and a footer that picks which constraint
 * is drawn and swaps the chart for a table of the same numbers. The card
 * sits in the metric grid beside the pass-rate card, so its body is sized
 * to leave the row height for the footer, and Enlarge spans it across the
 * grid like a metric card.
 */
import { Button, Icon, Select } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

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
import {
  ConstraintMarginChart,
  type MarginPointDescription,
} from "./constraint-margin-chart";
import {
  type ConstraintMarginHistory,
  type ConstraintMarginSeries,
  constraintMarginHistory,
  formatMargin,
} from "./constraint-margin-data";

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
  whiteSpace: "nowrap",
});

const legendSwatchStyle = css({
  flexShrink: "0",
  width: "[14px]",
  height: "[3px]",
  borderRadius: "xs",
  "&[data-safe='true']": { backgroundColor: "blue.s100" },
  "&[data-safe='false']": { backgroundColor: "orange.s100" },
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

const marginCellStyle = css({
  whiteSpace: "nowrap",
  // The Table sizes the text it wraps itself; a custom cell inherits the page
  // size, so match the Trial column.
  fontSize: "sm",
  "&[data-safe='false']": { color: "orange.s100" },
  "&[data-missing='true']": { color: "neutral.s70" },
});

const pickerStyle = css({
  marginLeft: "[-6px]",
  maxWidth: "[260px]",
  minWidth: "[0]",
  // The subtle Select inherits its text colour, and the card footer's is
  // muted; the picked constraint is the card's subject, so read it as body
  // text like the pass-rate card's picker.
  color: "neutral.s120",
});

type View = "chart" | "table";

type TrialRow = {
  step: number;
  margin: number | null;
  passRate: number | null;
  verdict: "simulated" | "infeasible" | "pruned";
};

/** The table's rows: one per trial, with the margin the line is drawn from. */
export const marginRows = (
  optimization: Pick<OptimizationRecord, "trials">,
  series: ConstraintMarginSeries,
): TrialRow[] =>
  [...optimization.trials]
    .sort((a, b) => a.trial - b.trial)
    .map((trial, index) => ({
      step: trial.trial + 1,
      margin: series.margins[index] ?? null,
      passRate: series.passRates[index] ?? null,
      verdict:
        trial.state === "complete"
          ? "simulated"
          : trial.constraints?.infeasible !== undefined
            ? "infeasible"
            : "pruned",
    }));

const subtitleFor = (series: ConstraintMarginSeries | null): string => {
  if (series === null) {
    return "No constraint declared";
  }
  return series.space === "state"
    ? "distance to the boundary at each run's closest approach, averaged over runs"
    : "distance to the boundary at each trial's values";
};

const describeTrial = (
  history: ConstraintMarginHistory,
  series: ConstraintMarginSeries,
  index: number,
): MarginPointDescription | null => {
  const margin = series.margins[index];
  const step = history.steps[index];
  if (margin === null || margin === undefined || step === undefined) {
    return null;
  }
  const safe = margin >= 0;
  const passRate = series.passRates[index];
  return {
    title: `Trial ${step}`,
    margin: `${formatMargin(margin)} ${safe ? "inside the boundary" : "over the boundary"}`,
    safe,
    details:
      series.space === "state" && passRate !== null && passRate !== undefined
        ? [`Pass rate ${Math.round(passRate)}%`]
        : [],
  };
};

export const ConstraintMarginCard = ({
  optimization,
  plotHeight,
  tone,
}: {
  optimization: OptimizationRecord;
  /** The grid's plot height in pixels; the card fits one grid row at this height. */
  plotHeight: number;
  /** How the card reads: `optimizing` while the study drives the sweep. */
  tone?: ChartCardTone;
}) => {
  const { input, trials } = optimization;
  const history = useMemo(
    () => constraintMarginHistory(input, trials),
    [input, trials],
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<View>("chart");
  const [large, setLarge] = useState(false);

  // The first constraint until the user picks another; a picked id that the
  // study no longer declares falls back the same way.
  const series =
    history.series.find((candidate) => candidate.constraintId === selectedId) ??
    history.series[0] ??
    null;

  // One grid row by default, two rows and the full width when enlarged; in
  // both the footer's height comes out of the body's.
  const rowHeight = chartCardHeight({ bodyHeight: plotHeight });
  const cardHeight = large ? 2 * rowHeight + CHART_CARD_GRID_GAP : rowHeight;
  const bodyHeight =
    chartCardBodyHeight(cardHeight) - FOOTER_HEIGHT - CHART_CARD_FOOTER_CHROME;
  const chartHeight = Math.max(0, bodyHeight - LEGEND_HEIGHT);
  const sizeLabel = large ? "Shrink" : "Enlarge";

  const pickerItems = history.series.map((candidate) => ({
    value: candidate.constraintId,
    text: candidate.label,
  }));

  const space = series?.space ?? "state";
  // A rule whose shape has no distance (a ternary, say) reports no margin
  // once the trials are in; say so instead of waiting forever.
  const emptyLabel =
    series !== null &&
    !series.measured &&
    trials.some((trial) => trial.state === "complete")
      ? "This constraint's rule has no distance to measure"
      : undefined;
  const describePoint = (index: number) =>
    series === null ? null : describeTrial(history, series, index);

  const rows =
    view === "table" && series !== null ? marginRows(optimization, series) : [];
  const tableColumns: TableColumn<TrialRow>[] = [
    {
      id: "step",
      header: "Trial",
      width: 56,
      flex: "0 0 auto",
      tone: "subtle",
      render: (row) => row.step,
    },
    ...(space === "state"
      ? [
          {
            id: "pass-rate",
            header: "Pass rate",
            flex: 1,
            minWidth: 96,
            render: (row) =>
              row.passRate === null ? (
                <span className={marginCellStyle} data-missing="true">
                  {row.verdict === "infeasible" ? "infeasible" : "—"}
                </span>
              ) : (
                <span className={marginCellStyle}>
                  {Math.round(row.passRate)}%
                </span>
              ),
          } satisfies TableColumn<TrialRow>,
        ]
      : []),
    {
      id: "margin",
      header: "Margin",
      flex: 1,
      minWidth: 120,
      render: (row) =>
        row.margin === null ? (
          <span className={marginCellStyle} data-missing="true">
            {row.verdict === "infeasible" ? "infeasible" : "—"}
          </span>
        ) : (
          <span className={marginCellStyle} data-safe={row.margin >= 0}>
            {formatMargin(row.margin)}
          </span>
        ),
    },
  ];

  return (
    <ChartCard
      title="Constraint safety margins"
      subtitle={subtitleFor(series)}
      help="How far each trial stayed inside the picked constraint, in the units of the quantity the rule compares: for `tokens < 100`, 90 tokens is +10 and 110 is −10. Above the dashed zero line the trial held it; below, it broke it. A metric constraint takes each run's closest approach to the boundary over the run, averaged over the trial's runs; an input rule's margin is its distance at the trial's values, so a pruned draw still has one. Pick the constraint in the footer."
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
          <Select
            items={pickerItems}
            value={series?.constraintId ?? null}
            onChange={(value) => setSelectedId(value)}
            variant="subtle"
            size="xxs"
            placeholder="No constraint"
            disabled={history.series.length === 0}
            aria-label="Constraint shown"
            className={pickerStyle}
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
      <div className={bodyStyle} data-constraint-margins>
        {view === "chart" ? (
          <>
            <div className={legendStyle} aria-label="Margin colours">
              <span className={legendItemStyle}>
                <span className={legendSwatchStyle} data-safe="true" />
                <span>Held</span>
              </span>
              <span className={legendItemStyle}>
                <span className={legendSwatchStyle} data-safe="false" />
                <span>Broken</span>
              </span>
            </div>
            <ConstraintMarginChart
              history={history}
              series={series}
              plotHeight={chartHeight}
              formatTick={formatMargin}
              describePoint={describePoint}
              emptyLabel={emptyLabel}
              // A running study holds its right edge where its trials will
              // end, as the pass-rate card does; a settled one fits its trials.
              xMax={
                isOptimizationActive(optimization)
                  ? Math.max(history.steps.length, optimization.requestedTrials)
                  : undefined
              }
            />
          </>
        ) : (
          <div className={tableFrameStyle} data-constraint-margins-table>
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
