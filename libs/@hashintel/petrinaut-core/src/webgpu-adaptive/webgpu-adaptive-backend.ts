import { createWebGpuExperimentBackend } from "../webgpu/webgpu-experiment-backend";
import { eventStepping } from "./event-stepping";

import type { ExperimentBackend } from "../experiments/experiment-backend";

/**
 * The experiment backend of the WebGPU adaptive simulator: the WebGPU
 * pipeline of `webgpu/`, compiled with this folder's stepping. A request's
 * `dt` is the sample period.
 */
export const createWebGpuAdaptiveExperimentBackend = (): ExperimentBackend =>
  createWebGpuExperimentBackend({ stepping: eventStepping });
