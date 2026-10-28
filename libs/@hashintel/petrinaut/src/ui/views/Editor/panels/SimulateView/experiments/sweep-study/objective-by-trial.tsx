/**
 * The body of the "Objective by trial" card: the study's objective at every
 * trial, with the best so far as a line. The body fills the card, so beside
 * the Parameters card the plot is as tall as that card is, and never under
 * the metric cards' plot height.
 */
import { useRef } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { useElementSize } from "../../../../../../../react/hooks/use-element-size";
import { isOptimizationActive } from "../../../../../../../react/optimizations/context";
import { METRIC_PLOT_HEIGHT } from "../../shared/metric-tiles";
import { ObjectiveHistoryChart } from "../../shared/objective-history-chart";
import { objectiveMetricName } from "../../shared/study-labels";
import { buildSweepObjectiveHistory } from "./sweep-objective-history";

import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";

// The spacer is the body's only in-flow content, so the card is never
// shorter than a metric card's plot; the frame sits over the body's padding
// box and takes whatever height the row stretches the body to. The plot
// follows the frame, not the other way round, so a row that shrinks again
// (a fold closing in the card beside it) takes the plot with it. Panda
// extracts the literal, so the floor is written out: METRIC_PLOT_HEIGHT.
const spacerStyle = css({
  height: "[220px]",
});

const frameStyle = css({
  position: "absolute",
  inset: "4",
  minWidth: "[0]",
});

export const ObjectiveByTrial = ({ study }: { study: OptimizationRecord }) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(frameRef);
  const history = buildSweepObjectiveHistory(study);
  // Before the first measurement (and in a layout with no height to give),
  // the metric cards' plot height.
  const plotHeight = Math.max(
    METRIC_PLOT_HEIGHT,
    Math.floor(size?.height ?? 0),
  );

  return (
    <>
      <div className={spacerStyle} aria-hidden />
      <div ref={frameRef} className={frameStyle} data-objective-by-trial>
        <ObjectiveHistoryChart
          points={history.points}
          plotHeight={plotHeight}
          xMax={history.xMax}
          yLabel={objectiveMetricName(study.input)}
          // A study about to draw its first trial is waited for; one that
          // ended without a trial, failed at start, has run none.
          emptyLabel={
            isOptimizationActive(study)
              ? "Waiting for the first trial"
              : "No trials run"
          }
        />
      </div>
    </>
  );
};
