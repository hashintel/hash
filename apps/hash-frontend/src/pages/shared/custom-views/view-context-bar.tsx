import { ListItemIcon, ListItemText } from "@mui/material";
import { useContext } from "react";

import { Icon } from "@hashintel/ds-components";

import { MenuItem } from "../../../shared/ui/menu-item";
import { EntityTypeTabContext } from "../entity-type-page/entity-type-tab-context";
import { EntityEditorTabContext } from "../entity/shared/entity-editor-tab-context";
import { TopContextBar, useContextBarActionsContext } from "../top-context-bar";

import type { ComponentProps } from "react";

const EditMenuItem = ({
  label,
  onEdit,
}: {
  label: string;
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
  ...props
}: Omit<ComponentProps<typeof TopContextBar>, "sx"> & {
  kind: "entity" | "type";
  slidePath?: string;
  hideViewAction?: boolean;
}) => {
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
  const actions =
    !hideViewAction && group && views && !views.editing
      ? [
          <EditMenuItem
            key="edit-view"
            label={`Edit '${active.name}' view`}
            onEdit={() => views.start(group, active, false, slidePath)}
          />,
          ...actionMenuItems,
        ]
      : actionMenuItems;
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
