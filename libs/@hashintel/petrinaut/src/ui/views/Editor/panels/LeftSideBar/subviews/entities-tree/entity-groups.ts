import {
  readGroupTree,
  type GroupMemberRef,
  type GroupTreeNode,
  type PetrinautExtensionSettings,
  type SelectionItem,
} from "@hashintel/petrinaut-core";

import {
  ComponentInstanceIcon,
  DifferentialEquationIcon,
  GroupIcon,
  ParameterIcon,
  PlaceIcon,
  TokenTypeIcon,
  TransitionIcon,
} from "../../../../../../shared/entity-icons";

import type { ActiveNetDefinition } from "../../../../../../../react/document/active-net-context";
import type { ComponentType } from "react";

/** An entity of a net as the sidebar lists it: a row of the tree, a result of the search. */
export interface EntityItem {
  id: string;
  type:
    | "place"
    | "transition"
    | "componentInstance"
    | "group"
    | "type"
    | "differentialEquation"
    | "parameter";
  name: string;
  iconColor?: string;
  variableName?: string;
  /**
   * How many groups of nodes the row is nested in: it is indented that far.
   * Absent for a row in no group.
   */
  depth?: number;
  /** The group of nodes that holds the row. Absent for a row in no group. */
  groupId?: string;
}

/** The row of a group of nodes: it holds the rows listed under it, one level in. */
export type NodeGroupItem = EntityItem & { type: "group" };

export const isNodeGroup = (item: EntityItem): item is NodeGroupItem =>
  item.type === "group";

/** A row a group of nodes can hold: a node of the net, or another group. */
export const groupMemberOf = (item: EntityItem): GroupMemberRef | null =>
  item.type === "place" ||
  item.type === "transition" ||
  item.type === "componentInstance" ||
  item.type === "group"
    ? { type: item.type, id: item.id }
    : null;

export type EntityGroupId =
  | "group-nodes"
  | "group-types"
  | "group-equations"
  | "group-parameters";

/** A collapsible header row of the tree with the entities below it. */
export interface EntityGroup {
  id: EntityGroupId;
  name: string;
  /** Shown in place of the rows while the group has none. */
  emptyGroupMessage: string;
  /** Shown at the right of the header, such as an add button. */
  action?: ComponentType;
  children: EntityItem[];
}

export const entityIcons: Record<
  EntityItem["type"],
  ComponentType<{ size: number }>
> = {
  place: PlaceIcon,
  transition: TransitionIcon,
  componentInstance: ComponentInstanceIcon,
  group: GroupIcon,
  type: TokenTypeIcon,
  differentialEquation: DifferentialEquationIcon,
  parameter: ParameterIcon,
};

export const selectionItemOf = ({ type, id }: EntityItem): SelectionItem => ({
  type,
  id,
});

/**
 * The rows of `entities` in sight: all of them but those under a group of
 * nodes that is closed in the list. A row is under the nearest row above it
 * that is a group and less deep.
 */
export const entitiesInSight = (
  entities: EntityItem[],
  collapsedGroups: ReadonlySet<string>,
): EntityItem[] => {
  if (collapsedGroups.size === 0) {
    return entities;
  }
  const inSight: EntityItem[] = [];
  let closedDepth: number | null = null;
  for (const entity of entities) {
    const depth = entity.depth ?? 0;
    if (closedDepth !== null && depth > closedDepth) {
      continue;
    }
    closedDepth =
      isNodeGroup(entity) && collapsedGroups.has(entity.id) ? depth : null;
    inSight.push(entity);
  }
  return inSight;
};

/**
 * The groups of nodes among `groupIds` with every group nested in them, by
 * id: where none of those groups can be moved to.
 */
export const groupsWithin = (
  entities: EntityItem[],
  groupIds: ReadonlySet<string>,
): Set<string> => {
  const within = new Set<string>();
  let outerDepth: number | null = null;
  for (const entity of entities) {
    const depth = entity.depth ?? 0;
    if (outerDepth !== null && depth <= outerDepth) {
      outerDepth = null;
    }
    if (!isNodeGroup(entity)) {
      continue;
    }
    if (outerDepth !== null) {
      within.add(entity.id);
    } else if (groupIds.has(entity.id)) {
      within.add(entity.id);
      outerDepth = depth;
    }
  }
  return within;
};

/**
 * The entities each group mounts with the list, in the order of `groups`: the
 * first `limit` entities in sight, from the top. A collapsed group shows none
 * of its entities, so none of them counts and none mounts.
 */
export const entitiesMountedFirst = (
  groups: EntityGroup[],
  collapsedGroups: ReadonlySet<string>,
  limit: number,
): EntityItem[][] => {
  let rowsLeft = limit;
  return groups.map((group) => {
    const entities = collapsedGroups.has(group.id)
      ? []
      : entitiesInSight(group.children, collapsedGroups).slice(0, rowsLeft);
    rowsLeft -= entities.length;
    return entities;
  });
};

type NodeLists = Pick<
  ActiveNetDefinition,
  "places" | "transitions" | "componentInstances" | "groups"
>;

/**
 * The nodes of a net as rows: its groups first, each followed by the groups
 * and then the nodes it holds, one level in, then the nodes in no group. In
 * a group as outside one, places come before transitions and those before
 * component instances.
 */
const nodeRows = (
  { places, transitions, componentInstances, groups }: NodeLists,
  listsInstances: boolean,
): EntityItem[] => {
  const nodes: EntityItem[] = [
    ...places.map((place) => ({
      id: place.id,
      type: "place" as const,
      name: place.name || `Place ${place.id}`,
    })),
    ...transitions.map((transition) => ({
      id: transition.id,
      type: "transition" as const,
      name: transition.name || `Transition ${transition.id}`,
    })),
    ...(listsInstances ? componentInstances : []).map((instance) => ({
      id: instance.id,
      type: "componentInstance" as const,
      name: instance.name || `Instance ${instance.id}`,
    })),
  ];
  if (groups.length === 0) {
    return nodes;
  }

  const tree = readGroupTree({
    places,
    transitions,
    componentInstances,
    groups,
  });
  const nodesByGroup = new Map<string, EntityItem[]>();
  const loose: EntityItem[] = [];
  for (const node of nodes) {
    const holder = tree.groupOfNode.get(node.id);
    if (holder === undefined) {
      loose.push(node);
    } else {
      const depth = holder.depth + 1;
      const held = nodesByGroup.get(holder.group.id) ?? [];
      held.push({ ...node, depth, groupId: holder.group.id });
      nodesByGroup.set(holder.group.id, held);
    }
  }

  const rowsOf = ({
    group,
    depth,
    parent,
    groups: nested,
  }: GroupTreeNode): EntityItem[] => [
    {
      id: group.id,
      type: "group",
      name: group.name,
      ...(parent === null ? {} : { depth, groupId: parent.group.id }),
    },
    ...nested.flatMap(rowsOf),
    ...(nodesByGroup.get(group.id) ?? []),
  ];

  return [...tree.roots.flatMap(rowsOf), ...loose];
};

/**
 * The entities of a net in the order the sidebar lists them, under the groups
 * the document's extensions allow.
 */
export const entityGroups = (
  {
    places,
    transitions,
    componentInstances = [],
    groups = [],
    types,
    differentialEquations,
    parameters,
  }: Pick<
    ActiveNetDefinition,
    "places" | "transitions" | "types" | "differentialEquations" | "parameters"
  > &
    Partial<NodeLists>,
  extensions: PetrinautExtensionSettings,
): EntityGroup[] => [
  {
    id: "group-nodes",
    name: "Nodes",
    emptyGroupMessage: "No nodes",
    children: nodeRows(
      { places, transitions, componentInstances, groups },
      extensions.components,
    ),
  },
  ...(extensions.colors
    ? [
        {
          id: "group-types" as const,
          name: "Token Types",
          emptyGroupMessage: "No token types",
          children: types.map((type) => ({
            id: type.id,
            type: "type" as const,
            name: type.name,
            iconColor: type.displayColor,
          })),
        },
      ]
    : []),
  ...(extensions.colors && extensions.dynamics
    ? [
        {
          id: "group-equations" as const,
          name: "Differential Equations",
          emptyGroupMessage: "No differential equations",
          children: differentialEquations.map((equation) => ({
            id: equation.id,
            type: "differentialEquation" as const,
            name: equation.name,
          })),
        },
      ]
    : []),
  ...(extensions.parameters
    ? [
        {
          id: "group-parameters" as const,
          name: "Parameters",
          emptyGroupMessage: "No parameters",
          children: parameters.map((parameter) => ({
            id: parameter.id,
            type: "parameter" as const,
            name: parameter.name,
            variableName: parameter.variableName,
          })),
        },
      ]
    : []),
];
