import { analyzeCompilation } from "../webgpu/compilation-report";
import { eventStepping } from "./event-stepping";

import type { AnalyzeCompilationInput } from "../webgpu/compilation-report";

/**
 * Why the WebGPU adaptive simulator cannot run a net whose code compiles for
 * the GPU, or null when it can.
 *
 * It is the verdict of the compilation an experiment would run, with this
 * folder's stepping, so a picker that asks refuses exactly what the backend
 * would. `webGpuAdaptiveRefusal` answers first, from the net alone; this one
 * needs the net's compiled code, and finds what only the code shows: a
 * lambda that draws a random number.
 */
export const webGpuAdaptiveCompilationRefusal = (
  input: Omit<AnalyzeCompilationInput, "stepping">,
): string | null => {
  const { shaderFailure } = analyzeCompilation({
    ...input,
    stepping: eventStepping,
  });
  return shaderFailure === null
    ? null
    : `WebGPU adaptive cannot run this net: ${shaderFailure}`;
};
