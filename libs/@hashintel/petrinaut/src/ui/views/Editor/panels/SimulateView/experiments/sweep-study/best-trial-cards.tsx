import { css } from "@hashintel/ds-helpers/css";

import { isOptimizationActive } from "../../../../../../../react/optimizations/context";
import { formatNumber } from "../../shared/format-value";
import { objectiveMetricName } from "../../shared/study-labels";
import { parameterLabel } from "../shared/parameter-label";
import { bestAxisValue } from "./optimized-parameters-table";

import type { ExperimentParameterAxis } from "../../../../../../../react/experiments/parameter-grid";
import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";
import type { PetrinautOptimizationTrialEvent } from "@hashintel/petrinaut-core";

const emptyStyle = css({
  padding: "3",
  borderRadius: "md",
  backgroundColor: "neutral.s10",
  color: "neutral.s90",
  fontSize: "xs",
  fontVariantNumeric: "tabular-nums",
  "[data-tone=optimizing] &": {
    backgroundColor: "purple.s20",
    color: "purple.s100",
  },
});

// The design's row of stat cells across the card, as many per row as fit at
// 150px each. Each cell draws its own hairline into the 1px gaps, so a last
// row that is not full leaves white, not a block of hairline colour.
const cardsStyle = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))",
  gap: "[1px]",
  margin: "[0]",
  padding: "[0]",
  listStyle: "none",
  borderRadius: "md",
  overflow: "hidden",
  backgroundColor: "white",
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
  boxShadow: "[0 0 0 1px var(--colors-neutral-a20)]",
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
 * The best trial so far as a row of cells: the trial's number, the objective
 * it reached, its mean constraint pass rate when the study checks
 * constraints, and the value it chose for each optimized parameter. Units
 * are not shown. The card around it carries the title and the View best
 * button.
 */
export const BestTrialCards = ({
  study,
  axes,
}: {
  study: OptimizationRecord;
  axes: readonly ExperimentParameterAxis[];
}) => {
  const { best } = study;
  const passRate =
    best === null
      ? null
      : meanConstraintPassRate(
          study.trials.find((trial) => trial.trial === best.trial),
        );

  if (best === null) {
    return (
      <div className={emptyStyle} data-best-trial-empty>
        {isOptimizationActive(study)
          ? "Waiting for the first result"
          : "No best result found"}
      </div>
    );
  }

  return (
    <ul className={cardsStyle} data-best-trial-cells>
      <li className={cardStyle}>
        <span className={cardLabelStyle}>Trial</span>
        <span className={cardValueStyle}>{best.trial + 1}</span>
      </li>
      <li className={cardStyle} data-objective>
        <span className={cardLabelStyle}>
          {objectiveMetricName(study.input)}
        </span>
        <span className={cardValueStyle}>{formatNumber(best.objective)}</span>
      </li>
      {passRate === null ? null : (
        <li className={cardStyle}>
          <span className={cardLabelStyle}>Mean constraint pass rate</span>
          <span className={cardValueStyle}>{`${Math.round(passRate)}%`}</span>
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
    </ul>
  );
};
