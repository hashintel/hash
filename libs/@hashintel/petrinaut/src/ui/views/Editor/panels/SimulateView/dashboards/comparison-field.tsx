/**
 * The optimisation report's comparison: an experiment, and for an
 * optimisation experiment one of its trials (its best by default; another
 * trial when it is the study the report is on). Shows both experiments'
 * scenarios, run settings, metrics and constraints, notes where they differ,
 * offers to re-run the comparison, and picks the comparison's metric read as
 * the objective.
 *
 * PROTOTYPE: UI only. Creating the report starts no re-run.
 */
import { Form, Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { comparisonMetricId } from "./optimization-widget-data";
import {
  KEEP_AS_RUN,
  RunSettingsAlignment,
  RunSettingsTable,
} from "./run-settings-alignment";

import type { DashboardExperimentSource } from "./dashboard-data";
import type { DashboardOptimizationSummary } from "./optimization-summary";
import type { DashboardComparison } from "./optimization-template";
import type { RunAlignment } from "./run-settings-alignment";

const BEST = "best";

const NONE: DashboardComparison = {
  baselineExperimentId: null,
  comparisonTrial: null,
  comparisonMetricId: null,
};

const noteStyle = css({
  textStyle: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
  "&[data-tone='warning']": { color: "orange.s100" },
});

const settingsStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
});

const formatObjective = (value: number | null): string =>
  value === null ? "pruned" : `${Number(value.toPrecision(4))}`;

/** Completed trials, best objective first. */
export const rankedTrials = (summary: DashboardOptimizationSummary) =>
  summary.trials
    .flatMap((trial) =>
      trial.objective === null
        ? []
        : [{ trial: trial.trial, objective: trial.objective }],
    )
    .toSorted((left, right) =>
      summary.direction === "minimize"
        ? left.objective - right.objective
        : right.objective - left.objective,
    );

/** The experiments a report can compare against: the study itself first. */
export const comparisonExperimentItems = (
  sources: readonly DashboardExperimentSource[],
  optimizationSource: DashboardExperimentSource | null,
) =>
  [
    ...(optimizationSource === null ? [] : [optimizationSource]),
    ...sources.filter((source) => source.id !== optimizationSource?.id),
  ].map((source) => ({
    value: source.id,
    text:
      source.id === optimizationSource?.id
        ? `${source.name} (this study) · another trial`
        : source.optimization === null
          ? `${source.name} · ${source.runCount} runs`
          : `${source.name} · ${source.optimization.trialCount} trials`,
  }));

/**
 * The comparison's trials: its best configuration first, then every other
 * trial in order. The study the report is on leaves out its best trial.
 */
export const comparisonTrialItems = (
  comparison: DashboardExperimentSource,
  sameStudy: boolean,
) => {
  const study = comparison.optimization;
  if (study === null) {
    return [];
  }
  const bestTrial = study.best?.trial ?? null;
  return [
    ...(bestTrial === null || sameStudy
      ? []
      : [
          {
            value: BEST,
            text: `Best configuration · Trial ${bestTrial + 1}`,
          },
        ]),
    ...study.trials
      .filter((trial) => trial.trial !== bestTrial)
      .map((trial) => ({
        value: `${trial.trial}`,
        text: `Trial ${trial.trial + 1} · objective ${formatObjective(trial.objective)}`,
      })),
  ];
};

/**
 * The comparison picked with an experiment: another study's best
 * configuration, or for the report's own study its next-best trial.
 */
export const comparisonForExperiment = (
  experiment: DashboardExperimentSource | null,
  optimizationId: string | null,
): DashboardComparison => {
  if (experiment === null) {
    return NONE;
  }
  const study = experiment.optimization;
  const runnerUp =
    experiment.id === optimizationId && study !== null
      ? (rankedTrials(study).find((trial) => trial.trial !== study.best?.trial)
          ?.trial ?? null)
      : null;
  return {
    baselineExperimentId: experiment.id,
    comparisonTrial: runnerUp,
    comparisonMetricId: null,
  };
};

/** The comparison after the study changes: kept unless it is that study itself. */
export const comparisonForOptimization = (
  comparison: DashboardComparison,
  optimizationId: string | null,
): DashboardComparison =>
  comparison.baselineExperimentId === optimizationId ? NONE : comparison;

/** A trial of the comparison other than its best, or null. */
export const comparisonTrialOf = (
  comparison: DashboardExperimentSource,
  trial: number | null | undefined,
): number | null =>
  trial === null ||
  trial === undefined ||
  comparison.optimization === null ||
  trial === comparison.optimization.best?.trial
    ? null
    : trial;

export const ComparisonField = ({
  sources,
  optimizationSource,
  comparison,
  onChange,
  alignment,
  onAlignmentChange,
}: {
  sources: readonly DashboardExperimentSource[];
  optimizationSource: DashboardExperimentSource | null;
  comparison: DashboardComparison;
  onChange: (next: DashboardComparison) => void;
  alignment: RunAlignment;
  onAlignmentChange: (next: RunAlignment) => void;
}) => {
  const comparisonSource =
    sources.find((source) => source.id === comparison.baselineExperimentId) ??
    null;
  const study = optimizationSource?.optimization ?? null;
  const sameStudy =
    comparisonSource !== null && comparisonSource.id === optimizationSource?.id;
  const trial =
    comparisonSource === null
      ? null
      : comparisonTrialOf(comparisonSource, comparison.comparisonTrial);
  const trialItems =
    comparisonSource === null
      ? []
      : comparisonTrialItems(comparisonSource, sameStudy);
  // Another trial than the best is read on its own study's objective, so
  // only an experiment's runs or a study's best configuration pick a metric.
  const chooseMetric =
    comparisonSource !== null && study !== null && !sameStudy && trial === null;
  const metricId =
    chooseMetric && comparisonSource !== null && study !== null
      ? comparisonMetricId(
          comparisonSource,
          study,
          comparison.comparisonMetricId ?? null,
        )
      : null;

  return (
    <>
      <Form.Field label="Comparison experiment (optional)" size="sm">
        <Select
          aria-label="Comparison experiment"
          size="sm"
          clearable
          value={comparison.baselineExperimentId}
          placeholder="None"
          items={comparisonExperimentItems(sources, optimizationSource)}
          disabled={optimizationSource === null}
          onChange={(id) => {
            onChange(
              comparisonForExperiment(
                sources.find((source) => source.id === id) ?? null,
                optimizationSource?.id ?? null,
              ),
            );
            onAlignmentChange(KEEP_AS_RUN);
          }}
        />
      </Form.Field>
      {trialItems.length > 0 ? (
        <Form.Field label="Trial" size="sm">
          <Select
            aria-label="Comparison trial"
            size="sm"
            value={trial === null ? (sameStudy ? null : BEST) : `${trial}`}
            placeholder="Choose a trial"
            items={trialItems}
            onChange={(value) =>
              onChange({
                ...comparison,
                comparisonTrial:
                  value === null || value === BEST ? null : Number(value),
                comparisonMetricId: null,
              })
            }
          />
        </Form.Field>
      ) : null}
      {chooseMetric && comparisonSource !== null ? (
        <Form.Field label="Objective metric of the comparison" size="sm">
          <Select
            aria-label="Objective metric of the comparison"
            size="sm"
            value={metricId}
            placeholder="Choose a metric"
            items={comparisonSource.metrics.map((metric) => ({
              value: metric.id,
              text: metric.label,
            }))}
            onChange={(chosenMetricId) =>
              onChange({ ...comparison, comparisonMetricId: chosenMetricId })
            }
          />
        </Form.Field>
      ) : null}
      {chooseMetric && metricId === null && study !== null ? (
        <p className={noteStyle} data-tone="warning">
          {comparisonSource?.name} has no metric named {study.objectiveLabel}.
          Choose the metric to compare.
        </p>
      ) : null}
      {sameStudy && trial !== null ? (
        <p className={noteStyle} data-comparison-run-settings>
          Trial {trial + 1} ran in the same study as the best trial, with the
          same scenario, runs, max time, time step, seed, metrics and
          constraints.
        </p>
      ) : null}
      {comparisonSource !== null &&
      optimizationSource !== null &&
      !sameStudy ? (
        <div className={settingsStyle} data-comparison-run-settings>
          <RunSettingsTable
            sources={[optimizationSource, comparisonSource]}
            objectives={
              study === null
                ? null
                : [
                    study.objectiveLabel,
                    chooseMetric
                      ? (comparisonSource.metrics.find(
                          (metric) => metric.id === metricId,
                        )?.label ?? "Not chosen")
                      : (comparisonSource.optimization?.objectiveLabel ??
                        "Not chosen"),
                  ]
            }
          />
          <RunSettingsAlignment
            sources={[optimizationSource, comparisonSource]}
            value={alignment}
            onChange={onAlignmentChange}
            rerunOnly={comparisonSource}
          />
        </div>
      ) : null}
      <p className={noteStyle}>
        The comparison&apos;s runs are drawn beside the best trial&apos;s in the
        objective distribution, and the comparison card sets it out beside the
        best configuration.
      </p>
    </>
  );
};
