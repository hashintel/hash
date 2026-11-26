/**
 * Groups of a net's nodes, read and edited as a tree.
 *
 * A document stores the tree as parent pointers: the `groupId` of a place, a
 * transition, a component instance or a group names the group it is in. So a
 * node is in one group at most, whatever is written. Two things a pointer can
 * still say wrong are read as absent, by every reader, through
 * {@link readGroupTree}: a `groupId` that names no group of the net, and one
 * that closes a cycle of groups. An edit of the groups writes them out of the
 * document ({@link settleGroups}).
 */

import type {
  ComponentInstance,
  Group,
  ID,
  Place,
  Transition,
} from "../types/sdcpn";

/** The kinds of node a group holds, besides other groups. */
export const groupableNodeTypes = [
  "place",
  "transition",
  "componentInstance",
] as const;

export type GroupableNodeType = (typeof groupableNodeTypes)[number];

/** A node of a net that a group can hold. */
export type GroupNodeRef = { type: GroupableNodeType; id: ID };

/** What a group can hold: a node of its net, or another group of it. */
export type GroupMemberRef = GroupNodeRef | { type: "group"; id: ID };

/** The parts of a net its groups arrange. */
export type GroupedNet = {
  places: Place[];
  transitions: Transition[];
  componentInstances?: ComponentInstance[];
  groups?: Group[];
};

/** A group with what it holds, as {@link readGroupTree} resolves it. */
export type GroupTreeNode = {
  group: Group;
  /** The group it is nested in, `null` at the top level. */
  parent: GroupTreeNode | null;
  /** How many groups it is nested in. */
  depth: number;
  /** The groups directly in it, in document order. */
  groups: GroupTreeNode[];
  /** The nodes directly in it: places, then transitions, then instances. */
  nodes: GroupNodeRef[];
};

export type GroupTree = {
  /** The groups at the top level, in document order. */
  roots: GroupTreeNode[];
  byId: ReadonlyMap<ID, GroupTreeNode>;
  /** The group each grouped node is directly in, by the node's id. */
  groupOfNode: ReadonlyMap<ID, GroupTreeNode>;
};

type GroupMember = { id: ID; groupId?: ID };

/**
 * The group `group` is nested in, as its `groupId` reads: `undefined` when
 * it names no group, or when following the pointers from it leads back to
 * `group`, which is then one of a cycle and reads as a top-level group.
 */
const readParent = (
  group: Group,
  groupById: ReadonlyMap<ID, Group>,
): Group | undefined => {
  const parent =
    group.groupId === undefined ? undefined : groupById.get(group.groupId);
  const visited = new Set<ID>();
  let ancestor = parent;
  while (ancestor !== undefined && !visited.has(ancestor.id)) {
    if (ancestor.id === group.id) {
      return undefined;
    }
    visited.add(ancestor.id);
    ancestor =
      ancestor.groupId === undefined
        ? undefined
        : groupById.get(ancestor.groupId);
  }
  return parent;
};

/**
 * The groups of `net` as a tree. Always a forest, whatever the document
 * holds: see the module comment for the pointers that read as absent.
 */
export const readGroupTree = (net: GroupedNet): GroupTree => {
  const groups = net.groups ?? [];
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const byId = new Map<ID, GroupTreeNode>(
    groups.map((group) => [
      group.id,
      { group, parent: null, depth: 0, groups: [], nodes: [] },
    ]),
  );

  const roots: GroupTreeNode[] = [];
  for (const group of groups) {
    const node = byId.get(group.id)!;
    const parent = readParent(group, groupById);
    const parentNode = parent === undefined ? undefined : byId.get(parent.id);
    if (parentNode === undefined) {
      roots.push(node);
    } else {
      node.parent = parentNode;
      parentNode.groups.push(node);
    }
  }

  const setDepths = (nodes: GroupTreeNode[], depth: number): void => {
    for (const node of nodes) {
      node.depth = depth;
      setDepths(node.groups, depth + 1);
    }
  };
  setDepths(roots, 0);

  const groupOfNode = new Map<ID, GroupTreeNode>();
  const collect = (type: GroupableNodeType, items: GroupMember[]): void => {
    for (const { id, groupId } of items) {
      const node = groupId === undefined ? undefined : byId.get(groupId);
      if (node !== undefined) {
        node.nodes.push({ type, id });
        groupOfNode.set(id, node);
      }
    }
  };
  collect("place", net.places);
  collect("transition", net.transitions);
  collect("componentInstance", net.componentInstances ?? []);

  return { roots, byId, groupOfNode };
};

/** The group and every group nested in it, the group first. */
export const groupSubtree = (node: GroupTreeNode): GroupTreeNode[] => [
  node,
  ...node.groups.flatMap(groupSubtree),
];

/** Every node in the group, at any depth. */
export const groupNodes = (node: GroupTreeNode): GroupNodeRef[] =>
  groupSubtree(node).flatMap(({ nodes }) => nodes);

/** The groups `node` is nested in, from the one that holds it to the top. */
export const groupAncestors = (node: GroupTreeNode): GroupTreeNode[] => {
  const ancestors: GroupTreeNode[] = [];
  for (let parent = node.parent; parent !== null; parent = parent.parent) {
    ancestors.push(parent);
  }
  return ancestors;
};

/**
 * The outermost group among `node` and the groups it is nested in that is
 * collapsed: the one a canvas draws in place of everything inside it.
 * `collapsedIds` names the collapsed groups, which an editor remembers and
 * the document does not hold.
 */
export const outermostCollapsed = (
  node: GroupTreeNode | undefined,
  collapsedIds: ReadonlySet<ID>,
): GroupTreeNode | undefined => {
  let collapsed: GroupTreeNode | undefined;
  for (let current = node ?? null; current !== null; current = current.parent) {
    if (collapsedIds.has(current.group.id)) {
      collapsed = current;
    }
  }
  return collapsed;
};

/** The group that directly holds `member`, `null` at the top level. */
const holderOf = (
  tree: GroupTree,
  member: GroupMemberRef,
): GroupTreeNode | null =>
  member.type === "group"
    ? (tree.byId.get(member.id)?.parent ?? null)
    : (tree.groupOfNode.get(member.id) ?? null);

/**
 * `members` without the ones another member already holds, and without
 * repeats: moving a group moves what is in it.
 */
export const outermostMembers = (
  tree: GroupTree,
  members: readonly GroupMemberRef[],
): GroupMemberRef[] => {
  const groupIds = new Set(
    members.filter(({ type }) => type === "group").map(({ id }) => id),
  );
  const seen = new Set<ID>();
  return members.filter((member) => {
    if (seen.has(member.id)) {
      return false;
    }
    seen.add(member.id);
    for (
      let holder = holderOf(tree, member);
      holder !== null;
      holder = holder.parent
    ) {
      if (groupIds.has(holder.group.id)) {
        return false;
      }
    }
    return true;
  });
};

/**
 * The deepest group that holds every one of `members`, `null` when only the
 * top level does. A new group around them is nested there.
 */
export const commonGroup = (
  tree: GroupTree,
  members: readonly GroupMemberRef[],
): GroupTreeNode | null => {
  let common: GroupTreeNode[] | undefined;
  for (const member of members) {
    const holder = holderOf(tree, member);
    // From the top level down to the holder.
    const path =
      holder === null ? [] : [...groupAncestors(holder).reverse(), holder];
    if (common === undefined) {
      common = path;
    } else {
      const shared = common.findIndex((node, index) => node !== path[index]);
      if (shared !== -1) {
        common = common.slice(0, shared);
      }
    }
  }
  return common?.at(-1) ?? null;
};

/** `Group N`, with the lowest number no group in `groups` goes by. */
export const nextGroupName = (
  groups: readonly Pick<Group, "name">[],
): string => {
  const taken = new Set(groups.map(({ name }) => name));
  for (let index = 1; ; index++) {
    const name = `Group ${index}`;
    if (!taken.has(name)) {
      return name;
    }
  }
};

const membersOfType = (
  net: GroupedNet,
  type: GroupMemberRef["type"],
): GroupMember[] => {
  switch (type) {
    case "place":
      return net.places;
    case "transition":
      return net.transitions;
    case "componentInstance":
      return net.componentInstances ?? [];
    case "group":
      return net.groups ?? [];
  }
};

const describeMember = ({ type, id }: GroupMemberRef): string =>
  `${type === "componentInstance" ? "Component instance" : type[0]!.toUpperCase() + type.slice(1)} ID \`${id}\``;

/** The items of `net` that `members` name. Throws on one the net lacks. */
const requireMembers = (
  net: GroupedNet,
  members: readonly GroupMemberRef[],
): GroupMember[] =>
  members.map((member) => {
    const item = membersOfType(net, member.type).find(
      ({ id }) => id === member.id,
    );
    if (item === undefined) {
      throw new Error(
        `${describeMember(member)} does not exist in the target net.`,
      );
    }
    return item;
  });

/**
 * Writes the group `item` is in: no key at the top level. An item that says
 * so already is left untouched, so an edit records only what it changes.
 */
const setGroup = (item: GroupMember, groupId: ID | null): void => {
  const target = item;
  if (groupId === null) {
    if (target.groupId !== undefined) {
      delete target.groupId;
    }
  } else if (target.groupId !== groupId) {
    target.groupId = groupId;
  }
};

const allMembers = (net: GroupedNet): GroupMember[] => [
  ...net.places,
  ...net.transitions,
  ...(net.componentInstances ?? []),
  ...(net.groups ?? []),
];

/**
 * Leaves the groups of `net` as every reader takes them, in place: a
 * `groupId` that reads as absent is removed, a group that holds no node at
 * any depth is removed with the groups in it, and so is the list once it is
 * empty. Run after an edit that moves or removes members.
 */
export const settleGroups = (net: GroupedNet): void => {
  if (net.groups === undefined) {
    for (const item of allMembers(net)) {
      setGroup(item, null);
    }
    return;
  }

  const tree = readGroupTree(net);
  const emptied = new Set<ID>();
  for (const node of tree.byId.values()) {
    if (groupNodes(node).length === 0) {
      emptied.add(node.group.id);
    }
  }

  for (const group of net.groups) {
    const parent = tree.byId.get(group.id)?.parent ?? null;
    setGroup(group, parent === null ? null : parent.group.id);
  }
  for (const item of [
    ...net.places,
    ...net.transitions,
    ...(net.componentInstances ?? []),
  ]) {
    setGroup(item, tree.groupOfNode.get(item.id)?.group.id ?? null);
  }

  for (let index = net.groups.length - 1; index >= 0; index--) {
    if (emptied.has(net.groups[index]!.id)) {
      net.groups.splice(index, 1);
    }
  }
  if (net.groups.length === 0) {
    const target = net;
    delete target.groups;
  }
};

/**
 * Puts `members` in a new group, in place. The group is nested in the deepest
 * group that holds them all, and a member another member holds stays where
 * it is. Throws on no member, on a member the net lacks and on an id a group
 * of the net already has.
 */
export const addGroupAround = (
  net: GroupedNet,
  { id, name, members }: { id: ID; name?: string; members: GroupMemberRef[] },
): void => {
  if (members.length === 0) {
    throw new Error("A group holds at least one node.");
  }
  requireMembers(net, members);
  const groups = net.groups ?? [];
  if (groups.some((group) => group.id === id)) {
    throw new Error(`Group ID \`${id}\` already exists in the target net.`);
  }

  const tree = readGroupTree(net);
  const moved = outermostMembers(tree, members);
  const parent = commonGroup(tree, moved);

  const group: Group = { id, name: name ?? nextGroupName(groups) };
  if (parent !== null) {
    group.groupId = parent.group.id;
  }
  const target = net;
  target.groups = groups;
  groups.push(group);
  for (const item of requireMembers(net, moved)) {
    setGroup(item, id);
  }
  settleGroups(net);
};

/**
 * Removes a group, in place: what it holds moves to the group it is nested
 * in. Nothing happens for an id no group of the net has.
 */
export const dissolveGroup = (net: GroupedNet, groupId: ID): void => {
  const node = readGroupTree(net).byId.get(groupId);
  if (node === undefined || net.groups === undefined) {
    return;
  }
  const parentId = node.parent?.group.id ?? null;
  for (const item of allMembers(net)) {
    if (item.groupId === groupId) {
      setGroup(item, parentId);
    }
  }
  net.groups.splice(
    net.groups.findIndex(({ id }) => id === groupId),
    1,
  );
  settleGroups(net);
};

/**
 * Moves `members` into the group `groupId`, or to the top level for `null`,
 * in place. A member another member holds stays where it is. Throws on a
 * member or a group the net lacks, and on a group moved into itself or into
 * a group nested in it.
 */
export const moveIntoGroup = (
  net: GroupedNet,
  members: readonly GroupMemberRef[],
  groupId: ID | null,
): void => {
  requireMembers(net, members);
  const tree = readGroupTree(net);
  const destination = groupId === null ? null : tree.byId.get(groupId);
  if (destination === undefined) {
    throw new Error(
      `Group ID \`${groupId}\` does not exist in the target net.`,
    );
  }

  const moved = outermostMembers(tree, members);
  if (destination !== null) {
    const within = new Set(
      [destination, ...groupAncestors(destination)].map(
        ({ group }) => group.id,
      ),
    );
    const holder = moved.find(
      ({ type, id }) => type === "group" && within.has(id),
    );
    if (holder !== undefined) {
      throw new Error(
        `Group ID \`${holder.id}\` cannot move into itself or into a group nested in it.`,
      );
    }
  }

  for (const item of requireMembers(net, moved)) {
    setGroup(item, groupId);
  }
  settleGroups(net);
};
