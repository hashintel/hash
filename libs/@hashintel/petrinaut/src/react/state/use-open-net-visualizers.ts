import { use } from "react";

import { netVisualizerId } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { useSDCPNState } from "../document/sdcpn-context";
import { useEditorActions, useEditorState } from "./editor-context";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

const noVisualizers: readonly NetVisualizer[] = [];

export type OpenNetVisualizers = {
  /** The list of the open net, the root net's or a component's. */
  visualizers: readonly NetVisualizer[];
  /**
   * The one to show: the one picked for this net while the list still holds
   * it, else the first. Undefined for a net with none.
   */
  shown: NetVisualizer | undefined;
  /** Pick the one to show for the open net. */
  show: (visualizerId: string) => void;
};

/**
 * The visualizers of the open net and the one shown: what the Visualizer tab
 * edits and the Timeline draws beside its chart. The pick is kept per net
 * for the editor's life, so each net opens on the one last looked at.
 */
export const useOpenNetVisualizers = (): OpenNetVisualizers => {
  const { activeComponentId } = use(ActiveNetContext);
  const { showNetVisualizer } = useEditorActions();
  const netId = netVisualizerId(activeComponentId);
  const pickedId = useEditorState(
    (editor) => editor.shownNetVisualizerIds[netId],
  );
  const visualizers =
    useSDCPNState((document) => {
      const definition = document.petriNetDefinition;
      return activeComponentId === null
        ? definition.visualizers
        : definition.components?.find(({ id }) => id === activeComponentId)
            ?.visualizers;
    }) ?? noVisualizers;

  return {
    visualizers,
    shown: visualizers.find(({ id }) => id === pickedId) ?? visualizers[0],
    show: (visualizerId) => showNetVisualizer(netId, visualizerId),
  };
};
