import { describe, expect, it, vi } from "vitest";

import {
  createReadableStore,
  DEFAULT_PETRINAUT_EXTENSIONS,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { sweepSelectionKey } from "../experiments/parameter-grid";
import { sweepCellObjective } from "../experiments/sweep-cell-objective";
import { prepareExperiment } from "./prepare-experiment";
import { runExperiment } from "./run-experiment";

import type {
  CreateExperimentOptions,
  ExperimentRecord,
  SweepVisitedCell,
} from "../experiments/context";
import type { OptimizationRecord } from "../optimizations/context";
import type { ExperimentHostDependencies } from "./run-experiment";
import type {
  MonteCarloUserDefinedMetricFrame,
  SDCPN,
} from "@hashintel/petrinaut-core";
import type { PetrinautExperimentRequest } from "@hashintel/petrinaut-core/experiments";

const scenarioEntityId = toPetrinautId("scenario");
const metricEntityId = toPetrinautId("metric");

const makeDefinition = (): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  scenarios: [
    {
      id: scenarioEntityId,
      name: "Scenario",
      scenarioParameters: [
        {
          id: "scenario-parameter-rate",
          name: "rate",
          type: "real",
          default: 0.5,
        },
        {
          id: "scenario-parameter-count",
          name: "count",
          type: "integer",
          default: 3,
        },
        {
          id: "scenario-parameter-enabled",
          name: "enabled",
          type: "boolean",
          default: 0,
        },
      ],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    },
  ],
  metrics: [{ id: metricEntityId, name: "Metric", code: "return 1;" }],
});

const makeRequest = (optimize = false): PetrinautExperimentRequest => ({
  name: "Requested experiment",
  scenarioId: scenarioEntityId,
  scenarioParameterValues: {
    count: { mode: "fixed", value: 7 },
    ...(optimize ? { rate: { mode: "range" as const, min: 0, max: 1 } } : {}),
  },
  runCount: 25,
  seed: 1,
  dt: 1,
  maxTime: 10,
  metricIds: [metricEntityId],
  execution: optimize
    ? {
        mode: "optimize",
        objectiveMetricId: metricEntityId,
        direction: "maximize",
        steps: 2,
        runsPerStep: 4,
      }
    : { mode: "simulate" },
});

const makeRecord = (optimize = false): ExperimentRecord => ({
  id: "experiment",
  name: "Requested experiment",
  createdAt: 0,
  scenarioId: scenarioEntityId,
  scenarioName: "Scenario",
  scenario: makeDefinition().scenarios![0]!,
  scenarioParameterValues: {},
  constraints: [],
  constraintPolicy: null,
  runCount: 25,
  seed: 1,
  clock: "time",
  dt: 1,
  maxTime: 10,
  status: optimize ? "idle" : "running",
  error: null,
  metricSpecs: [],
  computeBackend: "cpu",
  computeBackendFallbackReason: null,
  simulatorLabel: null,
  startedAt: 0,
  finishedAt: null,
  progress: {
    activeRuns: 25,
    advancedRuns: 0,
    allFinished: false,
    completedRuns: 0,
    erroredRuns: 0,
    frameNumber: 0,
    runCount: 25,
    time: 0,
  },
  metricFrames: [],
  latestMetricFramesById: {},
  sweepBatches: [],
  parameterAxes: optimize
    ? [{ identifier: "rate", min: 0, max: 1, integer: false, stepCount: 50 }]
    : [],
  sweep: optimize
    ? {
        selection: { rate: { from: 0, to: 50 } },
        selectionKey: "initial",
        runsCompleted: 0,
        runsSampled: 0,
        runTarget: null,
        computing: false,
        visited: [],
      }
    : null,
});

const makeStudy = (): OptimizationRecord => ({
  id: "optimization",
  input: prepareExperiment(makeRequest(true), makeDefinition(), "Net")
    .optimization!,
  createdAt: 0,
  origin: { kind: "sweep", experimentId: "experiment" },
  status: "running",
  error: null,
  runId: "run",
  lastSeq: 0,
  requestedTrials: 2,
  completedTrials: 0,
  prunedTrials: 0,
  failedTrials: 0,
  trials: [],
  best: null,
  importance: null,
});

const createHarness = (optimize = false) => {
  const experiments = createReadableStore<readonly ExperimentRecord[]>([]);
  const optimizations = createReadableStore<readonly OptimizationRecord[]>([]);
  const record = makeRecord(optimize);
  const study = makeStudy();
  const refinement = Promise.withResolvers<SweepVisitedCell | null>();
  let released = false;
  let createOptions: CreateExperimentOptions | undefined;
  const actions: ExperimentHostDependencies["actions"] = {
    createExperiment: vi.fn<
      ExperimentHostDependencies["actions"]["createExperiment"]
    >(async (_input, options) => {
      createOptions = options;
      void options?.ownership?.finished.then(() => {
        released = true;
      });
      experiments.set([record]);
      return record;
    }),
    createOptimization: vi.fn(async () => {
      optimizations.set([study]);
      return study.id;
    }),
    cancelExperiment: vi.fn(() => {
      refinement.resolve(null);
    }),
    cancelOptimization: vi.fn(),
    navigateSweep: vi.fn(() => refinement.promise),
  };
  const dependencies: ExperimentHostDependencies = {
    definition: makeDefinition(),
    extensions: DEFAULT_PETRINAUT_EXTENSIONS,
    title: "Net",
    validate: vi.fn(async () => {}),
    experiments,
    optimizations,
    optimizationUnavailableReason: null,
    actions,
  };
  return {
    dependencies,
    experiments,
    optimizations,
    actions,
    record,
    study,
    refinement,
    get released() {
      return released;
    },
    get createOptions() {
      return createOptions;
    },
  };
};

const completeSearch = (harness: ReturnType<typeof createHarness>) => {
  harness.optimizations.set([
    {
      ...harness.study,
      status: "complete",
      completedTrials: 2,
      best: { trial: 1, parameters: { rate: 0.251 }, objective: 7 },
    },
  ]);
};

/** The best point `completeSearch` reports, as the sweep selects it. */
const bestPoint = { rate: { from: 13, to: 13 } };

/**
 * The record as the sweep publishes it once `cell` is selected and nothing
 * computes.
 */
const settledAt = (
  harness: ReturnType<typeof createHarness>,
  cell: SweepVisitedCell,
  patch: Partial<ExperimentRecord> = {},
): ExperimentRecord => ({
  ...harness.record,
  status: "idle",
  sweep: {
    selection: bestPoint,
    selectionKey: sweepSelectionKey(harness.record.parameterAxes, bestPoint),
    runsCompleted: cell.runsCompleted,
    runsSampled: cell.runsCompleted,
    runTarget: null,
    computing: false,
    visited: [cell],
  },
  ...patch,
});

/** Lets every queued promise continuation and timer of this turn run. */
const settleTurn = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("runExperiment", () => {
  it("uses the sweep's rounded integer bounds for optimization", () => {
    const request = makeRequest(true);
    request.scenarioParameterValues = {
      count: { mode: "range", min: 1.2, max: 7.8 },
      enabled: { mode: "fixed", value: true },
    };
    const { optimization } = prepareExperiment(
      request,
      makeDefinition(),
      "Net",
    );
    expect(optimization?.scenario.parameterBindings).toMatchObject({
      count: {
        kind: "optimize",
        domain: { kind: "integer", minimum: 1, maximum: 8, step: 1 },
      },
      enabled: { kind: "fixed", value: true },
      rate: { kind: "fixed", value: 0.5 },
    });
  });

  it("coalesces progress outside store publication and ignores unchanged values", async () => {
    const harness = createHarness();
    const onProgress = vi.fn();
    const pending = runExperiment(harness.dependencies, makeRequest(), {
      onProgress,
    });
    await vi.waitFor(() => expect(onProgress).toHaveBeenCalledOnce());
    onProgress.mockClear();

    for (const completedRuns of [1, 2, 3]) {
      harness.experiments.set([
        {
          ...harness.record,
          progress: { ...harness.record.progress!, completedRuns },
        },
      ]);
    }
    expect(onProgress).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ phase: "running", runsCompleted: 3 }),
    );

    harness.experiments.set([...harness.experiments.get()]);
    await Promise.resolve();
    expect(onProgress).toHaveBeenCalledOnce();

    harness.experiments.set([{ ...harness.record, status: "complete" }]);
    await pending;
    const callsAtCompletion = onProgress.mock.calls.length;
    harness.experiments.set([harness.record]);
    await Promise.resolve();
    expect(onProgress).toHaveBeenCalledTimes(callsAtCompletion);
  });

  it("publishes optimization phase changes even when no runs have completed", async () => {
    const harness = createHarness(true);
    const onProgress = vi.fn();
    const pending = runExperiment(harness.dependencies, makeRequest(true), {
      onProgress,
    });
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: "optimizing", runsCompleted: 0 }),
    );
    completeSearch(harness);
    await vi.waitFor(() =>
      expect(harness.actions.navigateSweep).toHaveBeenCalledOnce(),
    );
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: "refining", runsCompleted: 0 }),
    );
    harness.refinement.resolve(null);
    await pending;
  });

  it("captures the final distribution mean and releases its controls after completion", async () => {
    const harness = createHarness();
    const onProgress = vi.fn();
    const pending = runExperiment(harness.dependencies, makeRequest(), {
      onProgress,
    });
    await vi.waitFor(() =>
      expect(harness.actions.createExperiment).toHaveBeenCalledOnce(),
    );
    expect(harness.released).toBe(false);
    const frame: MonteCarloUserDefinedMetricFrame = {
      metricId: metricEntityId,
      label: "Metric",
      outputType: "distribution",
      frameNumber: 10,
      time: 10,
      bins: [
        [1, 5],
        [6, 20],
      ],
      value: null,
      frameValue: null,
      timeValue: null,
      runSampleCount: 25,
      timeSampleCount: 25,
    };
    harness.experiments.set([
      {
        ...harness.record,
        status: "complete",
        progress: {
          ...harness.record.progress!,
          activeRuns: 0,
          completedRuns: 25,
          allFinished: true,
        },
        metricFrames: [frame],
      },
    ]);
    const result = await pending;
    frame.bins = [[100, 25]];
    expect(result).toMatchObject({
      status: "complete",
      experimentId: "experiment",
      runsCompleted: 25,
      metrics: [{ id: metricEntityId, value: 5 }],
    });
    expect(harness.released).toBe(true);
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ experimentId: "experiment", phase: "running" }),
    );
  });

  it("keeps the validated snapshot and fixed parameters while the editor changes", async () => {
    const harness = createHarness(true);
    const validation = Promise.withResolvers<void>();
    harness.dependencies.validate = vi.fn(() => validation.promise);
    const pending = runExperiment(harness.dependencies, makeRequest(true));
    harness.dependencies.definition.scenarios![0]!.scenarioParameters[1]!.default = 99;
    harness.dependencies.definition.metrics![0]!.code = "return 99;";
    validation.resolve();
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    expect(harness.createOptions?.definition?.metrics?.[0]?.code).toBe(
      "return 1;",
    );
    const [optimizationInput, options] =
      vi.mocked(harness.actions.createOptimization).mock.calls[0] ?? [];
    expect(optimizationInput).toMatchObject({
      scenario: {
        parameterBindings: {
          count: { kind: "fixed", value: 7 },
          enabled: { kind: "fixed", value: false },
        },
      },
      execution: { seedsPerTrial: 4 },
    });
    expect(options).toMatchObject({
      sweep: { refineOnSettle: false },
    });
    harness.createOptions?.ownership?.cancel();
    expect((await pending).status).toBe("cancelled");
  });

  it("waits for the refined distribution and returns its mean at the quantized point", async () => {
    const harness = createHarness(true);
    const pending = runExperiment(harness.dependencies, makeRequest(true));
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    completeSearch(harness);
    await vi.waitFor(() =>
      expect(harness.actions.navigateSweep).toHaveBeenCalledOnce(),
    );
    expect(settled).toBe(false);
    expect(harness.released).toBe(false);
    const refinedFrame: MonteCarloUserDefinedMetricFrame = {
      metricId: metricEntityId,
      label: "Metric",
      outputType: "distribution",
      frameNumber: 10,
      time: 10,
      bins: [
        [4, 5],
        [9, 20],
      ],
      value: null,
      frameValue: null,
      timeValue: null,
      runSampleCount: 25,
      timeSampleCount: 25,
    };
    const cell: SweepVisitedCell = {
      position: { rate: 13 },
      runsCompleted: 25,
      means: {
        [metricEntityId]: sweepCellObjective([refinedFrame], metricEntityId)!,
      },
      sampleCounts: { [metricEntityId]: 25 },
    };
    harness.experiments.set([
      settledAt(harness, cell, { metricFrames: [refinedFrame] }),
    ]);
    harness.refinement.resolve(cell);
    expect(harness.experiments.get()[0]?.metricFrames).toEqual([refinedFrame]);
    expect(await pending).toMatchObject({
      status: "complete",
      runsCompleted: 25,
      metrics: [{ id: metricEntityId, value: 8 }],
      optimization: {
        parameters: { rate: 0.26, count: 7, enabled: false },
        objectiveValue: 8,
        stepsCompleted: 2,
      },
    });
    expect(harness.released).toBe(true);
  });

  it("returns only once the experiment publishes the best point's settled record", async () => {
    const harness = createHarness(true);
    const pending = runExperiment(harness.dependencies, makeRequest(true));
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    completeSearch(harness);
    await vi.waitFor(() =>
      expect(harness.actions.navigateSweep).toHaveBeenCalledOnce(),
    );
    const cell: SweepVisitedCell = {
      position: { rate: 13 },
      runsCompleted: 25,
      means: { [metricEntityId]: 8 },
      sampleCounts: { [metricEntityId]: 25 },
    };
    // The sweep resolves the point before its record says so: the store
    // still holds the last trial's point.
    harness.refinement.resolve(cell);
    await settleTurn();
    expect(settled).toBe(false);
    expect(harness.released).toBe(false);

    // The best point as a search trial left it: idle, at the trial's runs.
    harness.experiments.set([
      settledAt(harness, cell, {
        sweep: {
          ...settledAt(harness, cell).sweep!,
          runsCompleted: 4,
          runsSampled: 4,
        },
      }),
    ]);
    await settleTurn();
    expect(settled).toBe(false);

    // The best point, still computing its last runs.
    harness.experiments.set([
      settledAt(harness, cell, {
        status: "running",
        sweep: {
          ...settledAt(harness, cell).sweep!,
          runsCompleted: 20,
          runTarget: 25,
          computing: true,
        },
      }),
    ]);
    await settleTurn();
    expect(settled).toBe(false);

    harness.experiments.set([settledAt(harness, cell)]);
    expect(await pending).toMatchObject({
      status: "complete",
      runsCompleted: 25,
      metrics: [{ id: metricEntityId, value: 8 }],
      optimization: { objectiveValue: 8 },
    });
    expect(harness.released).toBe(true);
  });

  it("returns the error the record reaches at the best point, not a failed trial's", async () => {
    const harness = createHarness(true);
    const pending = runExperiment(harness.dependencies, makeRequest(true));
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    completeSearch(harness);
    await vi.waitFor(() =>
      expect(harness.actions.navigateSweep).toHaveBeenCalledOnce(),
    );
    const cell: SweepVisitedCell = {
      position: { rate: 13 },
      runsCompleted: 25,
      means: { [metricEntityId]: 8 },
      sampleCounts: { [metricEntityId]: 25 },
    };
    harness.refinement.resolve(cell);
    await settleTurn();
    // With an optimizer that carries on past a failed trial, that trial's
    // error stays on the record until the best point's record replaces it.
    harness.experiments.set([
      { ...harness.record, status: "error", error: "A trial's runs failed" },
    ]);
    await settleTurn();
    expect(harness.released).toBe(false);

    harness.experiments.set([
      settledAt(harness, cell, {
        status: "error",
        error: "The worker stopped",
        sweep: { ...settledAt(harness, cell).sweep!, computing: true },
      }),
    ]);
    expect(await pending).toMatchObject({
      status: "error",
      message: "The worker stopped",
      metrics: [],
    });
  });

  it("cancels both the optimizer and final refinement without returning success", async () => {
    const harness = createHarness(true);
    const controller = new AbortController();
    const pending = runExperiment(harness.dependencies, makeRequest(true), {
      signal: controller.signal,
    });
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    completeSearch(harness);
    await vi.waitFor(() =>
      expect(harness.actions.navigateSweep).toHaveBeenCalledOnce(),
    );
    controller.abort();
    expect(await pending).toMatchObject({ status: "cancelled", metrics: [] });
    expect(harness.actions.cancelOptimization).toHaveBeenCalledWith(
      "optimization",
    );
    expect(harness.actions.cancelExperiment).toHaveBeenCalledWith("experiment");
    expect(harness.released).toBe(true);
  });

  it("does not create an experiment after snapshot validation fails", async () => {
    const harness = createHarness();
    harness.dependencies.validate = vi.fn(async () => {
      throw new Error("Transition lambda must return a number");
    });
    expect(
      await runExperiment(harness.dependencies, makeRequest()),
    ).toMatchObject({
      status: "error",
      experimentId: null,
      message: "Transition lambda must return a number",
    });
    expect(harness.actions.createExperiment).not.toHaveBeenCalled();
  });

  it("does not create an experiment when optimization is unavailable", async () => {
    const harness = createHarness(true);
    Object.assign(harness.dependencies, {
      optimizationUnavailableReason: "Optimization is unavailable",
    });
    harness.actions.createOptimization = vi.fn(async () => {
      throw new Error("Optimization is unavailable");
    });

    expect(
      await runExperiment(harness.dependencies, makeRequest(true)),
    ).toMatchObject({
      status: "error",
      experimentId: null,
      message: "Optimization is unavailable",
    });
    expect(harness.actions.createExperiment).not.toHaveBeenCalled();
    expect(harness.actions.createOptimization).not.toHaveBeenCalled();
  });

  it("returns the metric compile error when no optimization trial produces a value", async () => {
    const harness = createHarness(true);
    const pending = runExperiment(harness.dependencies, makeRequest(true));
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    harness.createOptions?.ownership?.onError?.(
      'Metric "Metric" did not compile: Cannot find name "missingValue"',
    );
    harness.optimizations.set([
      { ...harness.study, status: "complete", prunedTrials: 2 },
    ]);
    expect(await pending).toMatchObject({
      status: "error",
      message:
        'Metric "Metric" did not compile: Cannot find name "missingValue"',
    });
  });

  it("returns a final refinement error before React has published the failed record", async () => {
    const harness = createHarness(true);
    const pending = runExperiment(harness.dependencies, makeRequest(true));
    await vi.waitFor(() =>
      expect(harness.actions.createOptimization).toHaveBeenCalledOnce(),
    );
    completeSearch(harness);
    await vi.waitFor(() =>
      expect(harness.actions.navigateSweep).toHaveBeenCalledOnce(),
    );
    harness.createOptions?.ownership?.onError?.("1 of 17 runs failed");
    harness.refinement.resolve(null);
    expect(await pending).toMatchObject({
      status: "error",
      message: "1 of 17 runs failed",
      metrics: [],
    });
  });

  it("settles cancellation while validation is still pending", async () => {
    const harness = createHarness();
    const controller = new AbortController();
    const validation = Promise.withResolvers<void>();
    harness.dependencies.validate = () => validation.promise;
    const pending = runExperiment(harness.dependencies, makeRequest(), {
      signal: controller.signal,
    });
    controller.abort();
    expect(await pending).toMatchObject({
      status: "cancelled",
      experimentId: null,
    });
    validation.resolve();
    expect(harness.actions.createExperiment).not.toHaveBeenCalled();
  });

  it.each<Partial<PetrinautExperimentRequest>>([
    { scenarioId: "missing" },
    { metricIds: ["missing"] },
    {
      scenarioParameterValues: {
        missing: { mode: "fixed" as const, value: 1 },
      },
    },
    {
      scenarioParameterValues: {
        count: { mode: "fixed" as const, value: 1.5 },
      },
    },
    {
      scenarioParameterValues: {
        enabled: { mode: "fixed" as const, value: 1 },
      },
    },
  ])("rejects invalid references and typed parameters: %j", async (patch) => {
    const harness = createHarness();
    expect(
      (
        await runExperiment(harness.dependencies, {
          ...makeRequest(),
          ...patch,
        })
      ).status,
    ).toBe("error");
    expect(harness.actions.createExperiment).not.toHaveBeenCalled();
  });
});
