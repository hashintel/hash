/**
 * The Sensitivity analysis card, drawn like the dashboard's "Parameter
 * importance" chart: one row per optimized parameter with its name above a
 * light-blue bar on a 0–1 axis of PED-ANOVA share, dotted gridlines, and the
 * share plus the signed correlation computed here from the trials at the
 * right of the name. Rows order by importance or by name. Below the study's
 * floor the card is muted and the bars fade, so a confident chart never sits
 * on a handful of trials; the correlation stays legible in both states.
 */
import { useState } from "react";

import { SegmentedControl } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ChartCard, type ChartCardTone } from "../../shared/chart-card";
import {
  describeImportance,
  formatCorrelation,
  formatImportance,
  type ImportanceRow,
  importanceRows,
} from "./parameter-importance-panel/importance-view";

import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";

type RowOrder = "importance" | "name";

const ORDER_ITEMS: { value: RowOrder; label: string }[] = [
  { value: "importance", label: "Importance" },
  { value: "name", label: "A → Z" },
];

/** Gridline and tick positions along the 0–1 share axis. */
const AXIS_TICKS = [0, 0.2, 0.4, 0.6, 0.8, 1] as const;

const bodyStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  height: "full",
  minHeight: "[0]",
  fontVariantNumeric: "tabular-nums",
});

const toolbarStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
  flexShrink: "0",
});

const legendStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

// The chart keeps a margin on both sides so the first and last axis labels,
// centred on their gridlines, stay inside the card.
const chartStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "[1]",
  minHeight: "[0]",
  paddingX: "[14px]",
});

const plotStyle = css({
  position: "relative",
  flex: "[1]",
  minHeight: "[0]",
});

const gridlineStyle = css({
  position: "absolute",
  top: "[0]",
  bottom: "[0]",
  width: "[0]",
  borderLeftWidth: "[1px]",
  borderLeftStyle: "dotted",
  borderLeftColor: "neutral.s40",
  pointerEvents: "none",
});

const rowsStyle = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  height: "full",
  overflowY: "auto",
  scrollbarWidth: "[thin]",
});

// Every row is exactly this tall, so a card never changes shape as
// estimates land.
const rowStyle = css({
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  gap: "[5px]",
  height: "[46px]",
  flexShrink: "0",
});

const labelRowStyle = css({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: "3",
  minWidth: "[0]",
});

const nameStyle = css({
  fontSize: "xs",
  fontWeight: "medium",
  color: "[#2563eb]",
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "[data-estimated='false'] &": { color: "neutral.s70" },
});

const valuesStyle = css({
  fontSize: "xs",
  color: "neutral.s90",
  whiteSpace: "nowrap",
  flexShrink: "0",
  "& [data-known='false']": { color: "neutral.s70" },
});

const barStyle = css({
  display: "block",
  height: "[12px]",
  borderRadius: "sm",
  backgroundColor: "[#93c5fd]",
  minWidth: "[2px]",
  "[data-animate=true] &": { transition: "[width 160ms ease-out]" },
  "[data-estimated='false'] &": {
    backgroundColor: "[transparent]",
    borderWidth: "[1px]",
    borderStyle: "dashed",
    borderColor: "neutral.s50",
  },
  "[data-below-floor='true'] &": { opacity: "[0.35]" },
});

const axisStyle = css({
  position: "relative",
  height: "[16px]",
  flexShrink: "0",
  marginTop: "1",
});

const axisTickStyle = css({
  position: "absolute",
  top: "[0]",
  transform: "translateX(-50%)",
  fontSize: "[11px]",
  color: "neutral.s80",
  whiteSpace: "nowrap",
});

const axisTitleStyle = css({
  fontSize: "[11px]",
  fontWeight: "medium",
  color: "neutral.s100",
  textAlign: "center",
  flexShrink: "0",
});

const HELP =
  "PED-ANOVA looks at the best tenth of the completed trials and measures how far each parameter's values there are concentrated relative to its whole range: the parameter whose good values are the most concentrated matters most for reaching top results. Shares are relative and sum to 100%, so a bar is the parameter's share of the 0–1 axis. Correlation is the signed Pearson correlation of each parameter with the objective over the completed trials, computed from the trials themselves, so it is available from the third completed trial. Below the floor the estimate is faded: treat it as a hint.";

const orderRows = (
  rows: readonly ImportanceRow[],
  order: RowOrder,
): readonly ImportanceRow[] =>
  order === "name"
    ? [...rows].sort((left, right) =>
        left.identifier.localeCompare(right.identifier),
      )
    : rows;

export const ParameterImportancePanel = ({
  optimization,
  plotHeight,
  tone,
}: {
  optimization: OptimizationRecord;
  /** The body's height in pixels; the card is exactly as tall as its neighbours. */
  plotHeight: number;
  /** `paused` reads as paused whatever the floor says; otherwise the floor decides. */
  tone?: ChartCardTone;
}) => {
  const [order, setOrder] = useState<RowOrder>("importance");
  // Keyed on the five fields a trial event replaces, so the correlations
  // stand while the selection stream re-publishes the record.
  const { trials, importance, input, requestedTrials, completedTrials } =
    optimization;
  const view = importanceRows({
    trials,
    importance,
    input,
    requestedTrials,
    completedTrials,
  });
  const rows = orderRows(view.rows, order);

  return (
    <ChartCard
      title="Sensitivity analysis"
      subtitle={describeImportance(view)}
      help={`${HELP} At least ${view.floor} completed trials are recommended for this study.`}
      bodyHeight={plotHeight}
      tone={tone ?? (view.belowFloor ? "muted" : "default")}
    >
      <div
        className={bodyStyle}
        data-importance-panel
        data-below-floor={view.belowFloor}
      >
        <div className={toolbarStyle}>
          <span className={legendStyle}>Share · Correlation</span>
          <SegmentedControl
            size="xxs"
            aria-label="Order parameters by"
            items={ORDER_ITEMS}
            value={order}
            onChange={(value) => setOrder(value as RowOrder)}
          />
        </div>
        <div className={chartStyle}>
          <div className={plotStyle}>
            {AXIS_TICKS.map((tick) => (
              <span
                key={tick}
                className={gridlineStyle}
                style={{ left: `${tick * 100}%` }}
                aria-hidden
              />
            ))}
            <div className={rowsStyle}>
              {rows.map((row) => (
                <div
                  key={row.identifier}
                  className={rowStyle}
                  data-importance-row={row.identifier}
                  data-estimated={row.importance !== null}
                >
                  <span className={labelRowStyle}>
                    <span className={nameStyle}>{row.identifier}</span>
                    <span className={valuesStyle}>
                      <span data-known={row.importance !== null}>
                        {row.importance === null
                          ? "—"
                          : formatImportance(row.importance)}
                      </span>
                      {" · "}
                      <span data-known={row.correlation !== null}>
                        {row.correlation === null
                          ? "—"
                          : formatCorrelation(row.correlation)}
                      </span>
                    </span>
                  </span>
                  <span
                    className={barStyle}
                    data-importance-bar
                    style={{
                      // A share is its length on the 0–1 axis; a row with no
                      // estimate yet shows a dashed full-length placeholder.
                      width:
                        row.importance === null
                          ? "100%"
                          : `${Math.min(100, Math.max(0, row.importance * 100))}%`,
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
          <div className={axisStyle}>
            {AXIS_TICKS.map((tick) => (
              <span
                key={tick}
                className={axisTickStyle}
                style={{ left: `${tick * 100}%` }}
              >
                {tick.toFixed(1)}
              </span>
            ))}
          </div>
          <span className={axisTitleStyle}>Parameter importance</span>
        </div>
      </div>
    </ChartCard>
  );
};
