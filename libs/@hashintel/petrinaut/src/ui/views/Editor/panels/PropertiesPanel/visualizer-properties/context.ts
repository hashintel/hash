import { requiredContext } from "../../../../../shared/required-context";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

export const [VisualizerPropertiesContext, useVisualizerPropertiesContext] =
  requiredContext<{
    visualizer: NetVisualizer;
  }>("VisualizerProperties");
