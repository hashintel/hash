import { createContext } from "react";

export type DashboardWidgetKind =
  | "number"
  | "line"
  | "scatter"
  | "bar"
  | "histogram"
  | "heatmap";

/** How the runs of an experiment collapse into one value per frame. */
export type DashboardRunAggregation =
  | "mean"
  | "median"
  | "min"
  | "max"
  | "p10"
  | "p25"
  | "p75"
  | "p90";

/**
 * How a per-frame series collapses along time. In a series context (line,
 * scatter) every option other than `none` is applied "to date": the plotted
 * value at a frame is the aggregate of every frame up to it. In a scalar
 * context (number card, bar) the whole series reduces to one value.
 */
export type DashboardTimeAggregation =
  | "none"
  | "last"
  | "mean"
  | "min"
  | "max"
  | "sum";

export type DashboardSeriesSource =
  | { kind: "time" }
  | { kind: "metric"; experimentId: string; metricId: string };

export type DashboardAxis = {
  label: string;
  source: DashboardSeriesSource;
  aggregateRuns: DashboardRunAggregation;
  aggregateTime: DashboardTimeAggregation;
};

/**
 * One plotted series of a line or scatter chart: a metric on one experiment,
 * its aggregations, and how the legend names and colours it. The widget's
 * `x` axis is shared by every series; a metric x axis is re-pointed at each
 * series' own experiment.
 */
export type DashboardSeries = {
  id: string;
  /** Legend name; empty means "<metric> · <experiment>". */
  name: string;
  /** CSS colour. */
  color: string;
  source: DashboardSeriesSource;
  aggregateRuns: DashboardRunAggregation;
  aggregateTime: DashboardTimeAggregation;
};

/**
 * The views of the optimisation report template, each drawn from one
 * optimisation experiment's study (and, for the distribution, a baseline).
 */
export type DashboardOptimizationView =
  | "bestConfiguration"
  | "comparisonConfiguration"
  | "objectiveDistribution"
  | "parameterImportance"
  | "objectiveSurface"
  | "constraintMarginSurface";

export type DashboardOptimizationWidget = {
  view: DashboardOptimizationView;
  /** The experiment whose optimisation study the view reads. */
  experimentId: string;
  /** The comparison experiment: the objective distribution's other series and the comparison card's subject; null for none. */
  baselineExperimentId: string | null;
  /**
   * The comparison's trial when it is an optimisation experiment (0-based);
   * absent or null for its best trial, or for an experiment with no study.
   * The study's own other trials set `baselineExperimentId` to `experimentId`.
   */
  comparisonTrial?: number | null;
  /**
   * The comparison's metric read as the objective; absent or null for the
   * metric matching the study's objective by id or name.
   */
  comparisonMetricId?: string | null;
};

export type DashboardWidget = {
  id: string;
  kind: DashboardWidgetKind;
  /**
   * Present on an optimisation-report widget: the card draws this view and
   * ignores `kind`, the axes and the series (kept so the widget still fits
   * the grid and the stored shape).
   */
  optimization?: DashboardOptimizationWidget;
  title: string;
  x: DashboardAxis;
  /**
   * The value axis. Line and scatter charts use only its `label`; their
   * data comes from `series`. Every other kind plots this axis.
   */
  y: DashboardAxis;
  /** Line and scatter: the plotted series, in legend order. */
  series: DashboardSeries[];
  /** Histogram and heatmap: how many value bins. */
  binCount: number;
  /** Number card: decimals shown. */
  decimals: number;
  /** Number card: unit shown after the value. */
  unit: string;
  /**
   * No longer read: line and scatter charts list their series explicitly.
   * Kept so widgets stored before that change still parse.
   */
  compareExperiments: boolean;
  /** Grid columns the card spans. */
  span: 1 | 2;
};

export type Dashboard = {
  id: string;
  name: string;
  description: string;
  /** Experiments whose data the dashboard's widgets may plot. */
  experimentIds: string[];
  widgets: DashboardWidget[];
  createdAt: number;
};

export type CreateDashboardInput = Pick<
  Dashboard,
  "name" | "description" | "experimentIds"
> & {
  /** Widgets the dashboard starts with (a template); none by default. */
  widgets?: readonly DashboardWidget[];
};

export type DashboardsContextValue = {
  dashboards: readonly Dashboard[];
  /** The dashboard shown in the Dashboard view, or `null` for the list. */
  openDashboardId: string | null;
  setOpenDashboardId: (id: string | null) => void;
  /**
   * A request from elsewhere (the results panel's "Save and create
   * dashboard") to open the create panel with these experiments already
   * added; the Dashboard view consumes it on arrival.
   */
  pendingCreate: { experimentIds: readonly string[] } | null;
  requestCreateDashboard: (experimentIds: readonly string[]) => void;
  clearPendingCreate: () => void;
  createDashboard: (input: CreateDashboardInput) => string;
  updateDashboard: (
    id: string,
    patch: Partial<Omit<Dashboard, "id" | "createdAt">>,
  ) => void;
  deleteDashboard: (id: string) => void;
  addWidget: (dashboardId: string, widget: DashboardWidget) => void;
  updateWidget: (dashboardId: string, widget: DashboardWidget) => void;
  removeWidget: (dashboardId: string, widgetId: string) => void;
};

export const DashboardsContext = createContext<DashboardsContextValue>({
  dashboards: [],
  openDashboardId: null,
  setOpenDashboardId: () => {},
  pendingCreate: null,
  requestCreateDashboard: () => {},
  clearPendingCreate: () => {},
  createDashboard: () => "",
  updateDashboard: () => {},
  deleteDashboard: () => {},
  addWidget: () => {},
  updateWidget: () => {},
  removeWidget: () => {},
});
