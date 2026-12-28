import { useTheme } from "@mui/material";

import { HashInlineIcon } from "@hashintel/design-system";

import { useNotificationCount } from "../../notification-count-context";
import { HeaderIconButtonWithCount } from "./shared/header-icon-button-with-count";

import type { FunctionComponent } from "react";

const faBell = { icon: "bell" } as const;

export const MessagesLink: FunctionComponent = () => {
  const theme = useTheme();

  const { numberOfUnreadNotifications } = useNotificationCount();

  return (
    <HeaderIconButtonWithCount
      tooltip="Messages"
      href="/messages"
      aria-label={
        numberOfUnreadNotifications
          ? `Messages, ${numberOfUnreadNotifications} unread`
          : "Messages"
      }
      icon={
        <HashInlineIcon icon={faBell} sx={{ color: theme.palette.blue[70] }} />
      }
      count={numberOfUnreadNotifications ?? 0}
    />
  );
};
