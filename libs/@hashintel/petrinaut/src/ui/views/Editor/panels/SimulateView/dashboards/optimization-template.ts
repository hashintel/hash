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
  objectiveDistribution: "Objective distribution: Baseline vs best trial",
  parameterImportance: "Sensitivity analysis: parameter importance",
  objectiveSurface: "Objective surface",
  constraintMarginSurface: "Constraint margin surface",
};

export const OPTIMIZATION_VIEW_ORDER: readonly DashboardOptimizationView[] = [
  "bestConfiguration",
  "objectiveDistribution",
  "parameterImportance",
  "objectiveSurface",
  "constraintMarginSurface",
];

/** Grid rows (of the dashboard's 150 px rows) a view needs. */
export const optimizationViewRows = (view: DashboardOptimizationView): number =>
  view === "objectiveSurface" || view === "constraintMarginSurface" ? 3 : 2;

/** Half the row for the two side-by-side charts, the full row otherwise. */
const optimizationViewSpan = (view: DashboardOptimizationView): 1 | 2 =>
  view === "objectiveDistribution" || view === "parameterImportance" ? 1 : 2;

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
  span: optimizationViewSpan(optimization.view),
});

export const optimizationTemplateWidgets = (
  experimentId: string,
  baselineExperimentId: string | null,
): DashboardWidget[] =>
  OPTIMIZATION_VIEW_ORDER.map((view) =>
    optimizationWidget({ view, experimentId, baselineExperimentId }),
  );
