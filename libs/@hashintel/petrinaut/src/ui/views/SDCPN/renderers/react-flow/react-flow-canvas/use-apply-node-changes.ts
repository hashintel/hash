import { useStoreApi } from "@xyflow/react";
import { useEffect, useRef } from "react";

import { documentPositionOf } from "./instance-anchor";

import type {
  CanvasGroupMove,
  CanvasInteractions,
  CanvasNodeDrop,
  CanvasNodeMove,
  CanvasSelectionChange,
} from "../../../use-canvas-interactions";
import type { NodeType } from "./react-flow-types";
import type { EdgeChange, NodeChange } from "@xyflow/react";

/**
 * Turns the changes React Flow reports into canvas interactions. Adds,
 * replacements and dimension changes are ignored: the SDCPN store is the
 * source of truth for structure and sizes. A position comes back as the
 * document holds it, which for a component instance is not where React Flow
 * anchors it: see `instance-anchor.ts`.
 *
 * Drag ends use `change.position` directly rather than the dragging state,
 * because React Flow syncs `onNodesChange` to its store via an effect, so
 * between rapid mouse events the callback may see an older render's state.
 *
 * A selection box drawn with the multi-selection modifier held adds to the
 * selection: the elements selected when the box starts stay selected. React
 * Flow clears the selection as a box starts and deselects whatever the box
 * leaves out, so those deselections are dropped for the kept elements. It
 * also marks a node it deselects that way as unselected in its own lookup,
 * so the flag is set back, or the node would render unselected while it
 * stays in the selection.
 *
 * A group has no position of its own, so a drag of one is reported as how far
 * the group is from where it rests, and its nodes follow by that much. The
 * frame of an open group is left out of a selection box: it covers what it
 * holds, and a box drawn inside it is after those nodes.
 *
 * @see https://github.com/xyflow/xyflow/blob/04055c9625cbd92cf83a2f4c340d6fae5199bfa3/packages/react/src/utils/changes.ts#L107
 */
export const useApplyNodeChanges = ({
  applySelectionChanges,
  moveNodes,
  dropNodes,
}: Pick<
  CanvasInteractions,
  "applySelectionChanges" | "moveNodes" | "dropNodes"
>) => {
  const flowStore = useStoreApi<NodeType>();
  const keptSelection = useRef<ReadonlySet<string> | null>(null);

  useEffect(
    () =>
      flowStore.subscribe((state) => {
        if (!state.userSelectionRect) {
          keptSelection.current = null;
        }
      }),
    [flowStore],
  );

  return (changes: (NodeChange | EdgeChange)[]) => {
    const {
      userSelectionRect,
      multiSelectionActive,
      nodes,
      edges,
      nodeLookup,
    } = flowStore.getState();
    if (userSelectionRect && multiSelectionActive && !keptSelection.current) {
      keptSelection.current = new Set(
        [...nodes, ...edges]
          .filter((element) => element.selected)
          .map((element) => element.id),
      );
    }
    const kept = keptSelection.current;

    const selections: CanvasSelectionChange[] = [];
    const moves: CanvasNodeMove[] = [];
    const drops: CanvasNodeDrop[] = [];
    const groupMoves: CanvasGroupMove[] = [];
    const groupDrops: string[] = [];

    for (const change of changes) {
      if (change.type === "select") {
        const internalNode = nodeLookup.get(change.id);
        if (!change.selected && kept?.has(change.id)) {
          if (internalNode) {
            internalNode.selected = true;
          }
          continue;
        }
        if (
          change.selected &&
          userSelectionRect &&
          internalNode?.data.kind === "group" &&
          !internalNode.data.collapsed
        ) {
          internalNode.selected = false;
          continue;
        }
        selections.push({ id: change.id, selected: change.selected });
      } else if (change.type === "position") {
        const node = nodeLookup.get(change.id)?.data;
        if (node?.kind === "group") {
          if (!change.dragging) {
            groupDrops.push(change.id);
          } else if (change.position) {
            groupMoves.push({
              id: change.id,
              offset: {
                x: change.position.x - node.restPosition.x,
                y: change.position.y - node.restPosition.y,
              },
            });
          }
          continue;
        }
        const position = change.position
          ? documentPositionOf(node, change.position)
          : null;
        if (change.dragging) {
          moves.push({ id: change.id, position: position ?? { x: 0, y: 0 } });
        } else {
          drops.push({ id: change.id, position });
        }
      }
    }

    if (selections.length > 0) {
      applySelectionChanges(selections);
    }
    if (moves.length > 0 || groupMoves.length > 0) {
      moveNodes(moves, groupMoves);
    }
    if (drops.length > 0 || groupDrops.length > 0) {
      dropNodes(drops, groupDrops);
    }
  };
};
