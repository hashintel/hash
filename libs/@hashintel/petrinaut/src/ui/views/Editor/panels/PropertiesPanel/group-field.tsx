import { use } from "react";

import { Select, Tooltip } from "@hashintel/ds-components";
import {
  groupAncestors,
  groupSubtree,
  readGroupTree,
  type GroupMemberRef,
  type GroupTreeNode,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../react/document/active-net-context";
import { useIsReadOnly } from "../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../react/editing/use-petrinaut-mutations";
import { Section } from "../../../../shared/section";
import { UI_MESSAGES } from "../../shared/ui-messages";

/** A group by the groups it is nested in, outermost first: `Assembly / Station A`. */
const pathOf = (group: GroupTreeNode): string =>
  [...groupAncestors(group).reverse(), group]
    .map((ancestor) => ancestor.group.name)
    .join(" / ");

/**
 * The group a node or a group is in, as a select that moves it. Nothing is
 * shown in a net without groups: a group starts from a selection, not here.
 */
export const GroupField: React.FC<{
  member: GroupMemberRef;
  /** What the section is called: a node is in a group, a group nested in one. */
  title?: string;
}> = ({ member, title = "Group" }) => {
  const { activeNet } = use(ActiveNetContext);
  const { moveToGroup } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();

  if (activeNet.groups.length === 0) {
    return null;
  }

  const tree = readGroupTree(activeNet);
  const own = member.type === "group" ? tree.byId.get(member.id) : undefined;
  const holder =
    member.type === "group"
      ? (own?.parent ?? null)
      : (tree.groupOfNode.get(member.id) ?? null);
  // A group cannot move into itself or into a group nested in it.
  const excluded = new Set(
    own ? groupSubtree(own).map(({ group }) => group.id) : [],
  );
  const destinations = tree.roots
    .flatMap(groupSubtree)
    .filter(({ group }) => !excluded.has(group.id));

  if (destinations.length === 0) {
    return null;
  }

  return (
    <Section title={title}>
      <Tooltip
        content={UI_MESSAGES.READ_ONLY_MODE}
        disableTooltip={!isReadOnly}
      >
        <Select
          aria-label={title}
          size="sm"
          value={holder?.group.id ?? ""}
          disabled={isReadOnly}
          onChange={(groupId) =>
            moveToGroup({
              members: [member],
              groupId: groupId === "" ? null : groupId,
            })
          }
          items={[
            { value: "", text: "None" },
            ...destinations.map((destination) => ({
              value: destination.group.id,
              text: pathOf(destination),
            })),
          ]}
        />
      </Tooltip>
    </Section>
  );
};
