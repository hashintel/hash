/**
 * The Create Experiment form's simulator choice as plain data, and what it
 * resolves to against the simulators a host registers.
 */
import {
  DEFAULT_EXPERIMENT_SAMPLE_PERIOD,
  experimentSamplePeriod,
  type RunClock,
  type SimulatorRegistration,
  type StoredSimulatorParameters,
  WEBGPU_ADAPTIVE_SIMULATOR_ID,
  WEBGPU_FIXED_STEP_SIMULATOR_ID,
} from "@hashintel/petrinaut-core";

import {
  findSimulator,
  simulatorRefusal,
} from "../../../../../../../../react/simulators/context";
import { acceptsSimulatorParameter } from "../../../../../shared/simulator-parameters";

import type {
  SimulatorSelection,
  SimulatorsContextValue,
} from "../../../../../../../../react/simulators/context";
import type { GpuAvailability } from "./use-gpu-availability";

export type ExperimentSimulatorDraft = {
  /** The simulator picked, or null while the form stands on the default one. */
  readonly simulatorId: string | null;
  /** The values typed for each simulator, kept when another one is picked. */
  readonly parametersBySimulator: Readonly<
    Record<string, StoredSimulatorParameters>
  >;
  /**
   * The field's text for the spacing of the samples, read for a simulator
   * that has no time step to sample at.
   */
  readonly samplePeriod: string;
};

export const EMPTY_EXPERIMENT_SIMULATOR: ExperimentSimulatorDraft = {
  simulatorId: null,
  parametersBySimulator: {},
  samplePeriod: String(DEFAULT_EXPERIMENT_SAMPLE_PERIOD),
};

/** Why a simulator cannot be picked. */
type SimulatorRefusal = {
  readonly reason: string;
  /**
   * True while the verdict is still being worked out, so that a picker can
   * tell a slow answer from a negative one.
   */
  readonly pending: boolean;
};

/** Each simulator's refusal by id; null or absent when it can be picked. */
export type SimulatorRefusals = ReadonlyMap<string, SimulatorRefusal | null>;

/**
 * Why each simulator cannot run an experiment on this net. A GPU
 * simulator's verdict comes from the analysis of the net; the others are
 * known from their registrations. `gpuAdaptiveRefusal` is why the net is
 * outside what WebGPU adaptive takes, which is narrower than what the
 * analysis accepts; the analysis adds what only the net's compiled code
 * shows.
 *
 * A verdict is pending only while there is none to stand on. An analysis
 * that runs again after a refusal leaves the refusal standing until it
 * lands, so a refused simulator does not come back for the length of a
 * check each time the form changes.
 */
export const simulatorRefusalsFor = (
  registrations: readonly SimulatorRegistration[],
  gpu: GpuAvailability,
  gpuAdaptiveRefusal: string | null,
): SimulatorRefusals =>
  new Map(
    registrations.map((registration) => {
      const known = simulatorRefusal(registration, "stochastic");
      if (known !== null) {
        return [registration.id, { reason: known, pending: false }];
      }
      const adaptiveRefusal =
        registration.id === WEBGPU_ADAPTIVE_SIMULATOR_ID
          ? (gpuAdaptiveRefusal ?? gpu.adaptiveReason)
          : null;
      if (adaptiveRefusal !== null) {
        return [registration.id, { reason: adaptiveRefusal, pending: false }];
      }
      const onGpu =
        registration.id === WEBGPU_FIXED_STEP_SIMULATOR_ID ||
        registration.id === WEBGPU_ADAPTIVE_SIMULATOR_ID;
      return [
        registration.id,
        onGpu && !gpu.available
          ? {
              reason:
                gpu.reason ?? "Checking whether the net can run on the GPU",
              pending: gpu.pending && gpu.reason === null,
            }
          : null,
      ];
    }),
  );

export type ResolvedExperimentSimulator = {
  /** The simulator the experiment would run on; undefined when none can. */
  readonly registration: SimulatorRegistration | undefined;
  /** The values its fields show: the defaults under what was typed. */
  readonly parameters: StoredSimulatorParameters;
  /** What `createExperiment` takes; null when no simulator can run it. */
  readonly selection: SimulatorSelection | null;
  /**
   * What the experiment's positions count. On a clock of steps the
   * simulator's parameters are not used, and their fields do not show.
   */
  readonly clock: RunClock;
  /**
   * The spacing the experiment is held to: one step on a clock of steps,
   * else the simulator's time step when it samples at one. The Sample every
   * field shows only without it.
   */
  readonly timeStep: number | null;
  /** The spacing of the samples: the fixed one, or the field's value. */
  readonly samplePeriod: number;
  /**
   * Why the experiment cannot start yet, or null: the verdict on
   * `registration` is still being worked out, so whether it can run the
   * experiment is not known.
   */
  readonly waitingOn: string | null;
};

/**
 * The simulator a draft stands for. The picked one while it can be picked;
 * otherwise the default, so a net edited until the picked simulator refuses
 * it neither shows that simulator as chosen nor submits it. The default is
 * the one a Stochastic simulation starts on.
 *
 * A verdict still being worked out refuses nothing: the simulator stands,
 * and `waitingOn` says why the experiment cannot start on it yet. Falling
 * back in the meantime would start the experiment on a simulator the form
 * was not showing a moment earlier.
 *
 * `clock` is what the net's runs count: time unless the net is untimed.
 */
export const resolveExperimentSimulator = (
  draft: ExperimentSimulatorDraft,
  simulators: SimulatorsContextValue,
  refusals: SimulatorRefusals,
  clock: RunClock = "time",
): ResolvedExperimentSimulator => {
  const fallback = simulators.defaultSelections.stochastic;
  const refused = (simulatorId: string) => {
    const refusal = refusals.get(simulatorId);
    return refusal ? !refusal.pending : false;
  };
  const allowed = (simulatorId: string | null) =>
    simulatorId === null || refused(simulatorId)
      ? undefined
      : findSimulator(simulators.registrations, simulatorId);
  const registration =
    allowed(draft.simulatorId) ??
    allowed(fallback.simulatorId) ??
    simulators.registrations.find(({ id }) => !refusals.get(id));
  const verdict = registration ? refusals.get(registration.id) : undefined;

  const parameters: StoredSimulatorParameters = registration
    ? {
        ...(registration.id === fallback.simulatorId
          ? fallback.parameters
          : {}),
        ...draft.parametersBySimulator[registration.id],
      }
    : {};
  const timeStep = registration
    ? experimentSamplePeriod(clock, registration, parameters)
    : null;

  return {
    registration,
    parameters,
    selection: registration
      ? { simulatorId: registration.id, parameters }
      : null,
    clock,
    timeStep,
    samplePeriod: timeStep ?? Number(draft.samplePeriod),
    waitingOn: verdict?.pending ? verdict.reason : null,
  };
};

/**
 * The draft with one parameter of a simulator set, or the draft as it was
 * when the simulator's spec rejects the value.
 */
export const withSimulatorParameter = (
  draft: ExperimentSimulatorDraft,
  registration: SimulatorRegistration,
  current: StoredSimulatorParameters,
  key: string,
  value: number | boolean | string,
): ExperimentSimulatorDraft =>
  acceptsSimulatorParameter(registration.parameters, current, key, value)
    ? {
        ...draft,
        parametersBySimulator: {
          ...draft.parametersBySimulator,
          [registration.id]: { ...current, [key]: value },
        },
      }
    : draft;

/**
 * What stops the experiment from running on the resolved simulator, or
 * null: no simulator takes it, or its samples have no positive spacing.
 */
export const experimentSimulatorError = (
  resolved: ResolvedExperimentSimulator,
): string | null => {
  if (!resolved.registration) {
    return "No simulator can run this experiment";
  }
  return Number.isFinite(resolved.samplePeriod) && resolved.samplePeriod > 0
    ? null
    : "Sample every must be a positive number";
};
