import { ListItemIcon, ListItemText } from "@mui/material";
import { useRouter } from "next/router";
import { useContext } from "react";

import { Icon } from "@hashintel/ds-components";

import { MenuItem } from "../../../shared/ui/menu-item";
import { EntityTypeTabContext } from "../entity-type-page/entity-type-tab-context";
import { EntityEditorTabContext } from "../entity/shared/entity-editor-tab-context";
import { TopContextBar, useContextBarActionsContext } from "../top-context-bar";
import { OpenInNewTabMenuItem } from "../top-context-bar/open-in-new-tab-menu-item";
import { viewTabPath } from "./view-route";

import type { ComponentProps, ReactNode } from "react";

const EditMenuItem = ({
  label,
  onEdit,
}: {
  label: ReactNode;
  onEdit: () => void;
}) => {
  const { closeContextMenu } = useContextBarActionsContext();
  return (
    <MenuItem
      onClick={() => {
        closeContextMenu();
        onEdit();
      }}
    >
      <ListItemIcon>
        <span
          className="hash-ds-root"
          style={{
            display: "flex",
            background: "transparent",
            color: "inherit",
          }}
        >
          <Icon name="pencil" size="sm" />
        </span>
      </ListItemIcon>
      <ListItemText sx={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
        {label}
      </ListItemText>
    </MenuItem>
  );
};

export const ViewContextBar = ({
  kind,
  slidePath,
  actionMenuItems = [],
  hideViewAction,
  hideOpenInNew,
  canEditItem,
  onEditType,
  ...props
}: Omit<ComponentProps<typeof TopContextBar>, "sx"> & {
  kind: "entity" | "type";
  slidePath?: string;
  hideViewAction?: boolean;
  hideOpenInNew?: boolean;
  canEditItem?: boolean;
  onEditType?: () => void;
}) => {
  const router = useRouter();
  const type = useContext(EntityTypeTabContext);
  const entity = useContext(EntityEditorTabContext);
  const context = kind === "type" ? type : entity;
  const active = context?.active;
  const views = context?.customViews;
  const group =
    active &&
    views?.groups.find(
      (candidate) => candidate.editable && candidate.views.includes(active),
    );
  const actions = [...actionMenuItems];
  const editorTab = kind === "type" ? "definition" : "overview";
  if (
    canEditItem &&
    context &&
    (onEditType || context.tab !== editorTab) &&
    !views?.editing
  ) {
    actions.unshift(
      <EditMenuItem
        key="edit-item"
        label={kind === "type" ? "Edit type" : "Edit entity"}
        onEdit={() => {
          if (context.tab !== editorTab) {
            if (slidePath) {
              context.setTab(editorTab);
            } else {
              void router.push(viewTabPath(router.asPath, editorTab));
            }
          }
          if (onEditType) {
            // Let the menu restore focus before activating the inline editor.
            requestAnimationFrame(onEditType);
          }
        }}
      />,
    );
  }
  if (!hideViewAction && group && views && !views.editing) {
    actions.unshift(
      <EditMenuItem
        key="edit-view"
        label={
          <>
            Edit <span style={{ fontWeight: 600 }}>{active.name}</span> view
          </>
        }
        onEdit={() => views.start(group, active, false, slidePath)}
      />,
    );
  }
  if (slidePath && !hideOpenInNew) {
    actions.push(
      <OpenInNewTabMenuItem
        key="open-in-new-tab"
        href={viewTabPath(slidePath, active?.id ?? context?.tab)}
      />,
    );
  }
  return (
    <TopContextBar
      {...props}
      actionMenuItems={actions}
      sx={
        slidePath
          ? { pl: 4, pr: "var(--slide-actions-inset)", mt: -0.6 }
          : undefined
      }
    />
  );
};
