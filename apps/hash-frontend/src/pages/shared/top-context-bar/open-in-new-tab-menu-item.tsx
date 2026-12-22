import { ListItemIcon, ListItemText } from "@mui/material";

import { ArrowUpRightFromSquareRegularIcon } from "@hashintel/design-system";

import { MenuItem } from "../../../shared/ui/menu-item";
import { useContextBarActionsContext } from "./context-bar-actions-context";

export const OpenInNewTabMenuItem = ({ href }: { href: string }) => {
  const { closeContextMenu } = useContextBarActionsContext();
  return (
    <MenuItem
      onClick={() => {
        window.open(href, "_blank", "noopener");
        closeContextMenu();
      }}
    >
      <ListItemIcon>
        <ArrowUpRightFromSquareRegularIcon
          sx={{ fontSize: 14, fill: "currentColor" }}
        />
      </ListItemIcon>
      <ListItemText>Open in new tab</ListItemText>
    </MenuItem>
  );
};
