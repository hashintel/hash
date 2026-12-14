import { v4 as generateUuid } from "uuid";

import { inlineEnumTypes } from "../document/enum-types";
import { resolveNetParameterValues } from "../document/parameter-values";
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  sanitizeSDCPNForExtensions,
} from "../extensions/extensions";
import { compileHirArtifacts } from "../hir";
import { readTokenRecord } from "../tokens/token-layout";
import { getOwn } from "../validation/record-keys";
import { createRunConstraintMonitors } from "./constraint-monitor";
import { buildSimulation } from "./engine/build-simulation";
import { computeNextFrame } from "./engine/compute-next-frame";
import { createHirMetricEvaluator } from "./frames/hir-metric";
import { readEngineFrame } from "./frames/internal-frame";
import { createMonteCarloFrameReader } from "./monte-carlo/frame-reader";
import {
  ADAPTIVE_SIMULATOR_ID,
  DEFAULT_SOLVER_TOLERANCE,
} from "./steppers/adaptive-stepper";
import { createRunStepper } from "./steppers/steppers";

import type { DefaultParameterValues } from "../document/parameter-values";
import type { PetrinautExtensionSettings } from "../extensions/extensions";
import type { HirArtifacts } from "../hir-runtime";
import type { Color, Metric, Place, SDCPN, TokenRecord } from "../types/sdcpn";
import type {
  InitialMarking,
  SimulationFrameReader,
  SimulationFrameState,
} from "./api";
import type { ConstraintRunResults } from "./constraint-results";
import type { SimulationCompletionReason } from "./engine/compute-next-frame";
import type { EngineFrame, EngineFrameLayout } from "./frames/internal-frame";
import type { StepperSelection } from "./steppers/steppers";

export type PetrinautRunCompletionReason =
  | SimulationCompletionReason
  | "maxSteps";

export type PetrinautCompiledModelParameterMetadata = {
  id: string;
  /** What code reads the parameter by. */
  name: string;
  title?: string;
  type: "real" | "integer" | "boolean";
  defaultValue: string;
  valueRange: null;
};

export type PetrinautCompiledModelPlaceMetadata = {
  id: string;
  name: string;
  index: number;
  color: {
    id: string;
    name: string;
    elements: {
      id: string;
      name: string;
      type: Color["elements"][number]["type"];
      valueRange: null;
    }[];
  } | null;
};

export type PetrinautCompiledModelMetricMetadata = {
  id: string;
  name: string;
  description?: string;
  optimizationObjective: null;
};

export type PetrinautCompiledModelMetadata = {
  parameters: PetrinautCompiledModelParameterMetadata[];
  places: PetrinautCompiledModelPlaceMetadata[];
  metrics: PetrinautCompiledModelMetricMetadata[];
};

type PetrinautRunOptions = {
  initialMarking?: InitialMarking;
  parameterValues?: Record<string, string>;
  seed?: number;
  dt?: number;
  /** Metric ids or names to evaluate on the final frame. */
  metrics?: readonly string[];
};

export type PetrinautRunConfig = PetrinautRunOptions &
  (
    | {
        /** Number of simulation steps to execute. Stops before `maxTime` if lower. */
        maxSteps: number;
        maxTime?: number | null;
      }
    | {
        maxTime: number;
        /** Number of simulation steps to execute. Stops before `maxTime` if lower. */
        maxSteps?: number;
      }
  );

export type PetrinautRunResult = {
  seed: number;
  status: "complete";
  completionReason: PetrinautRunCompletionReason;
  frameCount: number;
  finalTime: number;
  finalPlaceTokenCounts: Record<string, number>;
  metrics: Record<string, number>;
};

/** One run of a simulator, from the initial marking to the time it stops at. */
export type PetrinautSimulationConfig = Omit<PetrinautRunOptions, "dt"> & {
  /**
   * Simulation time the run stops at, where it does not deadlock first. For
   * an untimed net, the step it stops at. A fixed-step simulator stops at
   * the end of a step: where `maxTime` is no whole number of steps, that is
   * the first step past it. `finalTime` of the result says where the run
   * stopped, and the constraints are judged on the run up to there.
   */
  maxTime: number;
  /**
   * The simulator that steps the run, with its parameter values. Left out,
   * the run is stepped by JS adaptive at its default error bound.
   */
  simulator?: StepperSelection;
};

/**
 * What one run of a compiled model answers: how it ended, its last state as
 * token counts and metric values, and what it says of each constraint.
 */
export type PetrinautSimulationResult = {
  seed: number;
  completionReason: SimulationCompletionReason;
  finalTime: number;
  finalPlaceTokenCounts: Record<string, number>;
  metrics: Record<string, number>;
  /**
   * What the run says of each constraint of the net, by constraint name. A
   * constraint with no expression has no entry.
   */
  constraints: ConstraintRunResults;
};

export type PetrinautCompiledModel = {
  readonly metadata: PetrinautCompiledModelMetadata;
  /**
   * The sanitized SDCPN and its compiled HIR artifacts, as `run` uses them.
   *
   * Exposed so a caller can hand the same pair to `createMonteCarloExperiment`
   * (optimization replicates run as one experiment) without recompiling or
   * re-deriving the sanitization.
   */
  readonly sdcpn: SDCPN;
  readonly hirArtifacts: HirArtifacts;
  /**
   * Steps the net with the fixed-step engine, for a number of steps or up to
   * a time, and returns the state it ends in.
   */
  run(this: void, config: PetrinautRunConfig): PetrinautRunResult;
  /**
   * Runs the net once with a simulator, as a simulation in the editor does,
   * and returns the state it ends in with what the run says of each
   * constraint. The same simulator, parameter values and seed give the run
   * the editor plays.
   */
  simulate(
    this: void,
    config: PetrinautSimulationConfig,
  ): PetrinautSimulationResult;
};

export type CompilePetrinautModelConfig = {
  sdcpn: SDCPN;
  extensions?: PetrinautExtensionSettings;
  hirArtifacts?: HirArtifacts;
};

const MAX_SEED = 2_147_483_647;

function generateSeed(): number {
  const randomWord = Number.parseInt(generateUuid().slice(0, 8), 16);
  return (randomWord % MAX_SEED) + 1;
}

/** The seed of a run: the one given, once checked, or a generated one. */
const resolveSeed = (seed: number | undefined, subject: string): number => {
  const resolved = seed ?? generateSeed();
  if (!Number.isInteger(resolved) || resolved < 0 || resolved > MAX_SEED) {
    throw new Error(
      `${subject} seed must be an integer between 0 and ${MAX_SEED}`,
    );
  }
  return resolved;
};

/**
 * The simulator of a simulation that names none: JS adaptive at its default
 * error bound.
 */
const defaultSimulator: StepperSelection = {
  id: ADAPTIVE_SIMULATOR_ID,
  parameters: { tolerance: DEFAULT_SOLVER_TOLERANCE },
};

/** Throws where two metrics, or two constraints, share an id or a name. */
function validateIdentities(
  kind: "metric" | "constraint",
  items: readonly { id: string; name: string }[],
): void {
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) {
      throw new Error(`Model ${kind} ids must be unique: "${item.id}"`);
    }
    if (names.has(item.name)) {
      throw new Error(
        `Model ${kind} names must be unique because run results are keyed by name: "${item.name}"`,
      );
    }
    ids.add(item.id);
    names.add(item.name);
  }
}

function validateCompiledMetrics(sdcpn: SDCPN, artifacts: HirArtifacts): void {
  for (const metric of sdcpn.metrics ?? []) {
    if (!getOwn(artifacts.metrics, metric.id)) {
      throw new Error(
        `Metric "${metric.name}" has not been compiled. Check the model's metric diagnostics.`,
      );
    }
  }
}

function createMetadata(sdcpn: SDCPN): PetrinautCompiledModelMetadata {
  const colorsById = new Map(sdcpn.types.map((color) => [color.id, color]));

  return {
    parameters: sdcpn.parameters.map((parameter) => ({
      id: parameter.id,
      name: parameter.name,
      ...(parameter.title === undefined ? {} : { title: parameter.title }),
      type: parameter.type,
      defaultValue: parameter.defaultValue,
      valueRange: null,
    })),
    places: sdcpn.places.map((place, index) => {
      const color = place.colorId ? colorsById.get(place.colorId) : undefined;

      return {
        id: place.id,
        name: place.name,
        index,
        color: color
          ? {
              id: color.id,
              name: color.name,
              elements: color.elements.map((element) => ({
                id: element.id,
                name: element.name,
                type: element.type,
                valueRange: null,
              })),
            }
          : null,
      };
    }),
    metrics: (sdcpn.metrics ?? []).map((metric) => ({
      id: metric.id,
      name: metric.name,
      ...(metric.description !== undefined
        ? { description: metric.description }
        : {}),
      optimizationObjective: null,
    })),
  };
}

function findMetric(sdcpn: SDCPN, metricNameOrId: string): Metric {
  const metric = (sdcpn.metrics ?? []).find(
    (candidate) =>
      candidate.id === metricNameOrId || candidate.name === metricNameOrId,
  );
  if (!metric) {
    throw new Error(`Metric "${metricNameOrId}" does not exist in the model`);
  }

  return metric;
}

function createFrameReader(args: {
  layout: EngineFrameLayout;
  frame: EngineFrame;
  number: number;
  time: number;
  places: ReadonlyMap<string, Place>;
  stringPool: { get(id: number): string };
}): SimulationFrameReader {
  const { layout, frame, number, time, places, stringPool } = args;
  const frameView = readEngineFrame(layout, frame);

  return {
    number,
    time,
    getPlaceTokenCount(placeId) {
      return frameView.getPlaceState(placeId)?.count ?? 0;
    },
    getRawView() {
      return {
        ...frameView.tokenViews,
        placeCounts: frameView.placeCounts,
        placeOffsets: frameView.placeByteOffsets,
        placeIndexById: layout.placeIndexById,
        stringPool,
      };
    },
    getPlaceTokens(place) {
      const placeState = frameView.getPlaceState(place.id);
      const placeIndex = layout.placeIndexById.get(place.id);
      const tokenLayout =
        placeIndex === undefined ? null : layout.placeTokenLayouts[placeIndex];
      if (!placeState || !tokenLayout || placeState.count === 0) {
        return [];
      }

      const tokens: TokenRecord[] = [];
      for (let tokenIndex = 0; tokenIndex < placeState.count; tokenIndex++) {
        tokens.push(
          readTokenRecord(
            tokenLayout,
            frameView.tokenViews,
            placeState.byteOffset + tokenIndex * placeState.strideBytes,
            stringPool,
          ),
        );
      }

      return tokens;
    },
    getTransitionState(transitionId) {
      return frameView.getTransitionState(transitionId);
    },
    toFrameState() {
      const framePlaces: SimulationFrameState["places"] = {};
      for (const [placeId, placeData] of frameView.getPlaceEntries()) {
        if (!places.has(placeId)) {
          continue;
        }
        framePlaces[placeId] = { tokenCount: placeData.count };
      }

      return {
        number,
        places: framePlaces,
      };
    },
  };
}

type ResolvedMetric = {
  metric: Metric;
  evaluate: ReturnType<typeof createHirMetricEvaluator>;
};

function resolveMetrics(args: {
  sdcpn: SDCPN;
  artifacts: HirArtifacts;
  metricNamesOrIds: readonly string[];
  parameterValues: DefaultParameterValues;
}): ResolvedMetric[] {
  const { sdcpn, artifacts, metricNamesOrIds, parameterValues } = args;

  return metricNamesOrIds.map((metricNameOrId) => {
    const metric = findMetric(sdcpn, metricNameOrId);
    const artifact = getOwn(artifacts.metrics, metric.id);
    if (!artifact) {
      throw new Error(
        `Metric "${metric.name}" has not been compiled. Check the model's metric diagnostics.`,
      );
    }

    return {
      metric,
      evaluate: createHirMetricEvaluator({
        metricName: metric.name,
        artifact,
        places: sdcpn.places,
        parameterValues,
      }),
    };
  });
}

function evaluateMetrics(
  metrics: readonly ResolvedMetric[],
  frame: SimulationFrameReader,
): Record<string, number> {
  return Object.fromEntries(
    metrics.map(({ metric, evaluate }) => [metric.name, evaluate(frame)]),
  );
}

function timesAreEqual(left: number, right: number): boolean {
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  return Math.abs(left - right) <= Number.EPSILON * scale * 16;
}

/**
 * Compiles a Petrinaut model once and returns a reusable runner.
 *
 * The first implementation caches the SDCPN snapshot and HIR artifacts. Each
 * run still creates fresh per-run engine state, which keeps parameter values,
 * initial marking, string pool and seeded RNG isolated.
 */
export function compilePetrinautModel(
  config: CompilePetrinautModelConfig,
): PetrinautCompiledModel {
  const extensions = config.extensions ?? DEFAULT_PETRINAUT_EXTENSIONS;
  const sdcpn = inlineEnumTypes(
    sanitizeSDCPNForExtensions(config.sdcpn, extensions),
  );
  validateIdentities("metric", sdcpn.metrics ?? []);
  validateIdentities("constraint", sdcpn.constraints ?? []);
  const compiled = config.hirArtifacts
    ? { artifacts: config.hirArtifacts, failures: [] }
    : compileHirArtifacts(sdcpn, extensions);
  const { artifacts, failures } = compiled;

  if (failures.length > 0) {
    const details = failures
      .map((failure) => {
        const messages = failure.diagnostics
          .map((diagnostic) => diagnostic.message)
          .join("; ");
        return `${failure.itemType} ${failure.itemId}: ${messages}`;
      })
      .join("\n");
    throw new Error(`Model HIR compilation failed:\n${details}`);
  }

  validateCompiledMetrics(sdcpn, artifacts);

  // Instantiate the engine once before advertising readiness. This catches
  // invalid model references and stale supplied HIR artifacts at startup.
  buildSimulation({
    sdcpn,
    extensions,
    initialMarking: {},
    parameterValues: {},
    seed: 1,
    dt: 1,
    maxTime: 0,
    hirArtifacts: artifacts,
  });

  const metadata = createMetadata(sdcpn);

  /**
   * The artifacts a simulator runs on. A simulator reads the tree of an
   * equation to tell how the tokens of its place can be advanced, exactly
   * where the equation allows it. The artifacts the model exposes carry no
   * tree, as a caller posts them to workers, so those of a net with
   * equations are compiled with their trees at the first `simulate`.
   */
  let simulatorArtifacts: HirArtifacts | undefined;
  const artifactsOfSimulator = (): HirArtifacts => {
    simulatorArtifacts ??= Object.values(artifacts.dynamics).some(
      (equation) => equation.hir === undefined,
    )
      ? compileHirArtifacts(sdcpn, extensions, { includeHir: true }).artifacts
      : artifacts;
    return simulatorArtifacts;
  };

  /** The metrics a run is asked for, bound to the parameter values it runs with. */
  const metricsOf = (
    runOptions: Pick<PetrinautRunOptions, "metrics" | "parameterValues">,
  ): ResolvedMetric[] =>
    resolveMetrics({
      sdcpn,
      artifacts,
      metricNamesOrIds: runOptions.metrics ?? [],
      parameterValues: resolveNetParameterValues(
        sdcpn.parameters,
        runOptions.parameterValues ?? {},
        extensions.parameters,
      ),
    });

  /** The token count of each root place in a frame, by place id. */
  const placeTokenCounts = (
    frame: SimulationFrameReader,
  ): Record<string, number> =>
    Object.fromEntries(
      metadata.places.map((place) => [
        place.id,
        frame.getPlaceTokenCount(place.id),
      ]),
    );

  return {
    metadata,
    sdcpn,
    hirArtifacts: artifacts,
    run(runConfig) {
      const runtimeConfig: Partial<PetrinautRunOptions> & {
        maxTime?: number | null;
        maxSteps?: number;
      } = (runConfig as PetrinautRunConfig | undefined) ?? {};
      const seed = resolveSeed(runtimeConfig.seed, "Run config");
      const dt = runtimeConfig.dt ?? 1;
      const maxTime = runtimeConfig.maxTime ?? null;
      const maxSteps = runtimeConfig.maxSteps;
      if (maxTime === null && maxSteps === undefined) {
        throw new Error("Run config requires either maxTime or maxSteps");
      }
      if (maxTime !== null && (!Number.isFinite(maxTime) || maxTime < 0)) {
        throw new Error(
          "Run config maxTime must be a finite non-negative number or null",
        );
      }
      if (!Number.isFinite(dt) || dt <= 0) {
        throw new Error("Run config dt must be a finite positive number");
      }
      if (
        maxSteps !== undefined &&
        (!Number.isInteger(maxSteps) || maxSteps < 0)
      ) {
        throw new Error("Run config maxSteps must be a non-negative integer");
      }

      const metrics = metricsOf(runtimeConfig);

      let simulation = buildSimulation({
        sdcpn,
        extensions,
        initialMarking: runtimeConfig.initialMarking ?? {},
        parameterValues: runtimeConfig.parameterValues ?? {},
        seed,
        dt,
        maxTime,
        hirArtifacts: artifacts,
      });

      let completionReason: PetrinautRunCompletionReason | null =
        maxTime !== null && maxTime <= simulation.currentTime
          ? "maxTime"
          : null;
      let steps = 0;
      while (completionReason === null) {
        if (maxSteps !== undefined && steps >= maxSteps) {
          completionReason = "maxSteps";
          break;
        }

        if (maxTime !== null) {
          const remainingTime = maxTime - simulation.currentTime;
          if (
            remainingTime < 0 ||
            timesAreEqual(simulation.currentTime, maxTime)
          ) {
            simulation = { ...simulation, currentTime: maxTime };
            completionReason = "maxTime";
            break;
          }
          simulation = {
            ...simulation,
            dt: Math.min(dt, remainingTime),
          };
        }

        const result = computeNextFrame(simulation);
        const currentFrame =
          result.simulation.frames[result.simulation.currentFrameNumber];
        if (!currentFrame) {
          throw new Error("Simulation produced no current frame");
        }
        simulation = {
          ...result.simulation,
          dt,
          frames: [currentFrame],
          currentFrameNumber: 0,
        };
        completionReason = result.completionReason;
        if (
          maxTime !== null &&
          timesAreEqual(simulation.currentTime, maxTime)
        ) {
          simulation = { ...simulation, currentTime: maxTime };
          completionReason = "maxTime";
        }
        steps++;
      }

      const finalFrame = simulation.frames[0];
      if (!finalFrame) {
        throw new Error("Simulation produced no final frame");
      }

      const places = new Map(simulation.places);
      const finalFrameReader = createFrameReader({
        layout: simulation.frameLayout,
        frame: finalFrame,
        number: steps,
        time: simulation.currentTime,
        places,
        stringPool: simulation.stringPool,
      });

      return {
        seed,
        status: "complete",
        completionReason,
        frameCount: steps + 1,
        finalTime: simulation.currentTime,
        finalPlaceTokenCounts: placeTokenCounts(finalFrameReader),
        metrics: evaluateMetrics(metrics, finalFrameReader),
      };
    },
    simulate(simulationConfig) {
      const { maxTime } = simulationConfig;
      const seed = resolveSeed(simulationConfig.seed, "Simulation config");
      if (!Number.isFinite(maxTime) || maxTime < 0) {
        throw new Error(
          "Simulation config maxTime must be a finite non-negative number",
        );
      }
      const metrics = metricsOf(simulationConfig);

      const stepper = createRunStepper(
        simulationConfig.simulator ?? defaultSimulator,
        {
          sdcpn,
          extensions,
          hirArtifacts: artifactsOfSimulator(),
          initialMarking: simulationConfig.initialMarking ?? {},
          parameterValues: simulationConfig.parameterValues ?? {},
          seed,
          maxTime,
        },
      );
      const monitors = createRunConstraintMonitors({
        position: stepper,
        constraints: sdcpn.constraints,
        artifacts: artifacts.constraints,
        places: sdcpn.places,
      });

      // The loop of the event simulation worker, without the trace: advance,
      // let the monitors read the state the run stands at, stop at the end.
      let advances = 0;
      let completionReason: SimulationCompletionReason | null = null;
      while (completionReason === null) {
        const advance = stepper.advance();
        if (advance.error !== null) {
          throw new Error(advance.error);
        }
        advances += 1;
        monitors?.observe(advance.kind === "firing");
        completionReason = advance.completion;
      }
      monitors?.finish(completionReason);

      const judged = monitors?.read();
      const constraints: ConstraintRunResults = Object.fromEntries(
        (sdcpn.constraints ?? []).flatMap(({ id, name }) => {
          const result = getOwn(judged, id);
          return result ? [[name, result] as const] : [];
        }),
      );
      const finalFrame = createMonteCarloFrameReader(stepper.run, {
        number: advances,
        time: stepper.time,
      });

      return {
        seed,
        completionReason,
        finalTime: stepper.time,
        finalPlaceTokenCounts: placeTokenCounts(finalFrame),
        metrics: evaluateMetrics(metrics, finalFrame),
        constraints,
      };
    },
  };
}
