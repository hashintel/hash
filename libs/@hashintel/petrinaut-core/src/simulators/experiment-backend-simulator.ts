import { runClockOf, STEP_SAMPLE_PERIOD } from "../extensions/net-class";

import type { ExperimentBackend } from "../experiments/experiment-backend";
import type { ExperimentRequest } from "../experiments/experiment-request";
import type { MonteCarloSimulatorSelection } from "../simulation/monte-carlo/run-driver";
import type {
  SimulatorParameterSpecs,
  SimulatorParameterValues,
} from "./parameters";
import type { Simulator } from "./simulator";

/** The sample period of a simulator that has no step of its own to sample at. */
export const DEFAULT_EXPERIMENT_SAMPLE_PERIOD = 0.1;

/**
 * How the runs of a backend-made simulator are stepped. The three cannot be
 * mixed: the backend's own engine on a time step, its own engine from event
 * to event, or a simulator hosted in the backend's workers.
 */
export type ExperimentBackendStepping<Specs extends SimulatorParameterSpecs> =
  | {
      /**
       * The key of the number parameter the backend's own engine steps by.
       * That engine samples on its step, so an experiment samples at it too:
       * asked for a different period, the simulator refuses rather than
       * rounds.
       */
      readonly timeStepParameter: keyof Specs & string;
    }
  | {
      /**
       * The backend's own engine moves each run from event to event and
       * meets the experiment's grid only to sample. The sample period is
       * then free, and {@link DEFAULT_EXPERIMENT_SAMPLE_PERIOD} when the
       * experiment names none.
       */
      readonly eventStepped: true;
    }
  | {
      /**
       * The simulator the backend's workers advance each run with. The
       * experiment's sample period is then free, and
       * {@link DEFAULT_EXPERIMENT_SAMPLE_PERIOD} when it names none.
       */
      readonly simulatorOf: (
        parameters: SimulatorParameterValues<Specs>,
      ) => MonteCarloSimulatorSelection;
    };

/**
 * An experiment backend as a simulator that computes experiments: with its
 * own engine at the simulator's time step, or with the simulator's runs
 * hosted in its workers.
 *
 * An experiment of an untimed net counts steps. It is sampled at every
 * step whatever the simulator steps by, and its end is the step its runs
 * stop at.
 */
export const simulatorFromExperimentBackend = <
  const Specs extends SimulatorParameterSpecs,
>(
  backend: ExperimentBackend,
  stepping: ExperimentBackendStepping<Specs>,
): Simulator<Specs> => ({
  needsHirTrees: backend.needsHirTrees,
  assess: (request) =>
    Promise.resolve({
      eligible: true,
      notes: [],
      startExperiment: async (experiment, options) => {
        const { maxTime } = request;
        const inSteps =
          runClockOf(request.sdcpn, request.extensions) === "steps";
        if (maxTime === null) {
          return {
            ok: false,
            blockers: [
              {
                code: "experiment-needs-max-time",
                message: inSteps
                  ? "An experiment needs a step to stop at"
                  : "An experiment needs a time to stop at",
                origin: "configuration",
              },
            ],
          };
        }
        const stepped =
          "timeStepParameter" in stepping
            ? request.simulatorParameters[stepping.timeStepParameter]
            : undefined;
        // What fixes the spacing of the samples, when something does: the
        // steps of an untimed net, or the step the backend's engine takes.
        const fixedPeriod = inSteps
          ? STEP_SAMPLE_PERIOD
          : typeof stepped === "number"
            ? stepped
            : undefined;
        const dt =
          fixedPeriod ??
          experiment.samplePeriod ??
          DEFAULT_EXPERIMENT_SAMPLE_PERIOD;
        if (
          fixedPeriod !== undefined &&
          experiment.samplePeriod !== undefined &&
          experiment.samplePeriod !== fixedPeriod
        ) {
          return {
            ok: false,
            blockers: [
              inSteps
                ? {
                    code: "sample-period-differs-from-step",
                    message: "An untimed net is sampled at every step",
                    origin: "configuration",
                  }
                : {
                    code: "sample-period-differs-from-time-step",
                    message: `${backend.label} samples at its time step, ${dt} s`,
                    origin: "configuration",
                  },
            ],
          };
        }
        const experimentRequest: ExperimentRequest = {
          sdcpn: request.sdcpn,
          ...(request.extensions === undefined
            ? {}
            : { extensions: request.extensions }),
          initialMarking: request.initialMarking,
          parameterValues: request.parameterValues,
          seed: request.seed,
          dt,
          maxTime,
          runCount: experiment.runCount,
          ...(experiment.runPlan === undefined
            ? {}
            : { runPlan: experiment.runPlan }),
          metricSpecs: experiment.metricSpecs,
          ...(request.hirArtifacts === undefined
            ? {}
            : { hirArtifacts: request.hirArtifacts }),
          ...("simulatorOf" in stepping
            ? { simulator: stepping.simulatorOf(request.simulatorParameters) }
            : {}),
        };
        const assessment = await backend.assess(experimentRequest);
        if (!assessment.eligible) {
          return { ok: false, blockers: assessment.blockers };
        }
        const instantiation = await assessment.instantiate(options);
        return instantiation.ok
          ? {
              ok: true,
              handle: instantiation.handle,
              ...(instantiation.runtimeInfo === undefined
                ? {}
                : { runtimeInfo: instantiation.runtimeInfo }),
            }
          : { ok: false, blockers: instantiation.blockers };
      },
    }),
  ...(backend.dispose === undefined ? {} : { dispose: backend.dispose }),
});

/** The refusal of a simulator whose backend module did not load. */
export const backendFailedToLoad = (error: unknown) => ({
  eligible: false as const,
  blockers: [
    {
      code: "backend-failed-to-load",
      message: `The WebGPU backend could not be loaded: ${
        error instanceof Error ? error.message : String(error)
      }`,
      origin: "environment" as const,
    },
  ] as const,
});
