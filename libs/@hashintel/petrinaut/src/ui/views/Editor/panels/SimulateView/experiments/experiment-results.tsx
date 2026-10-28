import { Fragment, use } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  type DashboardCreatePreset,
  DashboardsContext,
} from "../../../../../../react/dashboards/context";
import {
  ExperimentsActionsContext,
  type ExperimentsActionsValue,
  type ExperimentRecord,
  isExperimentActive,
  type SweepBatchStatus,
} from "../../../../../../react/experiments/context";
import {
  type SweepSelection,
  sweepPointFor,
} from "../../../../../../react/experiments/parameter-grid";
import { sweepSelectionKey } from "../../../../../../react/experiments/sweep-session";
import {
  constraintAlpha,
  formatRate,
  type StudyConstraintRates,
  studyConstraintRates,
} from "../../../../../../react/optimizations/constraint-rates";
import {
  finishedTrialCount,
  type OptimizationRecord,
} from "../../../../../../react/optimizations/context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { experimentProgressPercent } from "../../../shared/experiment-progress";
import { rankedTrials } from "../dashboards/comparison-field";
import { summarizeOptimization } from "../dashboards/optimization-summary";
import { describeStepProgress } from "../shared/describe-study-progress";
import { formatCount, formatFixed } from "../shared/format-value";
import { METRIC_PLOT_HEIGHT, type MetricTile } from "../shared/metric-tiles";
import { ConstraintMarginCard } from "./experiment-results/constraint-margin-card";
import { ConstraintPassRateCard } from "./experiment-results/constraint-pass-rate-card";
import { constraintsFold } from "./experiment-results/constraints-fold";
import { ElapsedStat } from "./experiment-results/elapsed-stat";
import {
  ExperimentDetails,
  type ExperimentDetail,
} from "./experiment-results/experiment-details";
import { SensitivityAnalysisCard } from "./experiment-results/sensitivity-analysis-card";
import { StudyHeader } from "./experiment-results/study-header";
import { StudySteps, type ShownTrial } from "./experiment-results/study-steps";
import { SweepOptimizeControl } from "./experiment-results/sweep-optimize-control";
import { ExperimentSetupsContext } from "./experiment-setups";
import {
  type BestScenarioSave,
  SaveBestAsScenarioButton,
  useSaveBestAsScenario,
} from "./shared/save-best-as-scenario";
import { SweepNavigator } from "./sweep-navigator";
import {
  type SweepOptimizer,
  type SweepStepProgress,
  useSweepOptimizer,
} from "./sweep-optimizer";
import { BestTrialCards } from "./sweep-study/best-trial-cards";
import { ObjectiveByTrial } from "./sweep-study/objective-by-trial";
import { OptimizedParametersTable } from "./sweep-study/optimized-parameters-table";
import {
  buildSweepObjectiveHistory,
  describeHistory,
} from "./sweep-study/sweep-objective-history";
import { SweepSurface } from "./sweep-surface";

import type { ChartCardTone } from "../shared/chart-card";
import type { ComputeBatch } from "../shared/drawer-frame";
import type {
  ResultsBand,
  ResultsModel,
  ResultsStat,
  ResultsStatus,
} from "../shared/results-model";

/** The record's status, or the study's while one drives the sweep. */
type ExperimentDisplayStatus = ExperimentRecord["status"] | "optimizing";

const STATUS_DISPLAY: Record<
  ExperimentDisplayStatus,
  Pick<ResultsStatus, "label" | "tone">
> = {
  initializing: { label: "Initializing", tone: "active" },
  running: { label: "Running", tone: "active" },
  optimizing: { label: "Optimizing", tone: "active" },
  idle: { label: "Ready", tone: "neutral" },
  complete: { label: "Complete", tone: "done" },
  error: { label: "Error", tone: "error" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** The longest status label, so the pill keeps its width as the status changes. */
const WIDEST_STATUS = Object.values(STATUS_DISPLAY)
  .map((entry) => entry.label)
  .reduce((widest, label) => (label.length > widest.length ? label : widest));

const PARAMETERS_HELP =
  "Move a slider to choose a parameter value. Results update as you move. During optimization, the sliders follow the values being tested.";

const OBJECTIVE_HELP =
  "The objective the study measured at each trial, with the best found so far as a line.";

const BEST_TRIAL_HELP =
  "The trial with the best objective so far, and the parameter values it tested. View best moves the sliders to them; Save as scenario keeps them as a scenario of the net once the optimization finishes.";

// The best-trial card's header actions, side by side where a sweep's
// Optimize control sits.
const bestTrialActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  flexShrink: "0",
});

// The parameters table above the navigator's status line, apart from it.
const parametersContentStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  minWidth: "[0]",
});

// The ds Button has no purple tone; the optimizer's Stop wears the
// optimizing purple over the subtle variant.
const stopButtonStyle = css({
  color: "purple.s110",
  backgroundColor: "purple.s10",
  borderColor: "purple.s60",
  flexShrink: "0",
  "&:not([aria-disabled=true]):hover": {
    backgroundColor: "purple.s20",
    borderColor: "purple.s80",
  },
});

/**
 * The sweep's batches as the computing list shows them: a sweep's only
 * batches are the rungs of the selection's ladder, named for the step while
 * a study places the selection.
 */
const experimentComputeBatches = (
  sweepBatches: readonly SweepBatchStatus[],
  following: SweepStepProgress | null,
): ComputeBatch[] =>
  sweepBatches.map((batch) => ({
    id: String(batch.id),
    label: following ? `Trial ${following.step}` : "Selection",
    tone: "priority",
    runCount: batch.runCount,
    completedRuns: batch.completedRuns,
  }));

/**
 * Simulated time to show when no batch is publishing progress: a complete
 * run has taken every run to the end, and so has an idle or cancelled sweep
 * once a batch of its selection finished; a sweep that never computed sits
 * at zero.
 */
const settledTime = (experiment: ExperimentRecord): number =>
  experiment.status === "complete" ||
  (experiment.sweep !== null &&
    experiment.sweep.runsCompleted > 0 &&
    (experiment.status === "idle" || experiment.status === "cancelled"))
    ? experiment.maxTime
    : 0;

const experimentDetailsStats = (
  experiment: ExperimentRecord,
): ExperimentDetail[] => {
  const { progress, sweep } = experiment;
  const runCount = formatCount(experiment.runCount);
  const maxTime = formatFixed(experiment.maxTime);
  return [
    sweep
      ? {
          id: "selection",
          label: "Runs sampled",
          value: {
            text: `${formatCount(sweep.runsSampled)} / ${runCount} runs`,
          },
        }
      : {
          id: "runs",
          label: "Runs",
          value: {
            text: progress
              ? `${formatCount(progress.activeRuns)} active, ${formatCount(progress.completedRuns)} complete`
              : runCount,
          },
        },
    {
      id: "errors",
      label: "Errors",
      value: { text: formatCount(progress?.erroredRuns ?? 0) },
    },
    {
      id: "time",
      label: "Simulation time",
      value: {
        text: `${formatFixed(progress?.time ?? settledTime(experiment))} / ${maxTime}`,
      },
    },
    // Wall-clock, as distinct from the simulated time; it stops once the
    // experiment finishes and is dashed out when stepping never began. The
    // leaf keeps its own clock, so the tick re-renders nothing else. A sweep
    // never finishes, so it has no clock.
    ...(sweep
      ? []
      : [
          {
            id: "elapsed",
            label: "Elapsed time",
            value: {
              text: (
                <ElapsedStat
                  startedAt={experiment.startedAt}
                  finishedAt={experiment.finishedAt}
                  active={isExperimentActive(experiment)}
                />
              ),
            },
          },
        ]),
  ];
};

/** The study's constraint rates; null for a study without constraints. */
const studyRates = (
  study: Pick<OptimizationRecord, "input" | "trials"> | null,
): StudyConstraintRates | null =>
  study !== null && (study.input.constraints ?? []).length > 0
    ? studyConstraintRates(study.trials, constraintAlpha(study.input))
    : null;

const studyDetailsStats = (
  study: OptimizationRecord,
  rates: StudyConstraintRates | null,
): ExperimentDetail[] => {
  return [
    {
      id: "steps",
      label: "Trials",
      value: { text: describeStepProgress(study) },
    },
    ...(rates === null
      ? []
      : [
          {
            id: "steps-clear",
            label: "Trials clear",
            value: { text: formatRate(rates.stepsClear, rates.stepsSimulated) },
          },
        ]),
  ];
};

/**
 * One tile per configured metric, fed the record's frames. Called from the
 * hook on the two record fields alone, so a publish that keeps the frames
 * array (progress, batches, an optimizer change) hands every plot the same
 * `frames` and no chart redraws.
 */
export const experimentMetricTiles = (
  metricFrames: ExperimentRecord["metricFrames"],
  metricSpecs: ExperimentRecord["metricSpecs"],
): MetricTile[] => {
  const framesById = new Map<string, MetricTile["frames"][number][]>();
  for (const frame of metricFrames) {
    const frames = framesById.get(frame.metricId) ?? [];
    frames.push(frame);
    framesById.set(frame.metricId, frames);
  }
  return metricSpecs.map((spec) => ({
    id: spec.id,
    title: spec.label,
    metricName: null,
    frames: framesById.get(spec.id) ?? [],
    outputType:
      spec.runOutput?.type === "distribution" ? "distribution" : "scalar",
  }));
};

export type ExperimentResultsDependencies = {
  /** The metric tiles, split from the record's frames once per frames array. */
  tiles: readonly MetricTile[];
  actions: Pick<
    ExperimentsActionsValue,
    "cancelExperiment" | "removeExperiment" | "setSweepSelection"
  >;
  /** The current study and controls for starting or stopping its search. */
  optimizer: SweepOptimizer;
  /** Leaves the record: after Remove, and from the Close button. */
  onClose: () => void;
  /** What a finished experiment offers next: keep, chart, or run again. */
  workflow: ExperimentWorkflow;
  /** Saving the study's best configuration as a scenario of the net. */
  saveBest: BestScenarioSave;
};

/**
 * The end-of-experiment actions. PROTOTYPE: saving is a flag in the session
 * store (`experiment-setups.tsx`); the backend's results store comes later.
 */
export type ExperimentWorkflow = {
  /** Whether the results were saved already. */
  saved: boolean;
  saveResults: () => void;
  /**
   * Saves, then opens Create a dashboard on the question this experiment
   * answers next: compare the best trials of a search, or stress-test a
   * plain run's values across scenarios.
   */
  saveAndCreateDashboard: () => void;
  /** Opens Create a dashboard to stress-test the study's best trial. */
  stressTestBest: (() => void) | null;
  /** Opens Create an experiment filled in from this one's set-up. */
  modifyAndRerun: () => void;
};

/**
 * The finished trial at the sweep's current point, the best first when
 * several trials drew the same point; `other` when none matches.
 */
const trialAtSelection = (
  experiment: ExperimentRecord,
  study: OptimizationRecord | null,
): ShownTrial => {
  const selectionKey = experiment.sweep?.selectionKey;
  if (study === null || selectionKey === undefined) {
    return { kind: "other" };
  }
  const atSelection = (trial: OptimizationRecord["trials"][number]) => {
    const point = sweepPointFor(experiment.parameterAxes, trial.parameters);
    return (
      point !== null &&
      sweepSelectionKey(experiment.parameterAxes, point) === selectionKey
    );
  };
  const best = study.trials.find(
    (trial) => trial.trial === study.best?.trial && atSelection(trial),
  );
  const match = best ?? study.trials.findLast(atSelection);
  return match === undefined
    ? { kind: "other" }
    : { kind: "trial", trial: match.trial };
};

export const experimentResultsModel = (
  experiment: ExperimentRecord,
  {
    tiles,
    actions,
    optimizer,
    onClose,
    workflow,
    saveBest,
  }: ExperimentResultsDependencies,
): ResultsModel => {
  const { sweep } = experiment;
  // The study's step while one drives the sweep: the header, the batch list,
  // the navigator and the surface all read it, so they agree in one render.
  const following = optimizer.driving;
  const displayStatus: ExperimentDisplayStatus = following
    ? "optimizing"
    : experiment.status;
  const canCancel =
    experiment.requestActive === true ||
    isExperimentActive(experiment) ||
    following !== null;
  // Nothing computes and nothing is about to: the results are what they
  // are, so the footer offers what to do with them. A sweep never
  // completes, so its idle selection counts as finished too.
  const finished = !canCancel;
  // The navigator and the surface only display while the selection is not
  // the user's to move: a study drives it, or the sweep was cancelled and its
  // session is gone. A failed selection locks nothing — the next selection
  // computes afresh — and a sweep never completes.
  const locked =
    experiment.requestActive === true ||
    following !== null ||
    experiment.status === "cancelled";
  const tone: ChartCardTone = following ? "optimizing" : "default";
  // Keep the study's displays after its search stops or completes.
  const { study } = optimizer;
  const rates = studyRates(study);
  const bestSelection = study?.best
    ? sweepPointFor(experiment.parameterAxes, study.best.parameters)
    : null;
  const viewingBest =
    following === null &&
    bestSelection !== null &&
    sweep !== null &&
    sweep.selectionKey ===
      sweepSelectionKey(experiment.parameterAxes, bestSelection);

  // The trial whose runs the metric graphs show: the live one while the
  // study drives the sweep, else the finished trial at the sweep's point
  // (the best first, when several trials drew the same point).
  const shownTrial: ShownTrial = following
    ? { kind: "live", number: following.step }
    : trialAtSelection(experiment, study);

  const detailStats = [
    ...experimentDetailsStats(experiment),
    ...(study === null ? [] : studyDetailsStats(study, rates)),
  ];
  const runCount = formatCount(experiment.runCount);
  const completedRuns = formatCount(
    experiment.progress?.completedRuns ??
      (experiment.status === "complete" ? experiment.runCount : 0),
  );
  const failedRuns = experiment.progress?.erroredRuns ?? 0;
  const stats: ResultsStat[] = [
    ...(sweep
      ? []
      : [
          {
            id: "runs",
            label: "Completed runs",
            widest: `${runCount} / ${runCount} runs`,
            value: {
              text: `${completedRuns} / ${runCount} runs`,
            },
          },
        ]),
    ...(study === null
      ? []
      : [
          {
            id: "steps",
            label: "Optimization trials",
            widest: `${study.requestedTrials} / ${study.requestedTrials} trials`,
            value: {
              text: `${finishedTrialCount(study)} / ${study.requestedTrials} trials`,
            },
          },
        ]),
    ...(failedRuns > 0
      ? [
          {
            id: "errors",
            label: "Failed runs",
            widest: `${runCount} failed runs`,
            value: {
              text: `${formatCount(failedRuns)} failed ${failedRuns === 1 ? "run" : "runs"}`,
            },
          },
        ]
      : []),
  ];

  const history = study === null ? null : buildSweepObjectiveHistory(study);
  const onViewBest =
    locked || viewingBest || bestSelection === null
      ? null
      : () => actions.setSweepSelection(experiment.id, bestSelection);
  const onSelectionChange = (selection: SweepSelection) =>
    actions.setSweepSelection(experiment.id, selection);

  // The parameter controls: across the body for a sweep on its own, beside
  // the objective chart once the sweep has a study. With a study the sliders
  // sit in the parameters table with their min, max and best values, and the
  // navigator keeps only the status line.
  const parametersCard: ResultsBand | null =
    sweep === null
      ? null
      : {
          id: `parameters-${experiment.id}`,
          title: "Parameters",
          subtitle: "",
          help: PARAMETERS_HELP,
          // Stop comes and goes inside the card header's fixed height. The
          // Optimize control belongs to a sweep on its own: once a study
          // exists the frame is an optimisation's, and shows no second start.
          trailing: following ? (
            <Button
              className={stopButtonStyle}
              variant="subtle"
              tone="neutral"
              size="xs"
              iconName="stop"
              tooltip="Stop optimization"
              data-sweep-optimizing
              disabled={experiment.requestActive}
              onClick={optimizer.stop}
            >
              Stop
            </Button>
          ) : study === null && optimizer.start !== null && !locked ? (
            <SweepOptimizeControl
              key={experiment.id}
              experiment={experiment}
              onStart={optimizer.start}
            />
          ) : null,
          content: (
            <div key={experiment.id} className={parametersContentStyle}>
              {study === null ? null : (
                <OptimizedParametersTable
                  axes={experiment.parameterAxes}
                  selection={sweep.selection}
                  best={study.best}
                  disabled={locked}
                  onSelectionChange={onSelectionChange}
                />
              )}
              <SweepNavigator
                axes={experiment.parameterAxes}
                selection={sweep.selection}
                status={{
                  computing: sweep.computing,
                  following: following
                    ? { kind: "following", ...following }
                    : study === null
                      ? null
                      : {
                          kind: "settled",
                          summary:
                            study.status === "complete"
                              ? "Optimization complete"
                              : study.status === "cancelled"
                                ? "Optimization stopped"
                                : study.status === "error"
                                  ? "Optimization failed"
                                  : "Starting optimization",
                        },
                  runsCompleted: sweep.runsCompleted,
                  runsSampled: sweep.runsSampled,
                  runTarget: sweep.runTarget,
                  runCount: experiment.runCount,
                }}
                disabled={locked}
                showSliders={study === null}
                onSelectionChange={onSelectionChange}
              />
            </div>
          ),
          // The constraints the experiment carries, from creation on; a
          // property of the experiment, not of any study.
          more:
            experiment.constraints.length > 0
              ? constraintsFold(experiment)
              : null,
          tone,
        };

  return {
    header: {
      title: experiment.name,
      headline: (
        <ExperimentDetails
          key={experiment.id}
          experiment={experiment}
          stats={detailStats}
          batches={experimentComputeBatches(experiment.sweepBatches, following)}
        >
          {study === null ? null : <StudyHeader optimization={study} />}
        </ExperimentDetails>
      ),
      status: { ...STATUS_DISPLAY[displayStatus], widest: WIDEST_STATUS },
      stats,
      activity: null,
      compute: null,
      // A driven sweep's own bar would saw once per step; the study's steps
      // finished are what progresses.
      progress: following
        ? ((following.step - 1) / following.total) * 100
        : experimentProgressPercent(experiment),
      // The experiment's own failure first; else the study's, whose record
      // has no other home than this drawer.
      note:
        experiment.error !== null
          ? { content: experiment.error, tone: "error" }
          : study?.status === "error" && study.error !== null
            ? { content: study.error, tone: "error" }
            : null,
    },
    bands:
      parametersCard === null
        ? []
        : study === null || history === null
          ? [parametersCard]
          : [
              {
                id: `best-trial-${experiment.id}`,
                title: "Best trial so far",
                subtitle:
                  study.best === null
                    ? ""
                    : describeHistory(
                        history.metricName,
                        history.points.length,
                        null,
                      ),
                help: BEST_TRIAL_HELP,
                trailing:
                  study.best === null ? null : (
                    <div className={bestTrialActionsStyle}>
                      <SaveBestAsScenarioButton save={saveBest} />
                      <Button
                        variant="subtle"
                        size="xs"
                        iconName="warning"
                        disabled={workflow.stressTestBest === null}
                        tooltip="Run the best trial's values across every scenario"
                        onClick={() => workflow.stressTestBest?.()}
                      >
                        Stress-test
                      </Button>
                      <Button
                        variant="subtle"
                        size="xs"
                        disabled={onViewBest === null}
                        onClick={() => onViewBest?.()}
                      >
                        {viewingBest ? "Viewing best" : "View best"}
                      </Button>
                    </div>
                  ),
                content: (
                  <BestTrialCards
                    key={study.id}
                    study={study}
                    axes={experiment.parameterAxes}
                  />
                ),
                more: null,
                tone,
              },
            ],
    // The objective's chart beside the parameters, the surface beneath.
    row:
      parametersCard !== null && study !== null && history !== null
        ? [
            {
              id: `objective-${experiment.id}`,
              title: "Objective by trial",
              subtitle: describeHistory(
                history.metricName,
                history.points.length,
                history.best,
              ),
              help: OBJECTIVE_HELP,
              trailing: null,
              content: <ObjectiveByTrial key={study.id} study={study} />,
              more: null,
              tone,
            },
            parametersCard,
          ]
        : [],
    surface:
      sweep && experiment.parameterAxes.length >= 2 ? (
        // Keyed so the axis and metric pickers never carry one experiment's
        // identifiers into another when the drawer swaps records in place.
        <SweepSurface
          key={experiment.id}
          experiment={experiment}
          following={following !== null}
          disabled={locked}
          tone={tone}
          objective={study?.input.objective ?? null}
        />
      ) : null,
    // With a study, the run graphs move into the Trials card under the
    // table, so the grid here holds only the cards that compare trials.
    metrics:
      study !== null
        ? {
            key: experiment.id,
            tiles: [],
            timeDomain: [0, experiment.maxTime],
            contentEpoch: "",
            plotHeight: METRIC_PLOT_HEIGHT,
            tone: "default",
            // Keyed on the study, so the cards start afresh when the drawer
            // swaps records in place. The sensitivity card decides its own
            // tone from the study's step floor.
            cards: (
              <Fragment key={study.id}>
                {rates === null ? null : (
                  <ConstraintPassRateCard
                    optimization={study}
                    rates={rates}
                    plotHeight={METRIC_PLOT_HEIGHT}
                    tone={tone}
                  />
                )}
                {rates === null ? null : (
                  <ConstraintMarginCard
                    optimization={study}
                    plotHeight={METRIC_PLOT_HEIGHT}
                    tone={tone}
                  />
                )}
                <SensitivityAnalysisCard
                  experiment={experiment}
                  optimization={study}
                  plotHeight={METRIC_PLOT_HEIGHT}
                />
              </Fragment>
            ),
          }
        : tiles.length > 0
          ? {
              // Keyed so view choices never leak from one experiment into
              // another when the drawer swaps records in place.
              key: experiment.id,
              tiles,
              timeDomain: [0, experiment.maxTime],
              // What the frames represent: a selection change fades the
              // previous picture out inside each plot instead of cutting to
              // the sparse new stream. The session keys the selection once
              // per publish.
              contentEpoch: sweep?.selectionKey ?? "",
              plotHeight: METRIC_PLOT_HEIGHT,
              tone: "default",
              cards: null,
            }
          : null,
    after:
      study === null ? null : (
        <StudySteps
          key={study.id}
          optimization={study}
          bestTrial={study.best?.trial ?? null}
          shown={shownTrial}
          onSelectTrial={
            locked
              ? null
              : (trial) => {
                  const point = sweepPointFor(
                    experiment.parameterAxes,
                    trial.parameters,
                  );
                  if (point !== null) {
                    onSelectionChange(point);
                  }
                }
          }
          runs={
            tiles.length === 0
              ? null
              : {
                  tiles,
                  timeDomain: [0, experiment.maxTime],
                  contentEpoch: sweep?.selectionKey ?? "",
                  plotHeight: METRIC_PLOT_HEIGHT,
                  tone,
                }
          }
          tone={tone}
        />
      ),
    // An optimisation's frame reads top to bottom; a sweep keeps the surface
    // beside its cards where the width allows.
    stackColumns: study !== null,
    footer: (
      <>
        {finished ? (
          <>
            <Button
              variant="subtle"
              tone="neutral"
              size="sm"
              prefix={
                workflow.saved ? <Icon name="check" size="sm" /> : undefined
              }
              disabled={workflow.saved}
              onClick={workflow.saveResults}
            >
              {workflow.saved ? "Results saved" : "Save results"}
            </Button>
            <Button
              variant="subtle"
              tone="neutral"
              size="sm"
              prefix={<Icon name="grid" size="sm" />}
              onClick={workflow.saveAndCreateDashboard}
            >
              Save and create dashboard
            </Button>
            <Button
              variant="subtle"
              tone="neutral"
              size="sm"
              prefix={<Icon name="rotate" size="sm" />}
              onClick={workflow.modifyAndRerun}
            >
              Modify and rerun
            </Button>
          </>
        ) : null}
        {canCancel ? (
          <Button
            variant="subtle"
            tone="neutral"
            size="sm"
            prefix={<Icon name="stop" size="sm" />}
            // A study driving the sweep stops first, or it would prune
            // every remaining step against a sweep that is gone.
            onClick={() => {
              optimizer.stop();
              actions.cancelExperiment(experiment.id);
            }}
          >
            Cancel
          </Button>
        ) : null}
        <Button variant="solid" tone="neutral" size="sm" onClick={onClose}>
          Close
        </Button>
      </>
    ),
    // Remove holds the footer's left edge: Cancel comes and goes beside Close
    // without moving it.
    footerSecondary: (
      <Button
        variant="subtle"
        tone="neutral"
        size="sm"
        prefix={<Icon name="trash" size="sm" />}
        disabled={experiment.requestActive}
        onClick={() => {
          optimizer.discard();
          actions.removeExperiment(experiment.id);
          onClose();
        }}
      >
        Remove
      </Button>
    ),
  };
};

/**
 * The tiles behind a hook boundary of their own: the compiler caches a hook's
 * result on what the hook read (the two record fields) and treats it as
 * frozen afterwards, whereas the same call inline shares a cache with the
 * model call it feeds (which may, for all the compiler knows, mutate its
 * arguments) and is rebuilt with it. The directive compiles the hook although
 * it calls no other.
 */
const useExperimentMetricTiles = (
  experiment: ExperimentRecord,
): readonly MetricTile[] => {
  "use memo";
  return experimentMetricTiles(experiment.metricFrames, experiment.metricSpecs);
};

/** The end-of-experiment actions, wired to the session store and navigation. */
const useExperimentWorkflow = (
  experiment: ExperimentRecord,
  study: OptimizationRecord | null,
): ExperimentWorkflow => {
  const { savedExperimentIds, saveResults } = use(ExperimentSetupsContext);
  const { requestCreateDashboard } = use(DashboardsContext);
  const { navigateTo } = use(EditorContext);
  const openCreate = (preset: DashboardCreatePreset) => {
    saveResults(experiment.id);
    requestCreateDashboard([experiment.id], preset);
    navigateTo({
      globalMode: "simulate",
      simulateViewMode: "dashboards",
      simulateDrawer: { type: "closed" },
    });
  };
  // The top 3 finished trials of a search, best first.
  const topTrials =
    study === null
      ? []
      : rankedTrials(summarizeOptimization(experiment, study)).slice(0, 3);
  const scenarioId = experiment.scenario?.id ?? null;
  return {
    saved: savedExperimentIds.has(experiment.id),
    saveResults: () => saveResults(experiment.id),
    saveAndCreateDashboard: () =>
      openCreate(
        topTrials.length >= 2
          ? {
              question: "compare",
              candidates: topTrials.map((entry) => ({
                kind: "trial",
                experimentId: experiment.id,
                trial: entry.trial,
              })),
              scenarioId,
            }
          : {
              question: "stress",
              candidates:
                topTrials[0] === undefined
                  ? scenarioId === null
                    ? [{ kind: "typed" }]
                    : [{ kind: "scenario", scenarioId }]
                  : [
                      {
                        kind: "trial",
                        experimentId: experiment.id,
                        trial: topTrials[0].trial,
                      },
                    ],
            },
      ),
    stressTestBest:
      topTrials[0] === undefined
        ? null
        : () =>
            openCreate({
              question: "stress",
              candidates: [
                {
                  kind: "trial",
                  experimentId: experiment.id,
                  trial: topTrials[0]!.trial,
                },
              ],
            }),
    modifyAndRerun: () =>
      navigateTo({
        globalMode: "simulate",
        simulateViewMode: "experiments",
        simulateDrawer: { type: "create-experiment", rerunOf: experiment.id },
      }),
  };
};

/** The model for the experiment, from the actions provider and the optimizer. */
export const useExperimentResultsModel = (
  experiment: ExperimentRecord,
  onClose: () => void,
): ResultsModel => {
  const actions = use(ExperimentsActionsContext);
  const optimizer = useSweepOptimizer(experiment);
  const tiles = useExperimentMetricTiles(experiment);
  const workflow = useExperimentWorkflow(experiment, optimizer.study);
  const saveBest = useSaveBestAsScenario(experiment, optimizer.study);
  return experimentResultsModel(experiment, {
    tiles,
    actions,
    optimizer,
    onClose,
    workflow,
    saveBest,
  });
};
