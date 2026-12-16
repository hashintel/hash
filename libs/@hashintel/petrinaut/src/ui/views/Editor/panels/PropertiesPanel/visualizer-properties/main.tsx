import { useSDCPNState } from "../../../../../../react/document/sdcpn-context";
import { ReadOnlyReasonContext } from "../../../../../../react/editing/use-read-only-reason";
import { useOpenNetVisualizerList } from "../../../../../../react/state/use-open-net-visualizers";
import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { VisualizerPropertiesContext } from "./context";
import { visualizerSubViews } from "./sub-views";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

/**
 * The properties of one of the open net's visualizers: what it goes by and
 * the code that draws the net's state.
 *
 * A simulation does not read a visualizer, so the panel stays editable
 * during a run: only a document the host made read-only shows it as text.
 */
export const VisualizerProperties: React.FC<{ visualizer: NetVisualizer }> = ({
  visualizer,
}) => {
  const visualizers = useOpenNetVisualizerList();
  const readonly = useSDCPNState((document) => document.readonly);

  return (
    <ReadOnlyReasonContext value={readonly ? { kind: "host-readonly" } : null}>
      <VisualizerPropertiesContext
        value={{ visualizer, isFirst: visualizers[0]?.id === visualizer.id }}
      >
        <VerticalSubViewsContainer
          key={visualizer.id}
          name="visualizer-properties"
          subViews={visualizerSubViews}
        />
      </VisualizerPropertiesContext>
    </ReadOnlyReasonContext>
  );
};
