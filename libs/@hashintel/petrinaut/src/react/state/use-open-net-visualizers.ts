import { use } from "react";

import { ActiveNetContext } from "../document/active-net-context";
import { useSDCPNState } from "../document/sdcpn-context";
import { useEditorState } from "./editor-context";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

const noVisualizers: readonly NetVisualizer[] = [];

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
