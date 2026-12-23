/**
 * Presents a GPU run as a `MonteCarloExperiment`, so callers need no branch.
 *
 * The provider subscribes to `status`/`progress`/`metrics`/`events` and does not
 * care which backend produced them. Keeping that contract identical is what lets
 * the GPU path be a setting rather than a parallel UI.
 *
 * Supportability that can be decided statically — eligibility, HIR lowering,
 * shader generation, a marking against declared capacities — is resolved
 * *before* the handle exists: `create...` returns a reason instead of a handle
 * when the net cannot run, so the caller can still fall back. What only a run
 * can tell — the slab a derived-capacity place needs, a metric's window — is
 * calibrated as the first phase of `start()`, so the probe's chunks stream to
 * the charts like every other attempt's instead of arriving en bloc once the
 * handle exists. A probe that concedes ends the run with its reason.
 */
import { resolveNetParameterValues } from "../document/parameter-values";
import {
  appendMetricFrames,
  createEmptyMetricsState,
  createEventStream,
  createReadableStore,
} from "../simulation/monte-carlo/runtime/experiment-stores";
import { getMaxFrameNumber } from "../simulation/monte-carlo/time";
import { requestGpuExperimentBackend } from "./backend";
import { encodeInitialTokenWords } from "./compile-net-shader";
import { placeCountCeiling } from "./eligibility";
import { gpuBackendSetupKey } from "./gpu-backend-cache";
import { rememberCalibration } from "./gpu-experiment-handle/calibration";
import { createFrameMerger } from "./gpu-experiment-handle/frame-merge";
import { metricFailure } from "./gpu-experiment-handle/metric-failure";
import { deriveRunParameters } from "./gpu-experiment-handle/run-parameters";
import {
  needsProbe,
  runCalibratedExperiment,
} from "./gpu-experiment-handle/run-phase";
import { shareCalibration } from "./gpu-experiment-handle/shared-calibration";
import { toGpuMetricFrames, toGpuMetricSpecs } from "./gpu-metric-frames";
import { anyEscapes, calibrationKey } from "./metric-windows";
import { GPU_PREVIEW_RUNS, runGpuExperiment } from "./runner";

import type { AbortSignalLike } from "../environment/environment";
import type { ExperimentRunPlan } from "../experiments/experiment-request";
import type { PetrinautExtensionSettings } from "../extensions/extensions";
import type { HirArtifacts } from "../hir-runtime";
import type { InitialMarking } from "../simulation/api";
import type { MonteCarloMetricSpec } from "../simulation/monte-carlo/metrics";
import type {
  MonteCarloExperiment,
  MonteCarloExperimentEvent,
  MonteCarloExperimentState,
} from "../simulation/monte-carlo/runtime/experiment";
import type { MonteCarloWorkerProgress } from "../simulation/monte-carlo/worker/messages";
import type { SDCPN } from "../types/sdcpn";
import type { GpuOdeMethod, ShaderStepping } from "./compile-net-shader";
import type { GpuBackendCache } from "./gpu-backend-cache";
import type {
  CalibrationSession,
  ExecuteAttempt,
} from "./gpu-experiment-handle/calibration";
import type { MetricWindow, MetricWindowInput } from "./metric-windows";

export type CreateGpuMonteCarloExperimentConfig = {
  sdcpn: SDCPN;
  /** Compiled artifacts for this net, carrying the HIR the shader is built from. */
  hirArtifacts: HirArtifacts;
  extensions?: PetrinautExtensionSettings;
  initialMarking: InitialMarking;
  parameterValues: Record<string, string>;
  seed: number;
  dt: number;
  maxTime: number;
  runCount: number;
  metricSpecs: readonly MonteCarloMetricSpec[];
  /**
   * Per-run numeric parameter values for a sweep over parameter ranges, in
   * one run-major array converted straight into the shader's per-run buffer.
   */
  runPlan?: ExperimentRunPlan;
  /**
   * Reuses one device + compiled shader (and its learned calibration)
   * across batches whose setup key matches — see `gpu-backend-cache`. The
   * host that lives as long as the session owns the cache; without one,
   * every batch builds and destroys its own backend.
   */
  backendCache?: GpuBackendCache;
  /** Defaults to RK4 — see `backend.ts` for why that is not Euler. */
  odeMethod?: GpuOdeMethod;
  /**
   * How a run advances, in place of a step of `dt` per frame. With a
   * stepping, `dt` is the sample period only.
   */
  stepping?: ShaderStepping;
  /** Caps runs per tile below the device's limit. For tests and benchmarks. */
  maxRunsPerTile?: number;
  /**
   * Abandons creation: checked once the backend is acquired, when creation
   * throws an `AbortError`, which the selection walk rethrows rather than
   * treating as a refusal that sends the experiment to the CPU. A handle
   * already created stops at its next chunk instead.
   */
  signal?: AbortSignalLike;
  /**
   * Called with problems only detectable once the run has finished — a
   * histogram whose edge bins clamped samples. The `warnings` returned at
   * creation are assembled before the run and cannot carry these.
   */
  onWarning?: (warning: string) => void;
};

export type CreateGpuMonteCarloExperimentResult =
  | {
      supported: true;
      handle: MonteCarloExperiment;
      /** Adapter description, for recording which device ran the experiment. */
      deviceInfo: string;
      /** Notes that did not prevent the run, surfaced to the user. */
      warnings: string[];
    }
  | {
      supported: false;
      reason: string;
      /**
       * Which gate refused, so a caller can classify without parsing `reason`.
       * `metrics-unsupported` is the one the backend cannot see, because the
       * metric gate runs before the backend is asked.
       */
      cause:
        | "no-device"
        | "net-unsupported"
        | "shader-generation"
        | "metrics-unsupported";
    };

/** Progress with no runs advanced yet. */
const initialProgress = (runCount: number): MonteCarloWorkerProgress => ({
  activeRuns: runCount,
  advancedRuns: 0,
  allFinished: false,
  completedRuns: 0,
  erroredRuns: 0,
  frameNumber: 0,
  runCount,
  time: 0,
});

/** The cancellation the selection walk rethrows rather than treating as a refusal. */
const abortError = (): Error => {
  const error = new Error(
    "The experiment was cancelled while the GPU backend was being prepared.",
  );
  error.name = "AbortError";
  return error;
};

/** A place's initial token count: a plain count, or a typed marking's length. */
const initialCount = (marking: InitialMarking[string] | undefined): number =>
  typeof marking === "number"
    ? marking
    : Array.isArray(marking)
      ? marking.length
      : 0;

/**
 * Prepares a GPU-backed experiment, or explains why it is not possible.
 */
export async function createGpuMonteCarloExperiment(
  config: CreateGpuMonteCarloExperimentConfig,
): Promise<CreateGpuMonteCarloExperimentResult> {
  const gpuMetrics = toGpuMetricSpecs(config.metricSpecs, {
    sdcpn: config.sdcpn,
    extensions: config.extensions,
    parameterValues: resolveNetParameterValues(
      config.sdcpn.parameters,
      config.parameterValues,
      config.extensions?.parameters ?? true,
    ),
  });
  if (!gpuMetrics.ok) {
    return {
      supported: false,
      cause: "metrics-unsupported",
      reason: gpuMetrics.reason,
    };
  }
  const metricIds = gpuMetrics.metrics.map((metric) => metric.id);

  const derived = deriveRunParameters(config.runPlan, config.runCount);
  if (!derived.ok) {
    return {
      supported: false,
      cause: "net-unsupported",
      reason: derived.reason,
    };
  }
  const { runParameters } = derived;

  const buildBackend = () =>
    requestGpuExperimentBackend({
      sdcpn: config.sdcpn,
      hirArtifacts: config.hirArtifacts,
      extensions: config.extensions,
      parameterValues: config.parameterValues,
      dt: config.dt,
      metrics: gpuMetrics.metrics,
      odeMethod: config.odeMethod ?? "rk4",
      ...(config.stepping === undefined ? {} : { stepping: config.stepping }),
      initialMarking: config.initialMarking,
      runParameters: runParameters.ids,
    });
  const backend = config.backendCache
    ? await config.backendCache.acquire(
        gpuBackendSetupKey({
          sdcpn: config.sdcpn,
          extensions: config.extensions,
          artifactFingerprint: config.hirArtifacts.fingerprint,
          parameterValues: config.parameterValues,
          runParameterIds: runParameters.ids,
          metricIds,
          dt: config.dt,
          odeMethod: config.odeMethod ?? "rk4",
          stepping: config.stepping?.id ?? "fixed",
          initialMarking: config.initialMarking,
        }),
        buildBackend,
      )
    : await buildBackend();
  if (!backend.supported) {
    return {
      supported: false,
      cause: backend.cause,
      reason: backend.reason,
    };
  }
  // Ends this batch's lease. Setup failures evict — an unsupported setup
  // must not be handed to the next batch — and without a cache both paths
  // reduce to destroying the batch's own device.
  const releaseBackend = (options?: { evict?: boolean }) => {
    if (config.backendCache) {
      config.backendCache.release(backend, options);
    } else {
      backend.handle.device.destroy();
    }
  };
  const creationAborted = (): boolean => config.signal?.aborted ?? false;
  if (creationAborted()) {
    releaseBackend();
    throw abortError();
  }

  // The CPU's rounding: snap within an epsilon of a whole step, else ceil
  // (`monte-carlo/time.ts`), so both backends step the same frame count.
  const frameLimit = Math.max(1, getMaxFrameNumber(config.maxTime, config.dt));
  // A stepped run stops at the end time itself, which the last sample time
  // passes when the end falls between two samples, as a run the CPU drives
  // does. A run on the grid takes its whole last step.
  const endTime =
    config.stepping === undefined ? Number.POSITIVE_INFINITY : config.maxTime;
  const status = createReadableStore<MonteCarloExperimentState>("Initializing");
  const progress = createReadableStore<MonteCarloWorkerProgress | null>(null);
  const metrics = createReadableStore(createEmptyMetricsState());
  const events = createEventStream<MonteCarloExperimentEvent>();

  let disposed = false;
  // Read through a function where control flow crosses awaits, so the
  // narrowing-based lint cannot claim the flag is constant.
  const isDisposed = (): boolean => disposed;
  let running = false;
  let aborted = false;
  // A minimal `AbortSignalLike`: the runner only reads `aborted`, and building
  // a real AbortController would pull a DOM global into this package. The
  // creation signal folds in so an abandoned run stops at its next chunk.
  const signal = {
    get aborted() {
      return aborted || creationAborted();
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const placeCounts = backend.profile.places.map((place) =>
    initialCount(config.initialMarking[place.id]),
  );

  progress.set(initialProgress(config.runCount));
  status.set("Ready");

  const finish = (outcome: "complete" | "cancelled") => {
    running = false;
    const finalProgress = progress.get() ?? initialProgress(config.runCount);
    if (outcome === "complete") {
      status.set("Complete");
      events.emit({ type: "complete", progress: finalProgress });
    } else {
      status.set("Cancelled");
      events.emit({ type: "cancelled", progress: finalProgress });
    }
  };

  const fail = (message: string) => {
    running = false;
    status.set("Error");
    events.emit({ type: "error", message, itemId: null });
  };

  // A lost device turns every later GPU call into a silent no-op, so without
  // this watcher a loss mid-run could surface as a truncated "Complete".
  // `dispose()` also triggers it, via `destroy()` — that is the one intentional
  // loss, filtered by the `disposed` flag. Either way the device is dead for
  // every later batch, so it leaves the cache; the lease still ends through
  // `dispose()`.
  void backend.handle.device.lost.then((info) => {
    config.backendCache?.invalidate(backend);
    if (!disposed) {
      fail(`GPU device lost: ${info.message || info.reason}`);
    }
  });

  // A marking larger than a typed place's declared capacity has nowhere to
  // go: the slots are sized from the capacity, and writing past them would
  // corrupt the neighbouring place's tokens or the next run's header. The
  // CPU engine grows its buffers dynamically, so the net still runs there.
  // (Derived probe slabs start at four times the marking, so only declared
  // capacities can trip this.)
  for (const [placeIndex, place] of backend.profile.places.entries()) {
    const count = placeCounts[placeIndex]!;
    if (place.capacity > 0 && count > place.capacity) {
      releaseBackend({ evict: true });
      return {
        supported: false,
        cause: "net-unsupported",
        reason: `Place \`${place.name}\` starts with ${count} tokens but declares a capacity of ${place.capacity}; the GPU backend sizes its buffers from the capacity, so the initial marking must fit. Raise the capacity or run on the CPU.`,
      };
    }
  }

  const placeTokenWords = backend.profile.places.map((place) =>
    encodeInitialTokenWords(place, config.initialMarking[place.id]),
  );

  const placeIndexById = new Map(
    backend.profile.places.map((place, index) => [place.id, index]),
  );
  const frameMerger = createFrameMerger();

  // What window planning knows per metric: whether its samples are whole
  // numbers, and a hard ceiling when a sampled place declares one (a ceiling
  // makes the window exact by construction — no calibration needed). A
  // derived probe slab is not a ceiling: its counts calibrate empirically.
  const windowInputs: MetricWindowInput[] = gpuMetrics.metrics.map((metric) => {
    const place =
      metric.sample.kind === "placeCount"
        ? backend.profile.places[
            placeIndexById.get(metric.sample.placeId) ?? -1
          ]
        : undefined;
    return {
      integer: metric.integer,
      ceiling:
        place === undefined || place.capacitySource === "derived"
          ? null
          : placeCountCeiling(place),
    };
  });

  // The shader in force and its derived slabs: the capacity probe and
  // overflow growth swap them by recompiling. Windows are uniforms and need
  // no recompile.
  const session: CalibrationSession = {
    backend,
    shader: backend.shader,
    capacities: new Map(backend.derivedCapacities),
  };

  // What earlier batches on this backend learned about this marking: reuse
  // it instead of re-probing — a sweep instantiates a batch per ladder rung,
  // and re-running the probes per batch was the largest pre-first-frame
  // cost. A calibration that does not cover this batch's dynamics heals
  // through the same overflow/escape re-runs as a fresh one.
  const batchCalibrationKey = calibrationKey({
    placeCounts,
    placeTokenWords,
    metricIds,
  });
  const adoptCalibration = (): MetricWindow[] | null => {
    const cached = backend.calibration.get(batchCalibrationKey);
    if (cached === undefined) {
      return null;
    }
    session.shader = cached.shader;
    for (const [placeId, capacity] of cached.capacities) {
      session.capacities.set(placeId, capacity);
    }
    return [...cached.windows];
  };
  const storeCalibration = (windows: readonly MetricWindow[]) => {
    if (metricIds.length === 0 && session.capacities.size === 0) {
      return;
    }
    rememberCalibration(
      backend.calibration,
      batchCalibrationKey,
      session,
      windows,
    );
  };

  const executeAttempt: ExecuteAttempt = ({
    shader,
    runCount: attemptRunCount,
    windows,
    preview,
    probe,
  }) =>
    runGpuExperiment(backend.handle, shader, {
      runCount: attemptRunCount,
      frameLimit,
      ...(config.stepping === undefined ? {} : { endTime }),
      framesPerDispatch: backend.framesPerDispatch,
      seed: config.seed,
      initial: { placeCounts, placeTokenWords },
      metricWindows: windows,
      previewRuns: preview && metricIds.length > 0 ? GPU_PREVIEW_RUNS : null,
      ...(config.maxRunsPerTile === undefined
        ? {}
        : { maxRunsPerTile: config.maxRunsPerTile }),
      onFrames: (chunkFrames) => {
        if (disposed) {
          return;
        }
        metrics.set(
          frameMerger.ingest(
            metrics.get(),
            toGpuMetricFrames(
              chunkFrames,
              config.metricSpecs,
              config.dt,
              endTime,
            ),
          ),
        );
      },
      // A probe runs a prefix of the runs; per-run draws are laid out by
      // absolute run index, so the matching prefix of the value buffer is
      // exactly the probe runs' draws.
      ...(runParameters.values === undefined
        ? {}
        : {
            runParameterValues: runParameters.values.subarray(
              0,
              attemptRunCount * runParameters.ids.length,
            ),
          }),
      signal,
      onChunk: ({ framesDone, runsCompleted, runsInTile }) => {
        // A probe's runs are a prefix the full attempt runs again, so
        // reporting them would show progress that then falls back to zero.
        if (disposed || probe) {
          return;
        }
        // Overall position, monotone across tiles: finished tiles count as
        // full passes, the running tile as its frame fraction. A single-tile
        // experiment reduces to `framesDone` exactly.
        const overallFrames = Math.round(
          ((runsCompleted + runsInTile * (framesDone / frameLimit)) /
            config.runCount) *
            frameLimit,
        );
        progress.set({
          activeRuns: config.runCount - runsCompleted,
          advancedRuns: runsCompleted + runsInTile,
          allFinished: false,
          completedRuns: runsCompleted,
          erroredRuns: 0,
          frameNumber: overallFrames,
          runCount: config.runCount,
          time: Math.min(overallFrames * config.dt, endTime),
        });
      },
    });

  /** A non-finite metric sample the probe halted runs on, reported as the full run would. */
  const metricFailureIn = (
    metricErrors: readonly number[],
    runCount: number,
  ): string | null =>
    metricFailure({
      metricIds,
      metricSpecs: config.metricSpecs,
      metricErrors,
      runCount,
    });

  const run = async () => {
    // The probes run here, after `start()`, so their chunks stream like
    // every other attempt's: the first picture a batch shows is the probe's,
    // overwritten progressively as the full attempt lands. A batch that
    // starts while another on this marking still probes waits for that
    // calibration rather than probing too; one that needs no probe has
    // nothing to wait for and runs at once. A probe that stores nothing
    // (failed, cancelled) wakes every waiter at once, so each re-reads the
    // map after waiting: the first to wake claims, the rest wait on it.
    let calibratedWindows = adoptCalibration();
    let settle = () => {};
    while (calibratedWindows === null && needsProbe(session, windowInputs)) {
      const share = shareCalibration(backend.calibrating, batchCalibrationKey);
      if (share.inFlight === undefined) {
        settle = share.claim();
        break;
      }
      await share.inFlight;
      if (isDisposed()) {
        return;
      }
      calibratedWindows = adoptCalibration();
    }
    const calibrated = await runCalibratedExperiment({
      session,
      calibratedWindows,
      windowInputs,
      placeCounts,
      runCount: config.runCount,
      execute: executeAttempt,
      stopped: () => isDisposed() || signal.aborted,
      remember: (windows) => {
        storeCalibration(windows);
        settle();
      },
      metricFailure: metricFailureIn,
    }).finally(settle);

    if (isDisposed()) {
      return;
    }
    if (calibrated.kind === "stopped") {
      finish("cancelled");
      return;
    }
    if (calibrated.kind === "failed") {
      fail(calibrated.reason);
      return;
    }
    const { result } = calibrated;
    // The CPU evaluator throws on the first non-finite value and the
    // experiment errors; the device halts the run instead, so the same
    // failure is reported once the attempt returns — ahead of an overflow
    // the same attempt may carry, since the CPU would fail on the same sample.
    const runFailure = result.cancelled
      ? null
      : metricFailureIn(result.metricErrors, config.runCount);
    if (runFailure !== null) {
      fail(runFailure);
      return;
    }
    if (result.stuckRuns > 0 && !result.cancelled) {
      // The CPU throws on the same run, naming the transition.
      fail(
        `${result.stuckRuns} of ${config.runCount} runs kept firing without time advancing: an immediate transition that never disables.`,
      );
      return;
    }
    if (result.overflowRuns > 0 && !result.cancelled) {
      fail(
        "Token counts kept outgrowing their derived capacities even after growth; run this experiment on the CPU, which sizes its buffers dynamically.",
      );
      return;
    }
    if (!result.cancelled) {
      // The batch's final calibration — grown slabs, replanned windows — is
      // the best knowledge for the next batch on this marking.
      storeCalibration(calibrated.windows);
      if (anyEscapes(result.metricRanges)) {
        // Unreachable when the recalibrated re-run executed (same seeds, same
        // trajectories, exact observed range); kept as the honest safety net.
        config.onWarning?.(
          "Some samples fell outside the histogram's calibrated range, so the distribution's edges are clamped.",
        );
      }
    }

    // Chunks already streamed most frames; the final decode is the
    // authoritative set (it trims trailing empty frames), so it replaces
    // rather than appends.
    metrics.set(
      appendMetricFrames(
        createEmptyMetricsState(),
        toGpuMetricFrames(
          result.frames,
          config.metricSpecs,
          config.dt,
          endTime,
        ),
      ),
    );
    progress.set({
      activeRuns: 0,
      advancedRuns: config.runCount,
      allFinished: !result.cancelled,
      completedRuns: result.completedRuns,
      erroredRuns: 0,
      frameNumber: frameLimit,
      runCount: config.runCount,
      time: Math.min(frameLimit * config.dt, endTime),
    });

    finish(result.cancelled ? "cancelled" : "complete");
  };

  const handle: MonteCarloExperiment = {
    status,
    progress,
    metrics,
    events,
    start() {
      if (disposed || running) {
        return;
      }
      running = true;
      status.set("Running");
      void run().catch((error: unknown) => {
        if (disposed) {
          return;
        }
        fail(
          error instanceof Error
            ? error.message
            : "Unknown error during GPU computation",
        );
      });
    },
    cancel() {
      if (disposed || !running) {
        return;
      }
      aborted = true;
      // The in-flight chunk still completes; `run` reports the cancellation once
      // the runner returns, so status is not set optimistically here.
    },
    dispose() {
      if (disposed) {
        return;
      }
      aborted = true;
      disposed = true;
      running = false;
      releaseBackend();
    },
  };

  return {
    supported: true,
    handle,
    deviceInfo: backend.handle.info,
    warnings: backend.warnings,
  };
}
