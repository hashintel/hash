import { use } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { usePetrinautMutations } from "../../../../../../react";
import { ActiveNetContext } from "../../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { useIsReadOnly } from "../../../../../../react/state/use-is-read-only";
import { isIconName } from "../../../../../components/icon-field";
import {
  DifferentialEquationIcon,
  makeIcon,
  ParameterIcon,
  PlaceFilledIcon,
  TokenTypeIcon,
  TransitionFilledIcon,
} from "../../../../../constants/entity-icons";
import { useCodeNavigation } from "../../../../../monaco/code-navigation";
import { usePetrinautPresentation } from "../../../../shared/presentation-context";
import { AddDifferentialEquationAction } from "./entities-tree/add-differential-equation-action";
import { AddParameterAction } from "./entities-tree/add-parameter-action";
import { AddTypeAction } from "./entities-tree/add-type-action";
import {
  RowMenu,
  createFilterableListSubView,
} from "./filterable-list-sub-view";

import type { SubView } from "../../../../../components/sub-view/types";
import type { Parameter, SelectionItem } from "@hashintel/petrinaut-core";
import type { ComponentType } from "react";

const parameterVarNameStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
  fontFamily: "mono",
});

const PARAMETER_TYPE_LABELS: Record<Parameter["type"], string> = {
  real: "Real",
  integer: "Integer",
  boolean: "Boolean",
};

/**
 * What a parameter's row says on hover: its type and default value, so
 * the value is readable without opening the parameter.
 */
export const parameterHoverCard = (
  parameter: Parameter,
): { title: string; description: string } => {
  const value = parameter.defaultValue.trim();
  return {
    title: parameter.name,
    description: `${PARAMETER_TYPE_LABELS[parameter.type]} · default ${
      value === "" ? "not set" : value
    }`,
  };
};

export interface EntityTreeItem {
  id: string;
  name: string;
  icon?: ComponentType<{ size: number }>;
  iconColor?: string;
  children?: EntityTreeItem[];
  emptyGroupMessage?: string;
  renderGroupAction?: ComponentType;
  selectionItem?: SelectionItem;
  variableName?: string;
}

export const EntityRowMenu: React.FC<{ item: EntityTreeItem }> = ({ item }) => {
  const { removeType, removeDifferentialEquation, removeParameter } =
    usePetrinautMutations();
  const { globalMode } = use(EditorContext);
  const isReadOnly = useIsReadOnly();

  const { enabled, entries, open } = useCodeNavigation();
  const codeItems = enabled
    ? entries
        .filter((entry) => entry.selection.id === item.id)
        .map((entry) => ({
          id: entry.path,
          text: `Open ${entry.label.toLowerCase()}`,
          onClick: () => open(entry.path),
        }))
    : [];
  const type = item.selectionItem?.type;

  if (!type) {
    return null;
  }

  // Parameters hide their menu in simulation mode
  if (type === "parameter" && globalMode === "simulate") {
    return null;
  }

  const deleteActions: Partial<Record<string, () => void>> = {
    type: () => removeType({ typeId: item.id }),
    differentialEquation: () =>
      removeDifferentialEquation({ equationId: item.id }),
    parameter: () => removeParameter({ parameterId: item.id }),
  };
  const deleteAction = deleteActions[type];

  if (!deleteAction && codeItems.length === 0) {
    return null;
  }

  return (
    <RowMenu
      items={[
        ...codeItems,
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
    />
  );
};

/**
 * The active net's places then transitions, as flat rows. A place's dot takes
 * the display colour of its token type; uncoloured places keep the neutral dot.
 * A node with a chosen icon shows that icon instead of its shape.
 */
export function useNodeItems(): EntityTreeItem[] {
  const {
    activeNet: { places, transitions, types },
  } = use(ActiveNetContext);

  return [
    ...places.map((p) => ({
      id: p.id,
      name: p.name || `Place ${p.id}`,
      icon: isIconName(p.icon) ? makeIcon(p.icon) : PlaceFilledIcon,
      iconColor: types.find((t) => t.id === p.colorId)?.displayColor,
      selectionItem: { type: "place" as const, id: p.id },
    })),
    ...transitions.map((t) => ({
      id: t.id,
      name: t.name || `Transition ${t.id}`,
      icon: isIconName(t.icon) ? makeIcon(t.icon) : TransitionFilledIcon,
      selectionItem: { type: "transition" as const, id: t.id },
    })),
  ];
}

/**
 * The declaration groups — Token Types, Differential Equations, Parameters —
 * each gated on the extension that introduces it.
 */
export function useDeclarationGroups(): EntityTreeItem[] {
  const {
    activeNet: { types, differentialEquations, parameters },
  } = use(ActiveNetContext);
  const { extensions } = use(SDCPNContext);
  const presentation = usePetrinautPresentation();

  // Adding an entity is a mutation, so a presentation that hides authoring
  // chrome hides a group's Add button with it.
  const addAction = (action: ComponentType): ComponentType | undefined =>
    presentation.showMutationActions ? action : undefined;

  return [
    ...(extensions.colors
      ? [
          {
            id: "group-types",
            name: "Token Types",
            emptyGroupMessage: "No token types",
            renderGroupAction: addAction(AddTypeAction),
            children: types.map((t) => ({
              id: t.id,
              name: t.name,
              icon: TokenTypeIcon,
              iconColor: t.displayColor,
              selectionItem: { type: "type" as const, id: t.id },
            })),
          },
        ]
      : []),
    ...(extensions.colors && extensions.dynamics
      ? [
          {
            id: "group-equations",
            name: "Differential Equations",
            emptyGroupMessage: "No differential equations",
            renderGroupAction: addAction(AddDifferentialEquationAction),
            children: differentialEquations.map((eq) => ({
              id: eq.id,
              name: eq.name,
              icon: DifferentialEquationIcon,
              selectionItem: {
                type: "differentialEquation" as const,
                id: eq.id,
              },
            })),
          },
        ]
      : []),
    ...(extensions.parameters
      ? [
          {
            id: "group-parameters",
            name: "Parameters",
            emptyGroupMessage: "No parameters",
            renderGroupAction: addAction(AddParameterAction),
            children: parameters.map((p) => ({
              id: p.id,
              name: p.name,
              icon: ParameterIcon,
              selectionItem: { type: "parameter" as const, id: p.id },
              variableName: p.variableName,
              hoverCard: parameterHoverCard(p),
            })),
          },
        ]
      : []),
  ];
}

function useEntityTreeItems(): EntityTreeItem[] {
  const nodes = useNodeItems();
  const declarations = useDeclarationGroups();

  return [
    {
      id: "group-nodes",
      name: "Nodes",
      emptyGroupMessage: "No nodes",
      children: nodes,
    },
    ...declarations,
  ];
}

export const getEntitySelectionItem = (item: EntityTreeItem): SelectionItem =>
  item.selectionItem ?? { type: "place", id: item.id };

export const renderEntityItem = (item: EntityTreeItem) => {
  if (item.variableName) {
    return (
      <div>
        <div>{item.name}</div>
        <pre className={parameterVarNameStyle}>{item.variableName}</pre>
      </div>
    );
  }
  return item.name;
};

export const entitiesTreeSubView: SubView = {
  ...createFilterableListSubView<EntityTreeItem>({
    id: "entities-tree",
    title: "Entities",
    useItems: useEntityTreeItems,
    getSelectionItem: getEntitySelectionItem,
    renderItem: renderEntityItem,
    renderRowMenu: EntityRowMenu,
    emptyMessage: "No entities yet",
  }),
  main: true,
  alwaysShowHeaderAction: true,
};

/** Edit-mode "Nodes" tab: the net's places and transitions. */
export const nodesSubView: SubView = {
  ...createFilterableListSubView<EntityTreeItem>({
    id: "nodes-list",
    title: "Nodes",
    useItems: useNodeItems,
    getSelectionItem: getEntitySelectionItem,
    renderItem: renderEntityItem,
    renderRowMenu: EntityRowMenu,
    emptyMessage: "No nodes yet",
  }),
  main: true,
  alwaysShowHeaderAction: true,
};

/** Edit-mode "Declarations" tab: token types, equations and parameters. */
export const declarationsSubView: SubView = {
  ...createFilterableListSubView<EntityTreeItem>({
    id: "declarations-list",
    title: "Declarations",
    useItems: useDeclarationGroups,
    getSelectionItem: getEntitySelectionItem,
    renderItem: renderEntityItem,
    renderRowMenu: EntityRowMenu,
    emptyMessage: "No declarations yet",
  }),
  main: true,
  alwaysShowHeaderAction: true,
};
