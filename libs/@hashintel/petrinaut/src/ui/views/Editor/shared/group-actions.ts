/**
 * What grouping and ungrouping do to a selection, worked out from the net
 * alone so the keyboard, the command palette and the panels agree.
 */

import {
  groupableNodeTypes,
  readGroupTree,
  type GroupedNet,
  type GroupMemberRef,
  type SelectionItem,
  type SelectionMap,
} from "@hashintel/petrinaut-core";

const memberTypes: readonly string[] = [...groupableNodeTypes, "group"];

const isGroupMember = (item: SelectionItem): item is GroupMemberRef =>
  memberTypes.includes(item.type);

/** The items of a selection a group can hold: its nodes and its groups. */
export const groupMembersOf = (selection: SelectionMap): GroupMemberRef[] =>
  [...selection.values()].filter(isGroupMember);

export type UngroupPlan =
  /** Selected groups go, and what they held stays, selected in their stead. */
  | { kind: "dissolve"; groupIds: string[]; released: GroupMemberRef[] }
  /**
   * Selected nodes leave the group they are in, for the group around it: one
   * move per group they end up in, `null` for the top level.
   */
  | {
      kind: "lift";
      moves: { members: GroupMemberRef[]; groupId: string | null }[];
    };

/**
 * What ungrouping a selection does, or `null` when it holds nothing grouped.
 * With a group selected, the selected groups are removed and keep what they
 * hold. Otherwise each selected node that is in a group moves one level out.
 */
export const planUngroup = (
  net: GroupedNet,
  selection: SelectionMap,
): UngroupPlan | null => {
  const tree = readGroupTree(net);
  const members = groupMembersOf(selection);

  const groups = members.flatMap(({ type, id }) =>
    type === "group" ? (tree.byId.get(id) ?? []) : [],
  );
  if (groups.length > 0) {
    const dissolved = new Set(groups.map(({ group }) => group.id));
    return {
      kind: "dissolve",
      groupIds: [...dissolved],
      released: groups.flatMap((group) => [
        ...group.nodes,
        ...group.groups
          .filter((nested) => !dissolved.has(nested.group.id))
          .map((nested) => ({ type: "group" as const, id: nested.group.id })),
      ]),
    };
  }

  const moves = new Map<string | null, GroupMemberRef[]>();
  for (const member of members) {
    const holder = tree.groupOfNode.get(member.id);
    if (holder !== undefined) {
      const destination = holder.parent?.group.id ?? null;
      moves.set(destination, [...(moves.get(destination) ?? []), member]);
    }
  }
  return moves.size === 0
    ? null
    : {
        kind: "lift",
        moves: [...moves].map(([groupId, lifted]) => ({
          groupId,
          members: lifted,
        })),
      };
};
