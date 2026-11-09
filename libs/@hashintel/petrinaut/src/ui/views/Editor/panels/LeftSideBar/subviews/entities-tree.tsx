/**
 * The Entities tree: every definition of the active net, grouped by kind,
 * as an outliner that edits in place. A row renames on double-click and
 * carries the one value its kind is most often changed for; the rest is
 * edited in the Properties panel, or in an inspector of the row's own. Rows
 * end with how much depends on them.
 */

import { createContext, use, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { usePetrinautMutations } from "../../../../../../react";
import { ActiveNetContext } from "../../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { useIsReadOnly } from "../../../../../../react/state/use-is-read-only";
import { UserSettingsContext } from "../../../../../../react/state/user-settings-context";
import {
  DifferentialEquationIcon,
  ParameterIcon,
  PlaceFilledIcon,
  TokenTypeIcon,
  TransitionFilledIcon,
} from "../../../../../constants/entity-icons";
import { useCodeNavigation } from "../../../../../monaco/code-navigation";
import {
  buildConnectionIndex,
  buildDependentCounts,
  type DependentCount,
} from "../../../../shared/definition-dependencies";
import { usePetrinautPresentation } from "../../../../shared/presentation-context";
import { AddDifferentialEquationAction } from "./entities-tree/add-differential-equation-action";
import { AddParameterAction } from "./entities-tree/add-parameter-action";
import { AddTypeAction } from "./entities-tree/add-type-action";
import {
  EquationTypeField,
  ParameterValueField,
  PlaceTypeField,
  RenameField,
  TransitionKindBadge,
  TypeColorField,
} from "./entities-tree/inline-fields";
import {
  FilterableList,
  FilterHeaderAction,
  RowMenu,
} from "./filterable-list-sub-view";

import type { SelectionItem } from "@hashintel/petrinaut-core";
import type { ComponentType } from "react";

const rowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  minWidth: "[0]",
});

const nameStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const parameterVarNameStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
  fontFamily: "mono",
});

const countStyle = css({
  flexShrink: 0,
  fontSize: "[10px]",
  fontFamily: "mono",
  color: "neutral.s90",
  cursor: "default",
});

interface EntityTreeItem {
  id: string;
  name: string;
  icon?: ComponentType<{ size: number }>;
  iconColor?: string;
  children?: EntityTreeItem[];
  emptyGroupMessage?: string;
  renderGroupAction?: ComponentType;
  selectionItem?: SelectionItem;
  variableName?: string;
  dependentCount?: DependentCount;
}

/** Which row is renaming, shared by the rows and their menus. */
const RenamingContext = createContext<{
  renamingId: string | null;
  setRenamingId: (id: string | null) => void;
}>({ renamingId: null, setRenamingId: () => {} });

/** Whether the rows edit in place right now: the setting, and a net that takes edits. */
const useEditsInline = (): boolean => {
  const { inlineDefinitionFields } = use(UserSettingsContext);
  const presentation = usePetrinautPresentation();
  const isReadOnly = useIsReadOnly();
  return (
    inlineDefinitionFields && presentation.showMutationActions && !isReadOnly
  );
};

const EntityRowMenu: React.FC<{ item: EntityTreeItem }> = ({ item }) => {
  const { removeType, removeDifferentialEquation, removeParameter } =
    usePetrinautMutations();
  const { globalMode, openInspector } = use(EditorContext);
  const { setRenamingId } = use(RenamingContext);
  const editsInline = useEditsInline();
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
  const selectionItem = item.selectionItem;

  if (!selectionItem) {
    return null;
  }

  // Parameters hide their menu in simulation mode
  if (selectionItem.type === "parameter" && globalMode === "simulate") {
    return null;
  }

  const deleteActions: Partial<Record<string, () => void>> = {
    type: () => removeType({ typeId: item.id }),
    differentialEquation: () =>
      removeDifferentialEquation({ equationId: item.id }),
    parameter: () => removeParameter({ parameterId: item.id }),
  };
  const deleteAction = deleteActions[selectionItem.type];

  return (
    <RowMenu
      items={[
        {
          id: "inspect",
          text: "Open in a new inspector",
          onClick: () => openInspector(selectionItem),
        },
        ...(editsInline
          ? [
              {
                id: "rename",
                text: "Rename",
                onClick: () => setRenamingId(item.id),
              },
            ]
          : []),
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

function useEntityTreeItems(): EntityTreeItem[] {
  const { activeNet } = use(ActiveNetContext);
  const { places, transitions, types, differentialEquations, parameters } =
    activeNet;
  const { extensions } = use(SDCPNContext);
  const presentation = usePetrinautPresentation();
  const dependentCounts = buildDependentCounts(buildConnectionIndex(activeNet));

  // Adding an entity is a mutation, so a presentation that hides authoring
  // chrome hides a group's Add button with it.
  const addAction = (action: ComponentType): ComponentType | undefined =>
    presentation.showMutationActions ? action : undefined;

  return [
    {
      id: "group-nodes",
      name: "Nodes",
      emptyGroupMessage: "No nodes",
      children: [
        ...places.map((p) => ({
          id: p.id,
          name: p.name || `Place ${p.id}`,
          icon: PlaceFilledIcon,
          selectionItem: { type: "place" as const, id: p.id },
          dependentCount: dependentCounts.get(p.id),
        })),
        ...transitions.map((t) => ({
          id: t.id,
          name: t.name || `Transition ${t.id}`,
          icon: TransitionFilledIcon,
          selectionItem: { type: "transition" as const, id: t.id },
          dependentCount: dependentCounts.get(t.id),
        })),
      ],
    },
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
              dependentCount: dependentCounts.get(t.id),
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
              dependentCount: dependentCounts.get(eq.id),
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
              dependentCount: dependentCounts.get(p.id),
            })),
          },
        ]
      : []),
  ];
}

const selectionItemOf = (item: EntityTreeItem): SelectionItem =>
  item.selectionItem ?? { type: "place", id: item.id };

/** The quick field a kind edits in its row. */
const QuickField: React.FC<{ item: SelectionItem }> = ({ item }) => {
  switch (item.type) {
    case "parameter":
      return <ParameterValueField parameterId={item.id} />;
    case "type":
      return <TypeColorField typeId={item.id} />;
    case "place":
      return <PlaceTypeField placeId={item.id} />;
    case "differentialEquation":
      return <EquationTypeField equationId={item.id} />;
    case "transition":
      return <TransitionKindBadge transitionId={item.id} />;
    case "arc":
    case "componentInstance":
      return null;
  }
};

/** A definition's row: its name, its quick field, and its dependent count. */
const EntityRow: React.FC<{ item: EntityTreeItem }> = ({ item }) => {
  const { renamingId, setRenamingId } = use(RenamingContext);
  const editsInline = useEditsInline();
  const selectionItem = item.selectionItem;

  if (!selectionItem) {
    return item.name;
  }

  if (renamingId === item.id) {
    return (
      <RenameField
        item={selectionItem}
        name={item.name}
        onDone={() => setRenamingId(null)}
      />
    );
  }

  const count = item.dependentCount;

  return (
    <span className={rowStyle}>
      <span
        className={nameStyle}
        onDoubleClick={
          editsInline
            ? (event) => {
                event.stopPropagation();
                setRenamingId(item.id);
              }
            : undefined
        }
      >
        <div>{item.name}</div>
        {item.variableName ? (
          <pre className={parameterVarNameStyle}>{item.variableName}</pre>
        ) : null}
      </span>
      {editsInline && <QuickField item={selectionItem} />}
      {count !== undefined && count.transitive > 0 && (
        <span
          className={countStyle}
          title={`${count.direct} direct dependent${count.direct === 1 ? "" : "s"}, ${count.transitive} in total`}
        >
          {count.direct} → {count.transitive}
        </span>
      )}
    </span>
  );
};

const renderEntity = (item: EntityTreeItem) => <EntityRow item={item} />;

/** Every entity of the active net, grouped by kind, editable in place. */
export const EntitiesTree: React.FC = () => {
  const [renamingId, setRenamingId] = useState<string | null>(null);

  return (
    <RenamingContext value={{ renamingId, setRenamingId }}>
      <FilterableList
        items={useEntityTreeItems()}
        getSelectionItem={selectionItemOf}
        renderItem={renderEntity}
        renderRowMenu={EntityRowMenu}
        emptyMessage="No entities yet"
      />
    </RenamingContext>
  );
};

/** Search, and the switch for editing in the rows. */
export const EntitiesTreeHeaderAction: React.FC = () => {
  const { inlineDefinitionFields, setInlineDefinitionFields } =
    use(UserSettingsContext);
  const presentation = usePetrinautPresentation();

  return (
    <>
      {presentation.showMutationActions && (
        <Button
          aria-label="Edit in the tree"
          aria-pressed={inlineDefinitionFields}
          tooltip={
            inlineDefinitionFields
              ? "Editing in the tree: rows rename and carry a quick field"
              : "Edit in the tree"
          }
          size="xs"
          variant={inlineDefinitionFields ? "solid" : "ghost"}
          tone="neutral"
          iconName="pencil"
          onClick={() => setInlineDefinitionFields(!inlineDefinitionFields)}
        />
      )}
      <FilterHeaderAction />
    </>
  );
};
