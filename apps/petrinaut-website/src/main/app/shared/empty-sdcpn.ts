import type { SDCPN } from "@hashintel/petrinaut-core";

/** A net with nothing in it, as a new net starts. */
export const emptySDCPN: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
