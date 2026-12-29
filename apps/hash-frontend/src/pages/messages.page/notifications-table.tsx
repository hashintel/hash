import {
  styled,
  Table as MuiTable,
  TableBody,
  TableCell as MuiTableCell,
  tableCellClasses,
  TableHead,
  TableRow as MuiTableRow,
  tableRowClasses,
  Typography,
} from "@mui/material";
import {
  differenceInDays,
  differenceInMinutes,
  format,
  isThisYear,
  isToday,
} from "date-fns";
import { useCallback, useMemo } from "react";

import { extractDraftIdFromEntityId } from "@blockprotocol/type-system";
import { Banner } from "@hashintel/ds-components";
import { simplifyProperties } from "@local/hash-isomorphic-utils/simplify-properties";

import { useNotificationCount } from "../../shared/notification-count-context";
import { Button, Link } from "../../shared/ui";
import { InboxEmptyState } from "../shared/inbox-empty-state";
import { useNotificationsWithLinks } from "./notifications-with-links-context";
import { useNotificationTarget } from "./use-notification-target";

import type {
  EntityMentionNotification,
  GraphChangeNotification,
  Notification,
  PageRelatedNotification,
} from "./notifications-with-links-context";
import type { FunctionComponent, ReactNode } from "react";

const Table = styled(MuiTable)(({ theme }) => ({
  borderCollapse: "separate",
  borderSpacing: 0,
  background: theme.palette.common.white,
  borderRadius: "8px",
  borderColor: theme.palette.gray[30],
  borderStyle: "solid",
  borderWidth: 1,
  overflow: "hidden",
}));

const TableRow = styled(MuiTableRow)(() => ({
  [`&:last-of-type .${tableCellClasses.body}`]: {
    borderBottom: "none",
  },
  [`&:first-of-type .${tableCellClasses.head}`]: {
    "&:first-of-type": {
      borderTopLeftRadius: "8px",
    },
    "&:last-of-type": {
      borderTopRightRadius: "8px",
    },
  },
  [`&:last-of-type .${tableCellClasses.body}`]: {
    "&:first-of-type": {
      borderBottomLeftRadius: "8px",
    },
    "&:last-of-type": {
      borderBottomRightRadius: "8px",
    },
  },
}));

const TableCell = styled(MuiTableCell)(({ theme }) => ({
  whiteSpace: "nowrap",
  border: 0,
  borderStyle: "solid",
  borderColor: theme.palette.gray[20],
  borderBottomWidth: 1,
  borderRightWidth: 1,
  padding: theme.spacing(0.5, 1.5),
  [`&.${tableCellClasses.head}`]: {
    fontSize: 13,
    fontWeight: 600,
    color: theme.palette.common.black,
  },
  [`&.${tableCellClasses.body}`]: {
    fontSize: 14,
    fontWeight: 500,
    color: theme.palette.gray[90],
  },
  "&:last-of-type": {
    borderRightWidth: 0,
  },
}));

const NotificationTarget = ({
  children,
  handleNotificationClick,
  targetHref,
}: {
  children: ReactNode;
  handleNotificationClick: () => void;
  targetHref?: string;
}) =>
  targetHref ? (
    <Link noLinkStyle href={targetHref} onClick={handleNotificationClick}>
      {children}
    </Link>
  ) : (
    <span>{children}</span>
  );

const GraphChangeNotificationContent = ({
  notification,
  handleNotificationClick,
  targetHref,
}: {
  notification: GraphChangeNotification;
  handleNotificationClick: () => void;
  targetHref?: string;
}) => {
  const { occurredInEntityLabel, occurredInEntity, operation } = notification;

  return (
    <Typography component="span">
      HASH AI {operation}d{" "}
      <NotificationTarget
        handleNotificationClick={handleNotificationClick}
        targetHref={targetHref}
      >
        {occurredInEntityLabel}
      </NotificationTarget>{" "}
      {extractDraftIdFromEntityId(occurredInEntity.metadata.recordId.entityId)
        ? "as draft"
        : ""}
    </Typography>
  );
};

const PageRelatedNotificationContent = ({
  notification,
  handleNotificationClick,
  targetHref,
}: {
  notification: PageRelatedNotification;
  handleNotificationClick: () => void;
  targetHref?: string;
}) => {
  const { kind, triggeredByUser, occurredInEntity } = notification;

  const pageTitle = useMemo(() => {
    const { title } = simplifyProperties(occurredInEntity.properties);

    return title;
  }, [occurredInEntity]);

  return (
    <>
      <Link noLinkStyle href={`/@${triggeredByUser.shortname}`}>
        {triggeredByUser.displayName}
      </Link>{" "}
      {kind === "new-comment"
        ? "commented on "
        : kind === "comment-reply"
          ? "replied to your comment on "
          : kind === "page-mention"
            ? "mentioned you in "
            : "mentioned you in a comment on "}
      <NotificationTarget
        handleNotificationClick={handleNotificationClick}
        targetHref={targetHref}
      >
        {pageTitle}
      </NotificationTarget>
    </>
  );
};

const EntityMentionNotificationContent = ({
  notification,
  handleNotificationClick,
  targetHref,
}: {
  notification: EntityMentionNotification;
  handleNotificationClick: () => void;
  targetHref?: string;
}) => {
  const isParticipationUpdate =
    notification.kind === "opportunity-status-participation";
  const isOpportunityStatusUpdate =
    notification.kind === "opportunity-status-mention" || isParticipationUpdate;

  return (
    <>
      <Link noLinkStyle href={`/@${notification.triggeredByUser.shortname}`}>
        {notification.triggeredByUser.displayName}
      </Link>{" "}
      {isParticipationUpdate
        ? "added an update to "
        : isOpportunityStatusUpdate
          ? "mentioned you in an update to "
          : "mentioned you in "}
      <NotificationTarget
        handleNotificationClick={handleNotificationClick}
        targetHref={targetHref}
      >
        {isOpportunityStatusUpdate
          ? (notification.opportunityLabel ?? "an opportunity")
          : notification.occurredInEntityLabel}
      </NotificationTarget>
    </>
  );
};

const NotificationRow: FunctionComponent<{ notification: Notification }> = ({
  notification,
}) => {
  const { markNotificationAsRead } = useNotificationCount();
  const { refetch } = useNotificationsWithLinks();

  const handleNotificationClick = useCallback(async () => {
    await markNotificationAsRead({
      notificationEntityId: notification.entity.entityId,
    });
    refetch();
  }, [markNotificationAsRead, notification, refetch]);

  const targetHref = useNotificationTarget(notification);

  const humanReadableCreatedAt = useMemo(() => {
    const now = new Date();

    const createdAtTimestamp =
      notification.kind === "graph-change"
        ? (notification.occurredInEntityEditionTimestamp ??
          notification.entity.metadata.provenance.createdAtDecisionTime)
        : notification.entity.metadata.provenance.createdAtDecisionTime;

    const createdAt = new Date(createdAtTimestamp);

    const numberOfMinutesAgo = differenceInMinutes(now, createdAt);

    if (numberOfMinutesAgo < 1) {
      return "Just now";
    }

    if (isToday(createdAt)) {
      if (numberOfMinutesAgo < 60) {
        return `${numberOfMinutesAgo} minute${
          numberOfMinutesAgo > 1 ? "s" : ""
        } ago`;
      }
      const numberOfHoursAgo = Math.floor(numberOfMinutesAgo / 60);
      return `${numberOfHoursAgo} hour${numberOfHoursAgo > 1 ? "s" : ""} ago`;
    }
    const numberOfDaysAgo = differenceInDays(now, createdAt);

    if (numberOfDaysAgo < 7) {
      return format(createdAt, "h:mma iiii"); // "12:00AM Monday"
    }

    if (isThisYear(createdAt)) {
      return format(createdAt, "h:mma MMMM do"); // "12:00AM October 27th"
    }

    return format(createdAt, "h:mma MMMM do, yyyy"); // "12:00AM December 24th, 2022"
  }, [notification]);

  return (
    <TableRow
      sx={{
        background: notification.readAt
          ? ({ palette }) => palette.gray[20]
          : undefined,
        opacity: notification.readAt ? 0.6 : 1,
      }}
    >
      <TableCell
        sx={{
          [`&.${tableCellClasses.body}`]: {
            color: ({ palette }) => palette.gray[70],
          },
        }}
      >
        {humanReadableCreatedAt}
      </TableCell>
      <TableCell
        sx={{
          a: {
            fontWeight: 600,
            color: ({ palette }) => palette.blue[70],
            "&:hover": { color: ({ palette }) => palette.blue[90] },
          },
        }}
      >
        {notification.kind === "graph-change" ? (
          <GraphChangeNotificationContent
            notification={notification}
            handleNotificationClick={handleNotificationClick}
            targetHref={targetHref}
          />
        ) : notification.kind === "entity-mention" ||
          notification.kind === "opportunity-status-mention" ||
          notification.kind === "opportunity-status-participation" ? (
          <EntityMentionNotificationContent
            handleNotificationClick={handleNotificationClick}
            notification={notification}
            targetHref={targetHref}
          />
        ) : (
          <PageRelatedNotificationContent
            handleNotificationClick={handleNotificationClick}
            notification={notification}
            targetHref={targetHref}
          />
        )}
      </TableCell>
      <TableCell sx={{ display: "flex", columnGap: 1 }}>
        {targetHref ? (
          <Button href={targetHref} onClick={handleNotificationClick} size="xs">
            {notification.kind === "new-comment" ||
            notification.kind === "comment-reply" ||
            notification.kind === "comment-mention"
              ? "View comment"
              : notification.kind === "opportunity-status-mention" ||
                  notification.kind === "opportunity-status-participation"
                ? "View update"
                : notification.kind === "graph-change" ||
                    notification.kind === "entity-mention"
                  ? "View entity"
                  : "View page"}
          </Button>
        ) : null}
        {notification.readAt ? null : (
          <Button
            variant="tertiary"
            size="xs"
            onClick={handleNotificationClick}
          >
            Mark as read
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
};

export const NotificationsTable = () => {
  const { notifications, error, refetch } = useNotificationsWithLinks();

  if (!notifications?.length) {
    if (error) {
      return (
        <Banner tone="error" role="alert">
          <Banner.Title as="h3">Couldn’t load messages</Banner.Title>
          <Banner.Actions>
            <Banner.ActionButton onClick={() => refetch()}>
              Try again
            </Banner.ActionButton>
          </Banner.Actions>
        </Banner>
      );
    }
    return notifications ? <InboxEmptyState page="messages" /> : null;
  }

  return (
    <>
      <Typography variant="h5" sx={{ mt: 3, mb: 4 }}>
        Messages
      </Typography>
      <Table>
        <TableHead>
          <TableRow>
            <TableCell variant="head" sx={{ width: "auto" }}>
              When
            </TableCell>
            <TableCell variant="head" sx={{ width: "100%" }}>
              Title
            </TableCell>
            <TableCell variant="head" sx={{ width: "auto" }}>
              Actions
            </TableCell>
          </TableRow>
        </TableHead>
        <TableBody
          sx={{
            [`> .${tableRowClasses.root}:last-of-type > .${tableCellClasses.root}`]:
              {
                borderBottomWidth: 0,
              },
          }}
        >
          {notifications.map((notification) => (
            <NotificationRow
              key={notification.entity.metadata.recordId.entityId}
              notification={notification}
            />
          ))}
        </TableBody>
      </Table>
    </>
  );
};
