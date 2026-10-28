/**
 * The cards a question-first dashboard starts with: the comparison's
 * objective bars, results and values tables, a timeline and the winner;
 * the stress test's scenario table, objective per scenario, a timeline and
 * (with a range) the pass-rate curve.
 */
import type {
  DashboardStudy,
  DashboardStudyView,
  DashboardStudyWidget,
  DashboardWidget,
} from "../../../../../../react/dashboards/context";

export const STUDY_VIEW_LABELS: Record<DashboardStudyView, string> = {
  objectiveByCandidate: "Objective by candidate",
  resultsTable: "Results by candidate",
  valuesTable: "Candidate values",
  metricTimeline: "Metric over time",
  bestCandidate: "Best candidate",
  scenarioTable: "Results by scenario",
  objectiveByScenario: "Objective by scenario",
  rangeChart: "Pass rate against the swept condition",
};

export const studyViewsFor = (
  question: DashboardStudy["question"],
): readonly DashboardStudyView[] =>
  question === "compare"
    ? [
        "bestCandidate",
        "objectiveByCandidate",
        "resultsTable",
        "valuesTable",
        "metricTimeline",
      ]
    : ["objectiveByScenario", "scenarioTable", "metricTimeline", "rangeChart"];

/** Grid rows (150 px) a view needs. */
export const studyViewRows = (view: DashboardStudyView): number =>
  view === "bestCandidate"
    ? 1
    : view === "resultsTable" ||
        view === "valuesTable" ||
        view === "scenarioTable"
      ? 2
      : 2;

const studyViewSpan = (view: DashboardStudyView): 1 | 2 =>
  view === "bestCandidate" || view === "valuesTable" ? 1 : 2;

const PLACEHOLDER_AXIS = {
  label: "",
  source: { kind: "time" as const },
  aggregateRuns: "mean" as const,
  aggregateTime: "none" as const,
};

export const studyWidget = (
  study: DashboardStudyWidget,
  id: string = crypto.randomUUID(),
): DashboardWidget => ({
  id,
  // The best-candidate card is a number card so the grid gives it 1 column.
  kind: study.view === "bestCandidate" ? "number" : "line",
  study,
  title: STUDY_VIEW_LABELS[study.view],
  x: PLACEHOLDER_AXIS,
  y: PLACEHOLDER_AXIS,
  series: [],
  binCount: 12,
  decimals: 1,
  unit: "",
  compareExperiments: false,
  span: studyViewSpan(study.view),
});

/** The template for a study: its views in order, the timeline on the first non-objective metric. */
export const studyTemplateWidgets = (
  study: DashboardStudy,
): DashboardWidget[] => {
  const timelineMetric =
    study.metrics.find((metric) => metric.id !== study.objective.metricId)
      ?.id ?? null;
  return studyViewsFor(study.question)
    .filter((view) => view !== "rangeChart" || study.range !== null)
    .map((view) =>
      studyWidget({
        view,
        metricId: view === "metricTimeline" ? timelineMetric : null,
        histogram: false,
      }),
    );
};
