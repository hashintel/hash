/**
 * The optimisation report template: the widgets a dashboard starts with
 * when it is created from an optimisation experiment, in the order and at
 * the sizes of the report design — the best configuration across the top,
 * the objective distribution beside the parameter importance, then the two
 * surfaces at full width.
 */
import type {
  DashboardOptimizationView,
  DashboardOptimizationWidget,
  DashboardWidget,
} from "../../../../../../react/dashboards/context";

export const OPTIMIZATION_VIEW_LABELS: Record<
  DashboardOptimizationView,
  string
> = {
  bestConfiguration: "Best configuration found",
  comparisonConfiguration: "Comparison experiment",
  objectiveDistribution: "Objective distribution: comparison vs best trial",
  parameterImportance: "Sensitivity analysis: parameter importance",
  objectiveSurface: "Objective surface",
  constraintMarginSurface: "Constraint margin surface",
};

export const OPTIMIZATION_VIEW_ORDER: readonly DashboardOptimizationView[] = [
  "bestConfiguration",
  "comparisonConfiguration",
  "objectiveDistribution",
  "parameterImportance",
  "objectiveSurface",
  "constraintMarginSurface",
];

/**
 * Grid rows (of the dashboard's 150 px rows) a view needs. The best
 * configuration beside a comparison stacks each experiment's tables and
 * set-up, so it grows.
 */
export const optimizationViewRows = (
  view: DashboardOptimizationView,
  withComparison = false,
): number =>
  view === "objectiveSurface" || view === "constraintMarginSurface"
    ? 3
    : view === "comparisonConfiguration" ||
        (view === "bestConfiguration" && withComparison)
      ? 6
      : 2;

/**
 * Half the row for the views that sit in pairs — the two configurations,
 * the two middle charts — the full row otherwise. The best configuration
 * takes the full row when no comparison card sits beside it.
 */
const optimizationViewSpan = (
  view: DashboardOptimizationView,
  withComparison = false,
): 1 | 2 =>
  view === "objectiveDistribution" ||
  view === "parameterImportance" ||
  view === "comparisonConfiguration" ||
  (view === "bestConfiguration" && withComparison)
    ? 1
    : 2;

const PLACEHOLDER_AXIS = {
  label: "",
  source: { kind: "time" as const },
  aggregateRuns: "mean" as const,
  aggregateTime: "none" as const,
};

export const optimizationWidget = (
  optimization: DashboardOptimizationWidget,
  id: string = crypto.randomUUID(),
): DashboardWidget => ({
  id,
  kind: "line",
  optimization,
  title: OPTIMIZATION_VIEW_LABELS[optimization.view],
  x: { ...PLACEHOLDER_AXIS },
  y: { ...PLACEHOLDER_AXIS },
  series: [],
  binCount: 20,
  decimals: 1,
  unit: "",
  compareExperiments: false,
  span: optimizationViewSpan(
    optimization.view,
    optimization.baselineExperimentId !== null,
  ),
});

/** What the report compares the best trial against. */
export type DashboardComparison = Pick<
  DashboardOptimizationWidget,
  "baselineExperimentId" | "comparisonTrial" | "comparisonMetricId"
>;

export const NO_COMPARISON: DashboardComparison = {
  baselineExperimentId: null,
  comparisonTrial: null,
  comparisonMetricId: null,
};

export const optimizationTemplateWidgets = (
  experimentId: string,
  comparison: DashboardComparison,
): DashboardWidget[] =>
  OPTIMIZATION_VIEW_ORDER.filter(
    // The comparison card exists only with a comparison.
    (view) =>
      view !== "comparisonConfiguration" ||
      comparison.baselineExperimentId !== null,
  ).map((view) => optimizationWidget({ view, experimentId, ...comparison }));
