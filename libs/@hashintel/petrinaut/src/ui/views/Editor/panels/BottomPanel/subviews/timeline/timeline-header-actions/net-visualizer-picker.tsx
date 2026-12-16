import { Select } from "@hashintel/ds-components";
import { entityLabel } from "@hashintel/petrinaut-core";

import { useOpenNetVisualizers } from "../../../../../../../../react/state/use-open-net-visualizers";

/**
 * Picks which visualizer of the open net the Timeline tab draws beside its
 * chart. Draws nothing for a net with none.
 */
export const NetVisualizerPicker: React.FC = () => {
  const { visualizers, shown, show } = useOpenNetVisualizers();
  if (!shown) {
    return null;
  }

  return (
    <Select
      aria-label="Visualizer"
      size="sm"
      required
      width="fitContent"
      value={shown.id}
      items={visualizers.map((visualizer) => ({
        value: visualizer.id,
        text: entityLabel(visualizer),
      }))}
      onChange={show}
    />
  );
};
