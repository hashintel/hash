/**
 * The WebGPU adaptive simulator as the registry sees it: its id, its
 * manifest and its registration.
 *
 * Free of the shader generator. The host loads the backend, which is
 * `createWebGpuAdaptiveExperimentBackend` behind the `./webgpu` entry.
 */
import {
  backendFailedToLoad,
  simulatorFromExperimentBackend,
} from "../simulators/experiment-backend-simulator";
import { defineSimulator } from "../simulators/simulator";
import { isWebGpuAvailable } from "../webgpu/support";

import type { ExperimentBackend } from "../experiments/experiment-backend";
import type {
  Simulator,
  SimulatorManifest,
  SimulatorRegistration,
} from "../simulators/simulator";

export const WEBGPU_ADAPTIVE_SIMULATOR_ID = "webgpu-adaptive";

export const webGpuAdaptiveSimulatorManifest = {
  id: WEBGPU_ADAPTIVE_SIMULATOR_ID,
  label: "WebGPU adaptive",
  description:
    "Moves each run from firing to firing on the graphics card. Runs timed nets without typed tokens.",
  parameters: {},
  produces: { run: false, experiment: true },
} as const satisfies SimulatorManifest;

export type WebGpuAdaptiveSimulatorOptions = {
  /** Builds the simulator's experiment backend. The host loads it. */
  loadBackend: () => Promise<ExperimentBackend>;
};

/**
 * The event-driven engine on the GPU: each run waits an exponential time in
 * the total rate and fires one transition in proportion to its rate, as the
 * JS adaptive simulator does. Experiments only.
 */
export const createWebGpuAdaptiveSimulator = (
  options: WebGpuAdaptiveSimulatorOptions,
): SimulatorRegistration<typeof webGpuAdaptiveSimulatorManifest.parameters> =>
  defineSimulator(webGpuAdaptiveSimulatorManifest, {
    isAvailable: isWebGpuAvailable,
    load: () => {
      type Specs = typeof webGpuAdaptiveSimulatorManifest.parameters;
      // One backend for as long as the simulator lives: it keeps its device,
      // shader and calibration across the batches of a sweep.
      let loaded: Promise<Simulator<Specs>> | null = null;
      return Promise.resolve({
        needsHirTrees: true,
        assess: async (request) => {
          loaded ??= options.loadBackend().then((backend) =>
            simulatorFromExperimentBackend<Specs>(backend, {
              eventStepped: true,
            }),
          );
          try {
            return await (await loaded).assess(request);
          } catch (error) {
            // A backend that failed to load is not kept: the next request
            // loads it again.
            loaded = null;
            return backendFailedToLoad(error);
          }
        },
        dispose: () => {
          void loaded?.then((simulator) => simulator.dispose?.());
          loaded = null;
        },
      });
    },
  });
