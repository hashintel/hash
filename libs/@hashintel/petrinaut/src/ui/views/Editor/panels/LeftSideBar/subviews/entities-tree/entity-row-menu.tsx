import { use } from "react";

import { Button, Menu } from "@hashintel/ds-components";
import {
  duplicateDifferentialEquation,
  duplicateParameter,
  duplicateType,
  takenEntityNames,
} from "@hashintel/petrinaut-core";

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

/** The ellipsis menu of an entity's row: its code sections, Duplicate and Delete. Draws nothing where it has no entry. */
export const EntityRowMenu: React.FC<Pick<EntityItem, "id" | "type">> = ({
  id,
  type,
}) => {
  const {
    activeComponentId,
    activeNet: { types, differentialEquations, parameters },
  } = use(ActiveNetContext);
  const instance = usePetrinautInstance();
  const {
    addType,
    addDifferentialEquation,
    addParameter,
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

  /** Adds a copy of the row's entity at the end of its list and selects it, so its properties open to edit. */
  const duplicate = <Entity extends { id: string }>(
    kind: "type" | "differentialEquation" | "parameter",
    entities: readonly Entity[],
    copyOf: (original: Entity, takenNames: ReadonlySet<string>) => Entity,
    add: (copy: Entity) => boolean,
  ) => {
    const original = entities.find((candidate) => candidate.id === id);
    if (!original) {
      return;
    }
    // The net is one namespace: the copy cannot take the name of a place either.
    const copy = copyOf(
      original,
      takenEntityNames(instance.definition.get(), {
        kind,
        componentId: activeComponentId,
      }),
    );
    if (add(copy)) {
      selectItem({ type: kind, id: copy.id });
    }
  };
  const duplicateActions: Partial<Record<EntityItem["type"], () => void>> = {
    type: () => duplicate("type", types, duplicateType, addType),
    differentialEquation: () =>
      duplicate(
        "differentialEquation",
        differentialEquations,
        duplicateDifferentialEquation,
        addDifferentialEquation,
      ),
    parameter: () =>
      duplicate("parameter", parameters, duplicateParameter, addParameter),
  };
  const duplicateAction = duplicateActions[type];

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
