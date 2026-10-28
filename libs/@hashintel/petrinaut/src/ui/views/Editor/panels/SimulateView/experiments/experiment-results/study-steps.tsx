/**
 * The Trials card: the study's trials in a fixed box (the steps scroll inside
 * it, the header row pinned), then the metric graphs of one trial's runs. The
 * graphs follow the live trial while the study runs; once it stops, clicking a
 * row re-runs that trial's point and shows its runs. The cards above the table
 * compare trials; the graphs in this card show the runs of a single trial.
 */
import { css } from "@hashintel/ds-helpers/css";

import { FrameCard } from "../../shared/drawer-frame";
import { MetricTiles } from "../../shared/metric-tiles";
import { StepsTable } from "./study-steps/steps-table";

import type { OptimizationRecord } from "../../../../../../../react/optimizations/context";
import type { ChartCardTone } from "../../shared/chart-card";
import type { MetricTile } from "../../shared/metric-tiles";

type Trial = OptimizationRecord["trials"][number];

/** The steps table's fixed height in pixels; the steps scroll inside it. */
const STEPS_TABLE_HEIGHT = 320;

const stepsStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
});

const scrollStyle = css({
  overflowY: "auto",
  scrollbarWidth: "[thin]",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  // Pin the table's header while the steps scroll beneath it. The sticky
  // element must be the header's rowgroup: a sticky row could only move
  // within that rowgroup, which is exactly as tall as the row itself.
  "& [role='table'] > [role='rowgroup']:first-child": {
    position: "sticky",
    top: "[0]",
    zIndex: "[1]",
  },
});

const runsHeaderStyle = css({
  display: "flex",
  alignItems: "baseline",
  gap: "2",
  marginTop: "4",
  marginBottom: "2",
});

const runsTitleStyle = css({
  textStyle: "sm",
  fontWeight: "semibold",
  color: "neutral.s120",
});

const runsNoteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
});

/** The trial whose runs the graphs show, as the card names it. */
export type ShownTrial =
  /** The trial the study is running now, by its 1-based number. */
  | { kind: "live"; number: number }
  /** A finished trial the sweep is showing, by its 0-based index. */
  | { kind: "trial"; trial: number }
  /** The sweep shows a point no trial matches. */
  | { kind: "other" };

export type TrialRuns = {
  tiles: readonly MetricTile[];
  timeDomain: readonly [number, number];
  contentEpoch: string;
  plotHeight: number;
  tone: ChartCardTone;
};

const runsTitle = (shown: ShownTrial, bestTrial: number | null): string => {
  switch (shown.kind) {
    case "live":
      return `Runs of trial ${shown.number}`;
    case "trial":
      return `Runs of trial ${shown.trial + 1}${shown.trial === bestTrial ? " (best)" : ""}`;
    case "other":
      return "Runs at the current point";
  }
};

const runsNote = (shown: ShownTrial, selectable: boolean): string => {
  if (shown.kind === "live") {
    return "Live: the graphs follow each trial as the study runs it.";
  }
  return selectable
    ? "Click a trial in the table to show its runs."
    : "The graphs show this trial until the study stops.";
};

export const StudySteps = ({
  optimization,
  bestTrial,
  shown,
  onSelectTrial,
  runs,
  tone,
}: {
  optimization: OptimizationRecord;
  /** The step to star; null marks none. */
  bestTrial: number | null;
  /** The trial whose runs the graphs show. */
  shown: ShownTrial;
  /** Shows a trial's runs; null while the study drives the sweep. */
  onSelectTrial: ((trial: Trial) => void) | null;
  /** The metric graphs; null when the experiment has no metrics. */
  runs: TrialRuns | null;
  tone: ChartCardTone;
}) => (
  <FrameCard
    title="Trials"
    subtitle={`${optimization.trials.length} received`}
    trailing={null}
    more={null}
    tone={tone}
  >
    <div className={stepsStyle} data-study-steps>
      <StepsTable
        optimization={optimization}
        bestTrial={bestTrial}
        shownTrial={shown.kind === "trial" ? shown.trial : null}
        onSelectTrial={onSelectTrial}
        className={scrollStyle}
        height={STEPS_TABLE_HEIGHT}
      />
    </div>
    {runs === null ? null : (
      <section aria-label="Trial runs" data-trial-runs>
        <div className={runsHeaderStyle}>
          <span className={runsTitleStyle}>{runsTitle(shown, bestTrial)}</span>
          <span className={runsNoteStyle}>
            {runsNote(shown, onSelectTrial !== null)}
          </span>
        </div>
        <MetricTiles
          tiles={runs.tiles}
          timeDomain={runs.timeDomain}
          contentEpoch={runs.contentEpoch}
          plotHeight={runs.plotHeight}
          tone={runs.tone}
        />
      </section>
    )}
  </FrameCard>
);
