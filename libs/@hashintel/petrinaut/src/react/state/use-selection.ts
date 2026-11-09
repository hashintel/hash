import { use, useMemo } from "react";

import { EditorContext } from "./editor-context";

import type { PanelTarget } from "@hashintel/petrinaut-core";

export function usePanelTarget(): PanelTarget {
  const { selection } = use(EditorContext);

  return useMemo(() => {
    const items = Array.from(selection.values());
    if (items.length === 0) {
      return { kind: "none" };
    }
    if (items.length === 1) {
      return { kind: "single", item: items[0]! };
    }
    return { kind: "multi", items };
  }, [selection]);
}

/**
 * What the Properties panel shows: the item it is pinned to while one is
 * pinned, else whatever is selected.
 */
export function usePropertiesTarget(): PanelTarget {
  const { pinnedPropertiesItem } = use(EditorContext);
  const selectionTarget = usePanelTarget();
  return pinnedPropertiesItem === null
    ? selectionTarget
    : { kind: "single", item: pinnedPropertiesItem };
}
