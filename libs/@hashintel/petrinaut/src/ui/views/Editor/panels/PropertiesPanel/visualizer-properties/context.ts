import { requiredContext } from "../../../../../shared/required-context";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

export const [VisualizerPropertiesContext, useVisualizerPropertiesContext] =
  requiredContext<{
    visualizer: NetVisualizer;
    /** Whether it is the first of its net's list, the one an instance card draws. */
    isFirst: boolean;
  }>("VisualizerProperties");
