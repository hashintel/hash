import { SimulationTokens } from "./content";

import type { SubView } from "../../../../../../components/sub-view/types";

export const simulationTokensSubView: SubView = {
  id: "simulation-tokens",
  title: "Tokens",
  tooltip:
    "Token counts per place at the viewed frame. Select a place to list its tokens and their fields.",
  component: SimulationTokens,
  noPadding: true,
};
