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
  /** How the objective distribution card draws the runs; histogram by default. */
  distribution?: "histogram" | "box";
};

// -- Question-first dashboards ---------------------------------------------------
//
// PROTOTYPE. A dashboard created from a question keeps what it varies and
// what it holds fixed, so its cards can name the varied thing and its header
// can list the fixed one. Nothing here starts a simulation: the cards draw
// generated results until the backend runs the candidates.

/**
 * What the dashboard was created to find out:
 * - `compare`: several candidate values of the levers, one scenario. "Which
 *   values should I choose?"
 * - `stress`: one candidate's values across several scenarios. "Do these
 *   values hold up when conditions change?"
 * - `report`: the full report of one optimisation experiment, optionally
 *   against a comparison experiment.
 * - `blank`: no question; the user adds widgets by hand.
 */
export type DashboardQuestion = "compare" | "stress" | "report" | "blank";

/** Where a candidate's lever values came from. */
export type DashboardCandidateSource =
  /** The values a past experiment run ran with. */
  | { kind: "experiment"; experimentId: string }
  /** A trial of a Search experiment's study (0-based). */
  | { kind: "trial"; experimentId: string; trial: number }
  /** The values a scenario of the net holds. */
  | { kind: "scenario"; scenarioId: string }
  /** Values typed in by hand. */
  | { kind: "typed" };

/** One set of lever values under test. */
export type DashboardCandidate = {
  id: string;
  name: string;
  source: DashboardCandidateSource;
  /** Lever identifier → value. */
  values: Record<string, number>;
};

/** A scenario of the net, by id; the name is kept for a scenario since deleted. */
export type DashboardScenarioRef = { id: string; name: string };

/** One scenario parameter the candidates set (a lever). */
export type DashboardLever = {
  identifier: string;
  name: string;
  integer: boolean;
};

/**
 * One scenario parameter the scenario sets (a condition). `compare`: the value
 * the fixed scenario holds. `stress`: null, each scenario sets its own.
 */
export type DashboardCondition = {
  identifier: string;
  name: string;
  value: number | null;
};

/** A stress test's optional sweep of one condition, to find where values stop holding. */
export type DashboardRange = {
  /** The scenario value swept, by its identifier. */
  identifier: string;
  name: string;
  from: number;
  to: number;
  steps: number;
};

export type DashboardRunSettings = {
  runCount: number | null;
  maxTime: number | null;
  dt: number | null;
  seed: number | null;
};

/** Keep each experiment as run, re-run the others to match one, or re-run all with given settings. */
export type DashboardRunAlignment =
  | { kind: "keep" }
  | { kind: "match"; experimentId: string }
  | { kind: "all"; settings: DashboardRunSettings };

export type DashboardObjective = {
  metricId: string;
  label: string;
  direction: "minimize" | "maximize";
};

export type DashboardConstraintRef = {
  id: string;
  name: string;
  /** Share of runs (0..1) that must hold for a candidate to pass. */
  passThreshold: number;
};

/** A stress test's perturbation: a parameter varied around the base experiment's value. */
export type DashboardPerturbation = {
  identifier: string;
  name: string;
  /** The distribution in statistical notation, for labels. */
  summary: string;
};

/** The question a dashboard answers, with what it varies and what it holds fixed. */
export type DashboardStudy = {
  question: Exclude<DashboardQuestion, "blank" | "report">;
  /** The scenario parameters the candidates set. */
  levers: DashboardLever[];
  /** The scenario parameters left to the scenario. */
  conditions: DashboardCondition[];
  /** `compare`: the one scenario every candidate runs in. `stress`: unused. */
  scenario: DashboardScenarioRef | null;
  /** `compare`: 2 to 5 candidates. `stress`: exactly 1. */
  candidates: DashboardCandidate[];
  /** `stress`: the scenarios the candidate runs in. `compare`: unused. */
  scenarios: DashboardScenarioRef[];
  /** `stress`: the swept condition, or null. */
  range: DashboardRange | null;
  /** `stress`: the parameters varied around the base experiment's values. */
  perturbations?: DashboardPerturbation[];
  alignment: DashboardRunAlignment;
  objective: DashboardObjective;
  metrics: { id: string; label: string }[];
  constraints: DashboardConstraintRef[];
  /** The net's title when the dashboard was created, shown as the fixed net version. */
  netTitle: string;
};

/** The cards a question-first dashboard starts with. */
export type DashboardStudyView =
  /** `compare`: the objective per candidate, bars with P10–P90, or 2 histograms. */
  | "objectiveByCandidate"
  /** `compare`: candidates × metrics and constraint pass rates; failing cells red. */
  | "resultsTable"
  /** `compare`: the lever values of each candidate. */
  | "valuesTable"
  /** One metric over time, one line per candidate (`compare`) or per scenario (`stress`). */
  | "metricTimeline"
  /** `compare`: the candidate that wins on the objective and passes every constraint. */
  | "bestCandidate"
  /** `compare`: one experiment's values, results and folded set-up, like the report's configuration cards. */
  | "candidateConfiguration"
  /** `stress`: scenarios × metrics and pass rates for the one candidate. */
  | "scenarioTable"
  /** `stress`: the objective per scenario. */
  | "objectiveByScenario"
  /** `stress`: pass rate against the swept condition, with the breaking point. */
  | "rangeChart";

export type DashboardStudyWidget = {
  view: DashboardStudyView;
  /** The metric a timeline, table column or bars read; null for the objective. */
  metricId: string | null;
  /** `objectiveByCandidate` with 2 candidates: draw the run histograms instead of bars. */
  histogram: boolean;
  /** `candidateConfiguration`: the candidate the card describes; null for the best. */
  candidateId?: string | null;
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
  /** Present on a question-first dashboard's card: the card draws this view from the dashboard's study. */
  study?: DashboardStudyWidget;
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
  /** The question the dashboard answers; absent on a blank dashboard and on dashboards stored before questions existed. */
  study?: DashboardStudy;
};

export type CreateDashboardInput = Pick<
  Dashboard,
  "name" | "description" | "experimentIds"
> & {
  /** Widgets the dashboard starts with (a template); none by default. */
  widgets?: readonly DashboardWidget[];
  study?: DashboardStudy;
};

/**
 * How the create panel starts when another view opens it: the question
 * card picked, candidates named by where they come from (the panel reads
 * their values), and scenarios by id.
 */
export type DashboardCreatePreset = {
  question: DashboardQuestion;
  candidates?: readonly DashboardCandidateSource[];
  /** `compare`: the fixed scenario. */
  scenarioId?: string | null;
  /** `stress`: the scenarios ticked. */
  scenarioIds?: readonly string[];
  /** Carried over from the dashboard this one follows on from. */
  objective?: DashboardObjective;
  constraints?: readonly DashboardConstraintRef[];
  metricIds?: readonly string[];
  /** The scenario parameters marked as levers. */
  leverIds?: readonly string[];
};

export type DashboardCreateRequest = {
  experimentIds: readonly string[];
  preset?: DashboardCreatePreset;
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
  pendingCreate: DashboardCreateRequest | null;
  requestCreateDashboard: (
    experimentIds: readonly string[],
    preset?: DashboardCreatePreset,
  ) => void;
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
