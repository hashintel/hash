import { use } from "react";

import { generatePetrinautId } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../react/document/active-net-context";
import { usePetrinautMutations } from "../../../../react/editing/use-petrinaut-mutations";
import {
  useEditorActions,
  useEditorState,
} from "../../../../react/state/editor-context";
import { groupMembersOf, planUngroup } from "./group-actions";

type GroupActions = {
  /** Whether the selection holds something to group. */
  canGroup: boolean;
  /** Whether the selection holds a group, or a node that is in one. */
  canUngroup: boolean;
  /** Puts the selected nodes and groups in a new group, and selects it. */
  groupSelection: () => void;
  /**
   * Removes the selected groups, keeping what they hold. With no group
   * selected, moves the selected nodes out of the group they are in.
   */
  ungroupSelection: () => void;
};

/**
 * Grouping and ungrouping the selection, for every place that offers them:
 * the keyboard, the command palette and the panels.
 */
export const useGroupActions = (): GroupActions => {
  const { activeNet } = use(ActiveNetContext);
  const selection = useEditorState((editor) => editor.selection);
  const { selectItem, setSelection } = useEditorActions();
  const { addGroup, ungroup, moveToGroup } = usePetrinautMutations();

  const members = groupMembersOf(selection);
  const ungroupPlan = planUngroup(activeNet, selection);

  return {
    canGroup: members.length > 0,
    canUngroup: ungroupPlan !== null,
    groupSelection: () => {
      if (members.length === 0) {
        return;
      }
      const id = generatePetrinautId();
      if (addGroup({ id, members })) {
        selectItem({ type: "group", id });
      }
    },
    ungroupSelection: () => {
      if (ungroupPlan === null) {
        return;
      }
      if (ungroupPlan.kind === "lift") {
        for (const move of ungroupPlan.moves) {
          moveToGroup(move);
        }
        return;
      }
      const removed = ungroupPlan.groupIds.map((groupId) =>
        ungroup({ groupId }),
      );
      if (removed.every(Boolean)) {
        setSelection(
          new Map(ungroupPlan.released.map((item) => [item.id, item])),
        );
      }
    },
  };
};
