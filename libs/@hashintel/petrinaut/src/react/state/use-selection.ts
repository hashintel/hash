import { useState } from "react";

import { listsDefinitions, useEditorState } from "./editor-context";

import type { EditorState } from "./editor-context";
import type {
  PanelTarget,
  SelectionItem,
  SelectionMap,
} from "@hashintel/petrinaut-core";

const panelTargetOf = (selection: SelectionMap): PanelTarget => {
  const items = Array.from(selection.values());
  if (items.length === 0) {
    return { kind: "none" };
  }
  if (items.length === 1) {
    return { kind: "single", item: items[0]! };
  }
  return { kind: "multi", items };
};

export function usePanelTarget(): PanelTarget {
  const selection = useEditorState((editor) => editor.selection);
  return panelTargetOf(selection);
}

/** The entities the Definitions list shows as a cell, which opens to edit it in place. */
const editedInDefinitions: ReadonlySet<SelectionItem["type"]> = new Set([
  "place",
  "transition",
  "type",
  "differentialEquation",
  "parameter",
]);

const nothingSelected: SelectionMap = new Map();

/**
 * The selection as the Properties panel takes it. While the left sidebar
 * lists definitions, an entity selected alone is edited in its cell there,
 * and the panel has nothing to show for it. An arc, a component instance, a
 * metric, a constraint, a visualizer and several items at once have no cell,
 * so the panel still opens for them.
 */
export const propertiesSelectionOf = (
  editor: Pick<EditorState, "selection" | "globalMode" | "editViewMode">,
): SelectionMap => {
  const { selection } = editor;
  if (!listsDefinitions(editor) || selection.size !== 1) {
    return selection;
  }
  const [item] = selection.values();
  return item !== undefined && editedInDefinitions.has(item.type)
    ? nothingSelected
    : selection;
};

/** What the Properties panel shows: nothing, one item or several. */
export function usePropertiesTarget(): PanelTarget {
  return panelTargetOf(useEditorState(propertiesSelectionOf));
}

/**
 * What the Properties panel shows, and while it has nothing to show, what it
 * showed last. The panel closes when its target empties and reads this, so
 * that it keeps its content for as long as it is still in view.
 */
export function useLastPropertiesTarget(): PanelTarget {
  const selection = useEditorState(propertiesSelectionOf);
  const [lastSelection, setLastSelection] = useState(selection);
  if (selection.size > 0 && selection !== lastSelection) {
    setLastSelection(selection);
  }
  return panelTargetOf(selection.size > 0 ? selection : lastSelection);
}
