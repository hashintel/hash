import { faBell } from "@fortawesome/free-solid-svg-icons";
import { Tooltip, useTheme } from "@mui/material";

import { FontAwesomeIcon } from "@hashintel/design-system";

import { useNotificationCount } from "../../notification-count-context";
import { Link } from "../../ui";
import { HeaderIconButtonWithCount } from "./shared/header-icon-button-with-count";

import type { FunctionComponent } from "react";

export const NotificationsDropdown: FunctionComponent = () => {
  const theme = useTheme();

  const { numberOfUnreadNotifications } = useNotificationCount();

  return (
    <Tooltip title="Notifications" placement="bottom">
      <Link noLinkStyle href="/notifications" draggable={false}>
        <HeaderIconButtonWithCount
          icon={
            <FontAwesomeIcon
              icon={faBell}
              sx={{ color: theme.palette.blue[70] }}
            />
          }
          count={numberOfUnreadNotifications ?? 0}
        />
      </Link>
    </Tooltip>
  );
};
