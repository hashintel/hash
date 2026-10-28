import {
  type ComponentType,
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";

import { css } from "@hashintel/ds-helpers/css";
import { NET_SELECTION_ID } from "@hashintel/petrinaut-core";

import { usePetrinautMutations } from "../../../../../../react";
import { ActiveNetContext } from "../../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import {
  parameterUnitSuffix,
  timeUnitLabels,
  useTimeUnit,
  type ParameterMeasure,
  type TimeUnit,
} from "../../../../../../react/state/time-unit-context";
import { useIsReadOnly } from "../../../../../../react/state/use-is-read-only";
import { UserSettingsContext } from "../../../../../../react/state/user-settings-context";
import { isIconName } from "../../../../../components/icon-field";
import {
  DifferentialEquationIcon,
  makeIcon,
  ParameterIcon,
  PlaceFilledIcon,
  TimeUnitIcon,
  TokenTypeIcon,
  TransitionFilledIcon,
} from "../../../../../constants/entity-icons";
import { useCodeNavigation } from "../../../../../monaco/code-navigation";
import { usePetrinautPresentation } from "../../../../shared/presentation-context";
import { AddDifferentialEquationAction } from "./entities-tree/add-differential-equation-action";
import { AddParameterAction } from "./entities-tree/add-parameter-action";
import { AddTypeAction } from "./entities-tree/add-type-action";
import {
  type FilterableListItem,
  RowMenu,
  createFilterableListSubView,
} from "./filterable-list-sub-view";
import { AddSubnetAction } from "./nets-list";

import type { SubView } from "../../../../../components/sub-view/types";
import type {
  Color,
  Parameter,
  Place,
  SelectionItem,
  Transition,
} from "@hashintel/petrinaut-core";

const parameterVarNameStyle = css({
  margin: "0",
  fontSize: "xs",
  color: "neutral.s85",
  fontFamily: "mono",
});

const renameInputStyle = css({
  width: "full",
  minWidth: "0",
  fontSize: "sm",
  fontWeight: "medium",
  background: "[transparent]",
  border: "none",
  outline: "none",
  color: "[inherit]",
  padding: "0",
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
  unit?: { measure: ParameterMeasure; unit: TimeUnit },
): { title: string; description: string } => {
  const value = parameter.defaultValue.trim();
  const suffix = unit ? parameterUnitSuffix(unit.measure, unit.unit) : null;
  return {
    title: parameter.name,
    description: `${PARAMETER_TYPE_LABELS[parameter.type]} · default ${
      value === "" ? "not set" : `${value}${suffix ? ` ${suffix}` : ""}`
    }`,
  };
};

/** The Declarations row that names the net's time unit. */
export const timeUnitHoverCard = (
  unit: TimeUnit,
): { title: string; description: string } => ({
  title: "Time unit",
  description: `Every rate and duration in this net is written in ${timeUnitLabels(unit).plural}.`,
});

export interface EntityTreeItem {
  id: string;
  name: string;
  icon?: ComponentType<{ size: number }>;
  iconColor?: string;
  children?: EntityTreeItem[];
  defaultCollapsed?: boolean;
  groupActive?: boolean;
  emptyGroupMessage?: string;
  renderGroupAction?: ComponentType<{ item?: FilterableListItem }>;
  selectionItem?: SelectionItem;
  variableName?: string;
  hoverCard?: { title: string; description: string };
  /** For a node row: the net it belongs to (null = root); for a net group: that net. */
  subnetId?: string | null;
}

export const getEntitySelectionItem = (item: EntityTreeItem): SelectionItem =>
  item.selectionItem ?? { type: "place", id: item.id };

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
 * A net's places then transitions, as flat rows. A place's dot takes the
 * display colour of its token type; uncoloured places keep the neutral dot.
 * A node with a chosen icon shows that icon instead of its shape.
 */
export const nodeItemsOf = (
  net: { places: Place[]; transitions: Transition[]; types: Color[] },
  subnetId: string | null,
): EntityTreeItem[] => [
  ...net.places.map((p) => ({
    id: p.id,
    name: p.name || `Place ${p.id}`,
    icon: isIconName(p.icon) ? makeIcon(p.icon) : PlaceFilledIcon,
    iconColor: net.types.find((t) => t.id === p.colorId)?.displayColor,
    selectionItem: { type: "place" as const, id: p.id },
    subnetId,
  })),
  ...net.transitions.map((t) => ({
    id: t.id,
    name: t.name || `Transition ${t.id}`,
    icon: isIconName(t.icon) ? makeIcon(t.icon) : TransitionFilledIcon,
    selectionItem: { type: "transition" as const, id: t.id },
    subnetId,
  })),
];

/** The active net's nodes as flat rows. */
export function useNodeItems(): EntityTreeItem[] {
  const { activeNet, activeSubnetId } = use(ActiveNetContext);
  return nodeItemsOf(activeNet, activeSubnetId);
}

const ROOT_GROUP_ID = "net-root";
/** How long after a rename starts that blurs count as the menu closing. */
const MENU_CLOSE_GRACE_MS = 400;
const RootNetIcon = makeIcon("diagramProject");
const SubnetIcon = makeIcon("diagramNested");

const netGroupId = (subnetId: string | null) =>
  subnetId === null ? ROOT_GROUP_ID : `net-${subnetId}`;

/** The subnet a net group row stands for; null for the root group. */
export const subnetIdOfGroup = (groupId: string): string | null =>
  groupId === ROOT_GROUP_ID ? null : groupId.replace(/^net-/, "");

/**
 * Which subnet is being renamed inline in the Nodes tree, shared by the
 * group's label (the input) and its menu (the Rename item).
 */
const NetRenameContext = createContext<{
  editingId: string | null;
  setEditingId: (id: string | null) => void;
}>({ editingId: null, setEditingId: () => {} });

const NetRenameProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  return (
    <NetRenameContext value={{ editingId, setEditingId }}>
      {children}
    </NetRenameContext>
  );
};

/** A net group's name; a subnet's turns into a rename input on demand. */
const NetGroupLabel: React.FC<{ item: EntityTreeItem }> = ({ item }) => {
  const { editingId, setEditingId } = use(NetRenameContext);
  const { updateSubnet } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const presentation = usePetrinautPresentation();
  const subnetId = subnetIdOfGroup(item.id);
  const editing = subnetId !== null && editingId === subnetId;
  const [draft, setDraft] = useState(item.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const cancellingRef = useRef(false);
  const startedAtRef = useRef(0);

  useEffect(() => {
    if (editing) {
      startedAtRef.current = Date.now();
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  // The canvas swallows the mousedown that would blur the field (it prevents
  // default to stop text selection), so a press anywhere else commits.
  useEffect(() => {
    if (!editing) {
      return;
    }
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        inputRef.current?.contains(event.target)
      ) {
        return;
      }
      inputRef.current?.blur();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [editing]);

  if (!editing) {
    const canRename =
      subnetId !== null && presentation.showMutationActions && !isReadOnly;
    return (
      <span
        onDoubleClick={
          canRename
            ? (event) => {
                event.stopPropagation();
                setDraft(item.name);
                setEditingId(subnetId);
              }
            : undefined
        }
      >
        {item.name}
      </span>
    );
  }

  const commit = () => {
    if (cancellingRef.current) {
      cancellingRef.current = false;
      return;
    }
    const trimmed = draft.trim();
    if (trimmed && trimmed !== item.name) {
      updateSubnet({ subnetId, update: { name: trimmed } });
    }
    setEditingId(null);
  };

  return (
    <input
      ref={inputRef}
      aria-label={`Rename ${item.name}`}
      className={renameInputStyle}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        // The row menu that started the rename moves focus around as it
        // closes (its content, then its trigger). Those blurs arrive within
        // a few frames of the field appearing and are not the user leaving.
        if (Date.now() - startedAtRef.current < MENU_CLOSE_GRACE_MS) {
          event.currentTarget.focus();
          return;
        }
        commit();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          commit();
        }
        if (event.key === "Escape") {
          cancellingRef.current = true;
          setEditingId(null);
        }
      }}
      onClick={(event) => event.stopPropagation()}
    />
  );
};

/** A subnet header's menu: Rename and Delete. */
const SubnetGroupMenu: React.FC<{ item?: FilterableListItem }> = ({ item }) => {
  const { setEditingId } = use(NetRenameContext);
  const { removeSubnet } = usePetrinautMutations();
  const { activeSubnetId, setActiveSubnetId } = use(ActiveNetContext);
  const isReadOnly = useIsReadOnly();
  const subnetId = item ? subnetIdOfGroup(item.id) : null;
  if (subnetId === null) {
    return null;
  }
  return (
    <RowMenu
      items={[
        {
          id: "rename",
          text: "Rename subnet",
          icon: "pencil",
          disabled: isReadOnly,
          onClick: () => setEditingId(subnetId),
        },
        {
          id: "delete",
          text: "Delete subnet",
          icon: "trash",
          tone: "error",
          disabled: isReadOnly,
          onClick: () => {
            if (activeSubnetId === subnetId) {
              setActiveSubnetId(null);
            }
            removeSubnet({ subnetId });
          },
        },
      ]}
    />
  );
};

/**
 * The Nodes tree: one group per net. Root comes first and starts expanded;
 * each subnet starts collapsed. The group standing for the net on the canvas
 * is marked current. Without subnets the active net's nodes are flat rows.
 */
export function useNetNodeGroups(): EntityTreeItem[] {
  const { petriNetDefinition, extensions } = use(SDCPNContext);
  const { activeSubnetId } = use(ActiveNetContext);
  const { enableNetComponents } = use(UserSettingsContext);
  const presentation = usePetrinautPresentation();
  const flat = useNodeItems();

  if (!(extensions.subnets && enableNetComponents)) {
    return flat;
  }

  const mutations = presentation.showMutationActions;
  return [
    {
      id: ROOT_GROUP_ID,
      name: "Root",
      icon: RootNetIcon,
      subnetId: null,
      groupActive: activeSubnetId === null,
      emptyGroupMessage: "No nodes",
      renderGroupAction: mutations ? AddSubnetAction : undefined,
      children: nodeItemsOf(petriNetDefinition, null),
    },
    ...(petriNetDefinition.subnets ?? []).map(
      (subnet): EntityTreeItem => ({
        id: netGroupId(subnet.id),
        name: subnet.name,
        icon: SubnetIcon,
        subnetId: subnet.id,
        defaultCollapsed: true,
        groupActive: activeSubnetId === subnet.id,
        emptyGroupMessage: "No nodes",
        renderGroupAction: mutations ? SubnetGroupMenu : undefined,
        children: nodeItemsOf(subnet, subnet.id),
      }),
    ),
  ];
}

/** Clicking a net header opens that net on the canvas. */
function useOpenNetGroup() {
  const { setActiveSubnetId } = use(ActiveNetContext);
  return (item: EntityTreeItem) => {
    setActiveSubnetId(subnetIdOfGroup(item.id));
  };
}

/**
 * A node in a net other than the open one: switch the canvas to its net and
 * select it in the same navigation step. Nodes of the open net fall through
 * to the ordinary selection (ranges, toggles).
 */
function useSelectAcrossNets() {
  const { activeSubnetId } = use(ActiveNetContext);
  const { navigateTo } = use(EditorContext);
  return (item: EntityTreeItem) => {
    if (item.subnetId === undefined || item.subnetId === activeSubnetId) {
      return false;
    }
    const selectionItem = getEntitySelectionItem(item);
    navigateTo({
      subnetId: item.subnetId,
      selection: new Map([[selectionItem.id, selectionItem]]),
    });
    return true;
  };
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
  const { unit, measureOf } = useTimeUnit();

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
    // PROTOTYPE: the unit lives in the time-unit context, not the model. One
    // row, nothing to add; selecting it opens the net's properties.
    {
      id: "group-time-unit",
      name: "Time unit",
      emptyGroupMessage: "No time unit",
      children: [
        {
          id: `time-unit-${unit}`,
          name: unit,
          icon: TimeUnitIcon,
          selectionItem: { type: "net" as const, id: NET_SELECTION_ID },
          hoverCard: timeUnitHoverCard(unit),
        },
      ],
    },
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
              hoverCard: parameterHoverCard(p, {
                measure: measureOf(p.id),
                unit,
              }),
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

export const renderEntityItem = (item: EntityTreeItem) => {
  if (item.children !== undefined && item.subnetId !== undefined) {
    return <NetGroupLabel item={item} />;
  }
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

/**
 * Edit-mode "Nodes" tab: every net's places and transitions, grouped by net
 * (Root first, then the subnets), with the net-level actions on the group
 * headers.
 */
export const nodesSubView: SubView = {
  ...createFilterableListSubView<EntityTreeItem>({
    id: "nodes-list",
    title: "Nodes",
    useItems: useNetNodeGroups,
    getSelectionItem: getEntitySelectionItem,
    renderItem: renderEntityItem,
    renderRowMenu: EntityRowMenu,
    emptyMessage: "No nodes yet",
    useActivate: useSelectAcrossNets,
    useActivateGroup: useOpenNetGroup,
    wrap: (content) => <NetRenameProvider>{content}</NetRenameProvider>,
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
