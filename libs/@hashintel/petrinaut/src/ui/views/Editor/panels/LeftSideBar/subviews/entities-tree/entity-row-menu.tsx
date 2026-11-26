import { use } from "react";

import { Button, Menu } from "@hashintel/ds-components";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../../../react/state/editor-context";
import { useCodeNavigation } from "../../../../../../monaco/code-navigation-context";

import type { EntityItem } from "./entity-groups";

/**
 * The ellipsis menu of an entity's row: its code sections, what a group of
 * nodes or a node in one can do, and Delete. Draws nothing where it has no
 * entry.
 */
export const EntityRowMenu: React.FC<
  Pick<EntityItem, "id" | "type" | "groupId">
> = ({ id, type, groupId }) => {
  const {
    removeType,
    removeDifferentialEquation,
    removeParameter,
    ungroup,
    moveToGroup,
    deleteItemsByIds,
  } = usePetrinautMutations();
  const { activeNet } = use(ActiveNetContext);
  const globalMode = useEditorState((editor) => editor.globalMode);
  const collapsed = useEditorState((editor) =>
    editor.collapsedGroupIds.has(id),
  );
  const { toggleGroupCollapse } = useEditorActions();
  const isReadOnly = useIsReadOnly();
  const { enabled, entries, open } = useCodeNavigation();

  // Parameters hide their menu in simulation mode
  if (type === "parameter" && globalMode === "simulate") {
    return null;
  }

  const codeItems = enabled
    ? entries
        .filter((entry) => entry.selection.id === id)
        .map((entry) => ({
          id: entry.path,
          text: `Open ${entry.label.toLowerCase()}`,
          onClick: () => open(entry.path),
        }))
    : [];
  const deleteActions: Partial<Record<EntityItem["type"], () => void>> = {
    type: () => removeType({ typeId: id }),
    differentialEquation: () => removeDifferentialEquation({ equationId: id }),
    parameter: () => removeParameter({ parameterId: id }),
  };
  const deleteAction = deleteActions[type];

  const groupItems =
    type === "group"
      ? [
          // How the canvas draws a group is the editor's to remember and no
          // edit of the net, so a read-only editor collapses a group too.
          {
            id: "collapse",
            text: collapsed ? "Open on the canvas" : "Collapse on the canvas",
            onClick: () => toggleGroupCollapse(id),
          },
          {
            id: "ungroup",
            text: "Ungroup",
            disabled: isReadOnly,
            onClick: () => ungroup({ groupId: id }),
          },
          {
            id: "delete-group",
            text: "Delete group and its nodes",
            icon: "trash" as const,
            tone: "error" as const,
            disabled: isReadOnly,
            onClick: () => deleteItemsByIds({ items: [{ type: "group", id }] }),
          },
        ]
      : [];
  // A node in a group can leave it for the group around it.
  const leaveItems =
    groupId !== undefined &&
    (type === "place" || type === "transition" || type === "componentInstance")
      ? [
          {
            id: "leave-group",
            text: "Take out of group",
            disabled: isReadOnly,
            onClick: () =>
              moveToGroup({
                members: [{ type, id }],
                groupId:
                  activeNet.groups.find((candidate) => candidate.id === groupId)
                    ?.groupId ?? null,
              }),
          },
        ]
      : [];

  if (
    !deleteAction &&
    codeItems.length === 0 &&
    groupItems.length === 0 &&
    leaveItems.length === 0
  ) {
    return null;
  }

  return (
    <Menu
      trigger={
        <Button
          aria-label="More options"
          tooltip="More options"
          size="xxs"
          variant="ghost"
          iconName="ellipsis"
          onClick={(event) => event.stopPropagation()}
        />
      }
      items={[
        ...codeItems,
        ...leaveItems,
        ...groupItems,
        ...(deleteAction
          ? [
              {
                id: "delete",
                text: "Delete",
                icon: "trash" as const,
                tone: "error" as const,
                disabled: isReadOnly,
                onClick: deleteAction,
              },
            ]
          : []),
      ]}
      position="right"
    />
  );
};
