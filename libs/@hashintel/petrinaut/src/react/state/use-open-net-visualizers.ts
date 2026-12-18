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

/** The visualizers of the open net, the root net's or a component's, in their order. */
export const useOpenNetVisualizerList = (): readonly NetVisualizer[] => {
  const { activeComponentId } = use(ActiveNetContext);

  return (
    useSDCPNState((document) => {
      const definition = document.petriNetDefinition;
      return activeComponentId === null
        ? definition.visualizers
        : definition.components?.find(({ id }) => id === activeComponentId)
            ?.visualizers;
    }) ?? noVisualizers
  );
};

/**
 * The visualizer that is open: the one selected item, where it is one of the
 * open net's visualizers. Its properties are in the properties panel and its
 * picture takes the place of the canvas. Undefined while none is open.
 */
export const useOpenVisualizer = (): NetVisualizer | undefined => {
  const visualizers = useOpenNetVisualizerList();
  const openId = useEditorState((editor) => {
    if (editor.selection.size !== 1) {
      return undefined;
    }
    const [item] = editor.selection.values();
    return item?.type === "visualizer" ? item.id : undefined;
  });

  return openId === undefined
    ? undefined
    : visualizers.find(({ id }) => id === openId);
};

/**
 * The visualizers of the open net and the one the Timeline draws beside its
 * chart. The pick is kept per net for the editor's life, so each net opens
 * on the one last looked at.
 */
export const useOpenNetVisualizers = (): OpenNetVisualizers => {
  const { activeComponentId } = use(ActiveNetContext);
  const { showNetVisualizer } = useEditorActions();
  const netId = netVisualizerId(activeComponentId);
  const pickedId = useEditorState(
    (editor) => editor.shownNetVisualizerIds[netId],
  );
  const visualizers = useOpenNetVisualizerList();

  return {
    visualizers,
    shown: visualizers.find(({ id }) => id === pickedId) ?? visualizers[0],
    show: (visualizerId) => showNetVisualizer(netId, visualizerId),
  };
};
