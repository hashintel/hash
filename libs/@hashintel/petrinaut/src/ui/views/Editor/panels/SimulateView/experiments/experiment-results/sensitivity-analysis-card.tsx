/**
 * The optimisation results' "Sensitivity analysis" card: the dashboard's
 * parameter importance view (one bar per optimised parameter, ordered by
 * importance or by name) over the study so far, so the live card and the
 * optimisation report widget read the same. The subtitle and tone follow
 * the study's step floor, as the ranking's own view does.
 */
import { useRef } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { useElementSize } from "../../../../../../../react/hooks/use-element-size";
import { summarizeOptimization } from "../../dashboards/optimization-summary";
import { ParameterImportanceView } from "../../dashboards/optimization-widgets";
import { ChartCard, type ChartCardTone } from "../../shared/chart-card";
import {
  describeImportance,
  importanceRows,
} from "./parameter-importance-panel/importance-view";

import type { ExperimentRecord } from "../../../../../../../react/experiments/context";
import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";

const HELP =
  "How much of the objective's variation across the completed trials each optimised parameter explains (PED-ANOVA), as a share of 1. The same view as the dashboard's Sensitivity analysis widget.";

// The body fills the card; the view is sized from the measured frame.
const frameStyle = css({
  position: "absolute",
  inset: "2",
  minWidth: "[0]",
});

export const SensitivityAnalysisCard = ({
  experiment,
  optimization,
  plotHeight,
  tone,
}: {
  experiment: ExperimentRecord;
  optimization: OptimizationRecord;
  /** The body's height in pixels; the card is exactly as tall as its neighbours. */
  plotHeight: number;
  /** `paused` reads as paused whatever the floor says; otherwise the floor decides. */
  tone?: ChartCardTone;
}) => {
  const frameRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(frameRef);
  const { trials, importance, input, requestedTrials, completedTrials } =
    optimization;
  const view = importanceRows({
    trials,
    importance,
    input,
    requestedTrials,
    completedTrials,
  });
  const summary = summarizeOptimization(experiment, optimization);

  return (
    <ChartCard
      title="Sensitivity analysis"
      subtitle={describeImportance(view)}
      help={`${HELP} At least ${view.floor} completed trials are recommended for this study.`}
      bodyHeight={plotHeight}
      tone={tone ?? (view.belowFloor ? "muted" : "default")}
    >
      <div
        ref={frameRef}
        className={frameStyle}
        data-sensitivity-analysis
        data-below-floor={view.belowFloor}
      >
        <ParameterImportanceView
          summary={summary}
          // Before the first measurement, the card's own plot height at a
          // nominal width; the measurement corrects it on the next frame.
          size={size ?? { width: 320, height: plotHeight - 16 }}
        />
      </div>
    </ChartCard>
  );
};
