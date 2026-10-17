import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { isOptimizationActive } from "../../../../../../../react/optimizations/context";
import { formatNumber } from "../../shared/format-value";
import { objectiveMetricName } from "../../shared/study-labels";
import { parameterLabel } from "../shared/parameter-label";
import { bestAxisValue } from "./optimized-parameters-table";

import type { ExperimentParameterAxis } from "../../../../../../../react/experiments/parameter-grid";
import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";
import type { PetrinautOptimizationTrialEvent } from "@hashintel/petrinaut-core";

const panelStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  minWidth: "[0]",
  fontSize: "xs",
  color: "purple.s110",
});

const headerStyle = css({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: "2",
  minHeight: "[24px]",
});

const titleStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontWeight: "medium",
});

const emptyStyle = css({
  padding: "3",
  borderRadius: "md",
  backgroundColor: "purple.s10",
  color: "purple.s100",
  fontVariantNumeric: "tabular-nums",
});

// The design's row of stat cells, wrapped into 2 columns: hairlines between
// the cells, the frame's radius on the outside.
const cardsStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "[1px]",
  margin: "[0]",
  padding: "[0]",
  listStyle: "none",
  borderRadius: "md",
  overflow: "hidden",
  backgroundColor: "neutral.a20",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.a20",
});

const cardStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  minWidth: "[0]",
  paddingX: "3",
  paddingY: "2",
  backgroundColor: "white",
  "&[data-objective=true]": { backgroundColor: "purple.s10" },
});

const cardLabelStyle = css({
  fontSize: "[11px]",
  lineHeight: "[16px]",
  color: "neutral.s90",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const cardValueStyle = css({
  fontSize: "[16px]",
  lineHeight: "[24px]",
  fontWeight: "medium",
  fontVariantNumeric: "tabular-nums",
  color: "neutral.s120",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  "[data-objective=true] &": { color: "purple.s115" },
});

/**
 * The best trial's mean pass rate over the study's constraints, in percent:
 * each state constraint contributes the share of its runs that held, each
 * parameter constraint 100 or 0. Null without constraint results.
 */
export const meanConstraintPassRate = (
  trial: PetrinautOptimizationTrialEvent | undefined,
): number | null => {
  const results = trial?.constraints;
  if (results === undefined) {
    return null;
  }
  const rates = [
    ...results.parameters.map((result) => (result.margin >= 0 ? 100 : 0)),
    ...results.state
      .filter((result) => result.runsTotal > 0)
      .map((result) => (result.runsPassed / result.runsTotal) * 100),
  ];
  return rates.length === 0
    ? null
    : rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
};

/**
 * The best trial so far as a row of cards: the objective it reached, its
 * mean constraint pass rate when the study checks constraints, and the value
 * it chose for each optimized parameter. Units are not shown.
 */
export const BestTrialCards = ({
  study,
  axes,
  viewingBest,
  onViewBest,
}: {
  study: OptimizationRecord;
  axes: readonly ExperimentParameterAxis[];
  viewingBest: boolean;
  onViewBest: (() => void) | null;
}) => {
  const { best } = study;
  const active = isOptimizationActive(study);
  const passRate =
    best === null
      ? null
      : meanConstraintPassRate(
          study.trials.find((trial) => trial.trial === best.trial),
        );

  return (
    <section className={panelStyle} aria-label="Best trial so far">
      <div className={headerStyle}>
        <strong className={titleStyle}>
          {best === null
            ? "Best trial so far"
            : `Trial ${best.trial + 1}: best trial so far`}
        </strong>
        {best === null ? null : (
          <Button
            variant="subtle"
            size="xs"
            disabled={active || viewingBest || onViewBest === null}
            onClick={() => onViewBest?.()}
          >
            {viewingBest ? "Viewing best" : "View best"}
          </Button>
        )}
      </div>
      {best === null ? (
        <div className={emptyStyle}>
          {active ? "Waiting for the first result" : "No best result found"}
        </div>
      ) : (
        <ul className={cardsStyle}>
          <li className={cardStyle} data-objective>
            <span className={cardLabelStyle}>
              {objectiveMetricName(study.input)}
            </span>
            <span className={cardValueStyle}>
              {formatNumber(best.objective)}
            </span>
          </li>
          {passRate === null ? null : (
            <li className={cardStyle}>
              <span className={cardLabelStyle}>Mean constraint pass rate</span>
              <span
                className={cardValueStyle}
              >{`${Math.round(passRate)}%`}</span>
            </li>
          )}
          {axes.map((axis) => (
            <li className={cardStyle} key={axis.identifier}>
              <span className={cardLabelStyle} title={axis.identifier}>
                {parameterLabel(axis)}
              </span>
              <span className={cardValueStyle}>
                {bestAxisValue(axis, best) ?? "—"}
              </span>
            </li>
          ))}
          {/* An odd count leaves the last cell empty; fill it so the grid's gap colour does not show through. */}
          {(axes.length + 1 + (passRate === null ? 0 : 1)) % 2 === 1 ? (
            <li className={cardStyle} aria-hidden />
          ) : null}
        </ul>
      )}
    </section>
  );
};
