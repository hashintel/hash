import type { SimulationMode } from "../../../../../../../react/simulators/context";

/** What each simulation mode is called: one run, or what many runs add up to. */
export const MODE_LABELS: Record<SimulationMode, string> = {
  quick: "Single run",
  stochastic: "Distribution",
};
