import { use } from "react";

import { Button, Menu } from "@hashintel/ds-components";
import { duplicateType, takenEntityNames } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { usePetrinautInstance } from "../../../../../../../react/document/use-petrinaut-instance";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../../../react/state/editor-context";
import { useCodeNavigation } from "../../../../../../monaco/code-navigation-context";

import type { EntityItem } from "./entity-groups";

/** The ellipsis menu of an entity's row: its code sections, Duplicate for a token type, and Delete. Draws nothing where it has no entry. */
export const EntityRowMenu: React.FC<Pick<EntityItem, "id" | "type">> = ({
  id,
  type,
}) => {
  const {
    activeComponentId,
    activeNet: { types },
  } = use(ActiveNetContext);
  const instance = usePetrinautInstance();
  const {
    addType,
    removeType,
    removeDifferentialEquation,
    removeParameter,
    removeMetric,
    removeConstraint,
    removeNetVisualizer,
  } = usePetrinautMutations();
  const { selectItem } = useEditorActions();
  const globalMode = useEditorState((editor) => editor.globalMode);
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
    metric: () => removeMetric({ metricId: id }),
    constraint: () => removeConstraint({ constraintId: id }),
    visualizer: () => removeNetVisualizer({ visualizerId: id }),
  };
  const deleteAction = deleteActions[type];

  // The copy goes to the end of the list and is selected, so its properties open to edit.
  const duplicateAction =
    type === "type"
      ? () => {
          const original = types.find((candidate) => candidate.id === id);
          if (!original) {
            return;
          }
          // The net is one namespace: the copy cannot take the name of a place either.
          const copy = duplicateType(
            original,
            takenEntityNames(instance.definition.get(), {
              kind: "type",
              componentId: activeComponentId,
            }),
          );
          if (addType(copy)) {
            selectItem({ type: "type", id: copy.id });
          }
        }
      : undefined;

  if (!deleteAction && codeItems.length === 0) {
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
        ...(duplicateAction
          ? [
              {
                id: "duplicate",
                text: "Duplicate",
                icon: "copy" as const,
                disabled: isReadOnly,
                onClick: duplicateAction,
              },
            ]
          : []),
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
