import { use } from "react";

import { Button, Checkbox, Form, Tooltip } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  readGroupTree,
  validateDisplayName,
  type GroupMemberRef,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../../../react/state/editor-context";
import {
  ComponentInstanceIcon,
  GroupIcon,
  PlaceIcon,
  TransitionIcon,
} from "../../../../../../shared/entity-icons";
import { Section, SectionList } from "../../../../../../shared/section";
import { hintTextStyle } from "../../../../shared/hint-text";
import { UI_MESSAGES } from "../../../../shared/ui-messages";
import { DeleteItemButton } from "../../delete-item-button";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { GroupField } from "../../group-field";
import { fieldsSectionStyle, itemTitleStyle } from "../../styles";
import { useGroup } from "../context";
import { GroupComponentSection } from "./component-section";

const memberListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
});

const memberRowStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minHeight: "8",
  paddingX: "1",
  borderRadius: "md",
  fontSize: "sm",
  _hover: { backgroundColor: "neutral.bg.surface.hover" },
});

/** The tooltip's wrapper is the row's item: it takes the width the row has left. */
const memberTriggerStyle = css({
  flex: "[1]",
  minWidth: "[0]",
});

const memberButtonStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  width: "full",
  // The tooltip's wrapper sets no line height, and the name's
  // `overflow: hidden` would clip descenders at the inherited one.
  lineHeight: "[1.5]",
  padding: "0",
  border: "none",
  background: "[transparent]",
  cursor: "pointer",
  textAlign: "left",
  color: "neutral.s115",
  fontSize: "sm",
  fontWeight: "medium",
});

const memberNameStyle = css({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const memberKindStyle = css({
  whiteSpace: "nowrap",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
});

const memberKinds = {
  place: { label: "place", Icon: PlaceIcon },
  transition: { label: "transition", Icon: TransitionIcon },
  componentInstance: { label: "instance", Icon: ComponentInstanceIcon },
  group: { label: "group", Icon: GroupIcon },
} satisfies Record<GroupMemberRef["type"], unknown>;

const MemberRow = ({
  member,
  name,
  parentId,
}: {
  member: GroupMemberRef;
  name: string;
  /** The group around this one, where a member taken out of it goes. */
  parentId: string | null;
}) => {
  const { selectItem } = useEditorActions();
  const { moveToGroup } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const { label, Icon } = memberKinds[member.type];

  return (
    <div className={memberRowStyle}>
      <Tooltip content="Select on the canvas" className={memberTriggerStyle}>
        <button
          type="button"
          className={memberButtonStyle}
          onClick={() => selectItem(member)}
        >
          <Icon size={12} />
          <span className={memberNameStyle}>{name}</span>
          <span className={cx(hintTextStyle, memberKindStyle)}>{label}</span>
        </button>
      </Tooltip>
      <Button
        aria-label={`Take ${name} out of the group`}
        size="xxs"
        variant="ghost"
        iconName="close"
        disabled={isReadOnly}
        tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : "Take out of group"}
        onClick={() => moveToGroup({ members: [member], groupId: parentId })}
      />
    </div>
  );
};

export const GroupMainContent: React.FC = () => {
  const group = useGroup();
  const { activeNet } = use(ActiveNetContext);
  const { updateGroup } = usePetrinautMutations();
  const { toggleGroupCollapse } = useEditorActions();
  const collapsed = useEditorState((editor) =>
    editor.collapsedGroupIds.has(group.id),
  );

  const held = readGroupTree(activeNet).byId.get(group.id);
  const names = new Map(
    [
      ...activeNet.places,
      ...activeNet.transitions,
      ...activeNet.componentInstances,
      ...activeNet.groups,
    ].map(({ id, name }) => [id, name]),
  );
  const members: GroupMemberRef[] = held
    ? [
        ...held.groups.map((nested) => ({
          type: "group" as const,
          id: nested.group.id,
        })),
        ...held.nodes,
      ]
    : [];

  return (
    <SectionList>
      <Form.Section className={fieldsSectionStyle}>
        <DraftFieldInput
          label="Name"
          sourceId={group.id}
          sourceValue={group.name}
          validate={validateDisplayName}
          onCommit={(name) =>
            updateGroup({ groupId: group.id, update: { name } })
          }
        />
        <DescriptionField
          sourceId={group.id}
          sourceValue={group.description}
          onCommit={(description) =>
            updateGroup({ groupId: group.id, update: { description } })
          }
        />
      </Form.Section>
      <Section title="On the canvas">
        <Checkbox
          size="sm"
          label="Collapsed"
          value={collapsed}
          onChange={() => toggleGroupCollapse(group.id)}
        />
        <div className={hintTextStyle}>
          A collapsed group is drawn as one node. The arcs that cross into it
          end at that node. This is how you see the net, and is not saved with
          it.
        </div>
      </Section>
      <GroupField member={{ type: "group", id: group.id }} title="Nested in" />
      <Section title="In this group">
        <div className={memberListStyle}>
          {members.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              name={names.get(member.id) ?? member.id}
              parentId={held?.parent?.group.id ?? null}
            />
          ))}
        </div>
      </Section>
      <GroupComponentSection key={group.id} />
    </SectionList>
  );
};

export const GroupTitle: React.FC = () => {
  const group = useGroup();
  return <span className={itemTitleStyle}>{group.name}</span>;
};

/**
 * Ungroup keeps what the group holds. Delete takes the nodes in it too, as
 * the Delete key does with a group selected.
 */
export const GroupHeaderActions: React.FC = () => {
  const group = useGroup();
  const { activeNet } = use(ActiveNetContext);
  const { ungroup, deleteItemsByIds } = usePetrinautMutations();
  const { clearSelection, setSelection } = useEditorActions();
  const isReadOnly = useIsReadOnly();

  return (
    <div className={headerActionsStyle}>
      <Button
        size="sm"
        variant="ghost"
        disabled={isReadOnly}
        tooltip={
          isReadOnly
            ? UI_MESSAGES.READ_ONLY_MODE
            : "Remove the group and keep what it holds"
        }
        onClick={() => {
          const held = readGroupTree(activeNet).byId.get(group.id);
          if (ungroup({ groupId: group.id })) {
            const released: GroupMemberRef[] = held
              ? [
                  ...held.nodes,
                  ...held.groups.map((nested) => ({
                    type: "group" as const,
                    id: nested.group.id,
                  })),
                ]
              : [];
            setSelection(new Map(released.map((item) => [item.id, item])));
          }
        }}
      >
        Ungroup
      </Button>
      <DeleteItemButton
        label="Delete group and its nodes"
        onDelete={() => {
          if (deleteItemsByIds({ items: [{ type: "group", id: group.id }] })) {
            clearSelection();
          }
        }}
      />
    </div>
  );
};
