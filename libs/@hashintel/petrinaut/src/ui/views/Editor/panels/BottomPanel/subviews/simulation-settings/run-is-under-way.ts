import type { SimulationState } from "../../../../../../../react/simulation/context";

/** A run that is going or paused: what it was started with is locked. */
export const runIsUnderWay = (state: SimulationState) =>
  state === "Running" || state === "Paused";
