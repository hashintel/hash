import { createContext } from "react";

import { WEBGPU_FIXED_STEP_SIMULATOR_ID } from "@hashintel/petrinaut-core";

import type { SimulatorSelection } from "../simulators/context";
import type {
  ExperimentParameterAxis,
  ExperimentParameterInput,
  SweepSelection,
} from "./parameter-grid";
import type {
  SweepBatchStatus,
  SweepNavigateOptions,
  SweepVisitedCell,
} from "./sweep-session";

export type {
  SweepBatchStatus,
  SweepNavigateOptions,
  SweepVisitedCell,
} from "./sweep-session";
import type {
  AdHocScenarioState,
  Constraint,
  MonteCarloExperiment,
  MonteCarloExpressionMetricSpec,
  MonteCarloMetricSpec,
  MonteCarloUserDefinedMetricFrame,
  MonteCarloWorkerProgress,
  RunClock,
  Scenario,
  SDCPN,
  PetrinautExtensionSettings,
} from "@hashintel/petrinaut-core";
import type { PetrinautOptimizationConstraintPolicy } from "@hashintel/petrinaut-core/optimization";

export type ExperimentStatus =
  | "initializing"
  | "running"
  /**
   * A sweep whose selected combination is saturated: nothing is computing,
   * but moving the navigator starts computing again. Never terminal.
   */
  | "idle"
  | "complete"
  | "error"
  | "cancelled";

/**
 * Metric spec as authored by the experiment form. Expression metrics are
 * provided without a compiled `artifact` — the experiments provider compiles
 * them through the HIR (in the language worker) before starting the run.
 */
export type ExperimentMetricSpecInput =
  | Exclude<MonteCarloMetricSpec, MonteCarloExpressionMetricSpec>
  | (Omit<MonteCarloExpressionMetricSpec, "artifact"> & {
      /** The metric of the net this measures. Absent for code written for the experiment. */
      readonly modelMetricId?: string;
    });

/** What an experiment's runs were computed on: worker threads, or the GPU. */
export type ExperimentComputeBackend = "cpu" | "webgpu";

/**
 * Which of the two compute paths the backend that ran is: the graphics
 * card, or worker threads.
 */
export const computeBackendOf = (backendId: string): ExperimentComputeBackend =>
  backendId === WEBGPU_FIXED_STEP_SIMULATOR_ID ? "webgpu" : "cpu";

export type CreateExperimentInput = {
  name: string;
  scenarioId: string | null;
  /**
   * Fixed value or sweep range per scenario parameter.
   *
   * Any `range` entry turns the experiment into a parameter sweep: the ranges
   * define a grid, and only the navigator's selected combination computes.
   */
  scenarioParameterValues: Record<string, ExperimentParameterInput>;
  /**
   * With no scenario selected, an ad-hoc definition compiles through a
   * scenario generated at experiment start and never persisted. Ignored when
   * `scenarioId` is set.
   */
  adHocScenario?: AdHocScenarioState | null;
  /**
   * Whether the definition's Sweep selections become sweep axes: each
   * selected value turns into a generated scenario parameter swept over its
   * bounds. Off, the definition runs at its fixed values and any selection
   * left in it is ignored, as the form no longer shows one.
   */
  adHocSweeps?: boolean;
  /** Number of runs per parameter combination. */
  runCount: number;
  seed: number;
  /**
   * Spacing of the samples, in simulated seconds. A simulator that samples
   * at its time step does so whatever is asked here, and the record's `dt`
   * says what it was. Without `simulator`, the time step itself.
   */
  dt: number;
  maxTime: number;
  metricSpecs: readonly ExperimentMetricSpecInput[];
  /**
   * The simulator that computes the runs, with the parameter values the
   * form holds for it. One that steps at a fixed time step and cannot take
   * the net falls back to the default simulator at the same step, and the
   * record says so. Any other refusal fails the experiment with its reason.
   *
   * Left out, `computeBackend` chooses one, stepping at `dt`.
   */
  simulator?: SimulatorSelection;
  /**
   * Chooses the simulator when none is named: the WebGPU fixed-step one for
   * `webgpu`, otherwise the default. `ExperimentRecord.computeBackend`
   * records which of the two actually ran.
   */
  computeBackend?: ExperimentComputeBackend;
  /**
   * Lowered constraints a study started from this sweep enforces: a
   * parameter constraint prunes a suggested point before it computes, a
   * state constraint runs as a 0/1 indicator metric on every batch.
   */
  constraints?: readonly Constraint[];
  /** Share of runs a state constraint may fail per step; omitted at alpha 0.05. */
  constraintPolicy?: PetrinautOptimizationConstraintPolicy;
};

export type CreateExperimentOptions = {
  definition?: SDCPN;
  extensions?: PetrinautExtensionSettings;
  ownership?: {
    signal: AbortSignal;
    finished: Promise<void>;
    cancel: () => void;
    onError?: (message: string) => void;
  };
};

export type ExperimentRecord = {
  id: string;
  /** The model snapshot used by the runs and any optimization started later. */
  definition?: SDCPN;
  /** Compute controls are held until a host request captures its result. */
  requestActive?: boolean;
  name: string;
  createdAt: number;
  scenarioId: string | null;
  scenarioName: string | null;
  runCount: number;
  seed: number;
  /**
   * What the experiment's positions count: simulated seconds, or the steps
   * of an untimed net. `dt` and `maxTime` are in its unit.
   */
  clock: RunClock;
  dt: number;
  maxTime: number;
  status: ExperimentStatus;
  error: string | null;
  metricSpecs: readonly ExperimentMetricSpecInput[];
  /**
   * Backend that actually ran this experiment.
   *
   * Recorded because the two are not numerically interchangeable — the GPU
   * backend uses a different random generator, so the same seed gives different
   * (statistically equivalent) trajectories.
   */
  computeBackend: ExperimentComputeBackend;
  /**
   * Why the simulator or backend asked for was not used, when another one
   * ran in its place.
   */
  computeBackendFallbackReason: string | null;
  /**
   * The simulator that computed the runs, as the picker names it. Null until
   * one is chosen.
   */
  simulatorLabel: string | null;
  /**
   * When stepping began — i.e. when the engine handle was started, after user
   * code compiled and the workers (or the GPU device and shader) were ready.
   *
   * Deliberately later than `createdAt`: setup cost differs between backends,
   * so including it would make the two look different for reasons that have
   * nothing to do with how fast they simulate. `null` until stepping starts,
   * which is also the case for an experiment that fails during setup.
   */
  startedAt: number | null;
  /**
   * When the experiment reached a terminal status, whether that was completion,
   * an error or cancellation. `null` while it is still active.
   */
  finishedAt: number | null;
  progress: MonteCarloWorkerProgress | null;
  /**
   * For a sweep: the *selected combination's* frames (finished batches merged
   * with the in-flight batch). For a plain experiment: the whole run's frames.
   */
  metricFrames: readonly MonteCarloUserDefinedMetricFrame[];
  latestMetricFramesById: Readonly<
    Record<string, MonteCarloUserDefinedMetricFrame>
  >;
  /**
   * The swept parameters' discrete values; empty for a plain experiment.
   * Order matches the scenario's parameter order and is the navigator's row
   * order.
   */
  parameterAxes: readonly ExperimentParameterAxis[];
  /** Live sweep state; null for a plain experiment. */
  sweep: ExperimentSweepState | null;
  /**
   * The ladder rungs the sweep session is computing right now. Empty for a
   * plain experiment and whenever nothing computes.
   */
  sweepBatches: readonly SweepBatchStatus[];
  /**
   * The scenario parameters' values as parsed at creation (swept ones at
   * their fixed-form value). A study's manifest fixes the non-swept ones
   * here and judges parameter constraints against them. Empty for ad-hoc.
   */
  scenarioParameterValues: Readonly<Record<string, number>>;
  constraints: readonly Constraint[];
  constraintPolicy: PetrinautOptimizationConstraintPolicy | null;
  /**
   * The scenario the runs compile from, as it was at creation: the saved
   * scenario's snapshot, or the generated ad-hoc scenario (one parameter per
   * interval toggle). A study of this
   * sweep binds its parameters. Null when the experiment runs the net's own
   * marking.
   */
  scenario: Scenario | null;
};

/** Navigator-facing state of a sweep experiment. */
export type ExperimentSweepState = {
  /** Inclusive position range per swept parameter identifier. */
  selection: SweepSelection;
  /** The selection's key: one string per distinct selection, for consumers keying on it. */
  selectionKey: string;
  /** Finished runs for the selection. */
  runsCompleted: number;
  /** Runs contributing to the shown frames, including the in-flight batch. */
  runsSampled: number;
  /** Ladder target the in-flight batch climbs to; null when saturated. */
  runTarget: number | null;
  computing: boolean;
  /**
   * Every point computed so far, first visit first, with its per-metric
   * values: what the Surface draws. A new array only when a batch folds.
   */
  visited: readonly SweepVisitedCell[];
};

/** Whether a status is one an experiment can never leave. */
export function isTerminalExperimentStatus(status: ExperimentStatus): boolean {
  return status === "complete" || status === "error" || status === "cancelled";
}

export function isExperimentActive(experiment: ExperimentRecord): boolean {
  // "idle" is deliberately not active: an idle sweep computes nothing, so it
  // neither blocks closing the window nor keeps elapsed-time tickers running.
  // A host request is the exception: it owns an idle sweep while an optimizer
  // is choosing the next point, and remains active until that request settles.
  return (
    experiment.requestActive === true ||
    experiment.status === "initializing" ||
    experiment.status === "running"
  );
}

/**
 * Wall-clock milliseconds the experiment has been stepping: up to `now` while it
 * is still running, and up to the moment it finished once it is not.
 *
 * `null` when stepping never began, so callers can distinguish "no time yet"
 * from "zero time" — an experiment that failed while compiling has no runtime to
 * report, rather than a runtime of 0.
 */
export function getExperimentElapsedMs(
  experiment: Pick<ExperimentRecord, "startedAt" | "finishedAt">,
  now: number,
): number | null {
  if (experiment.startedAt === null) {
    return null;
  }

  return Math.max(0, (experiment.finishedAt ?? now) - experiment.startedAt);
}

/** An experiment something else started, handed over to be listed. */
type AdoptExperimentInput = {
  name: string;
  /** The experiment, started by its previous owner. */
  handle: MonteCarloExperiment;
  /** The model snapshot its runs compute. */
  definition: SDCPN;
  scenarioId: string | null;
  scenarioName: string | null;
  runCount: number;
  seed: number;
  /** What its positions count: simulated seconds, or steps. */
  clock: RunClock;
  /** The spacing of its samples, in simulated seconds or steps. */
  dt: number;
  maxTime: number;
  metricSpecs: readonly ExperimentMetricSpecInput[];
  computeBackend: ExperimentComputeBackend;
  /** The simulator that computes it, as the picker names it. */
  simulatorLabel?: string;
};

export type ExperimentsContextValue = {
  experiments: readonly ExperimentRecord[];
  selectedExperimentId: string | null;
  selectedExperiment: ExperimentRecord | null;
  setSelectedExperimentId: (experimentId: string | null) => void;
  /**
   * Creates the experiment and starts its compute; resolves with the record
   * once a sweep's session is registered (or a plain run's backend selection
   * has begun). Selects nothing: the caller decides what opens, and when.
   */
  createExperiment: (
    input: CreateExperimentInput,
    options?: CreateExperimentOptions,
  ) => Promise<ExperimentRecord>;
  /**
   * Lists an experiment that is already computing, or has finished, and
   * takes over its handle: from here on it is cancelled, removed and
   * disposed like one this provider created.
   */
  adoptExperiment: (input: AdoptExperimentInput) => ExperimentRecord;
  cancelExperiment: (experimentId: string) => void;
  removeExperiment: (experimentId: string) => void;
  /** Moves a sweep's navigator; compute follows the selection up to the run count. */
  setSweepSelection: (experimentId: string, selection: SweepSelection) => void;
  /**
   * Moves a sweep's navigator and resolves once the selection has the runs
   * asked for (the cap, or the run count without one) with the finished
   * runs' per-metric values: the optimizer's way to evaluate a point.
   * Resolves null when another move superseded it or the sweep was
   * disposed; rejects when a batch of the point fails or the sweep is gone.
   */
  navigateSweep: (
    experimentId: string,
    selection: SweepSelection,
    options?: SweepNavigateOptions,
  ) => Promise<SweepVisitedCell | null>;
};

const DEFAULT_CONTEXT_VALUE: ExperimentsContextValue = {
  experiments: [],
  selectedExperimentId: null,
  selectedExperiment: null,
  setSelectedExperimentId: () => {},
  createExperiment: () =>
    Promise.reject(
      new Error("createExperiment was called outside an ExperimentsProvider"),
    ),
  adoptExperiment: () => {
    throw new Error(
      "adoptExperiment was called outside an ExperimentsProvider",
    );
  },
  cancelExperiment: () => {},
  removeExperiment: () => {},
  setSweepSelection: () => {},
  navigateSweep: () => Promise.resolve(null),
};

export const ExperimentsContext = createContext<ExperimentsContextValue>(
  DEFAULT_CONTEXT_VALUE,
);

/**
 * The stable action callbacks alone. Streaming experiments patch the full
 * context on every publish; a consumer that only dispatches actions (the
 * editor view opening a drawer, say) subscribes here instead and never
 * re-renders with the stream.
 */
export type ExperimentsActionsValue = Pick<
  ExperimentsContextValue,
  | "setSelectedExperimentId"
  | "createExperiment"
  | "adoptExperiment"
  | "cancelExperiment"
  | "removeExperiment"
  | "setSweepSelection"
  | "navigateSweep"
>;

export const ExperimentsActionsContext = createContext<ExperimentsActionsValue>(
  DEFAULT_CONTEXT_VALUE,
);
