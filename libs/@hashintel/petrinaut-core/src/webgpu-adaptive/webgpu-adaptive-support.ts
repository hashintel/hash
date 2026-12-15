/**
 * Which nets the WebGPU adaptive simulator takes, known from the net alone.
 *
 * Free of the shader generator, as `webgpu/support.ts` is: a simulator
 * picker asks before anything loads the `./webgpu` entry.
 */
import { DEFAULT_PETRINAUT_EXTENSIONS } from "../extensions/extensions";
import { netColoringOf, netTimeOf } from "../extensions/net-class";

import type { PetrinautExtensionSettings } from "../extensions/extensions";
import type { SDCPN } from "../types/sdcpn";

/**
 * Why the WebGPU adaptive simulator cannot run a net, or null when it can.
 *
 * Typed tokens and dynamics need the token scans and the integrator the
 * simulator does not have yet. An untimed net counts steps, so it has no
 * waiting times to sample.
 */
export const webGpuAdaptiveRefusal = (
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
): string | null => {
  if (netColoringOf(sdcpn, extensions) !== "none") {
    return "Typed tokens are not supported yet";
  }
  if (netTimeOf(sdcpn, extensions) !== "timed") {
    return "An untimed net has no waiting times";
  }
  return null;
};
