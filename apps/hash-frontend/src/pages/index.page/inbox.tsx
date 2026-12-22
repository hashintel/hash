import { Box, Stack } from "@mui/material";

import { simplifyProperties } from "@local/hash-isomorphic-utils/simplify-properties";

import { useDraftEntitiesCount } from "../../shared/draft-entities-count-context";
import { CheckRegularIcon } from "../../shared/icons/check-regular-icon";
import { ChevronRightRegularIcon } from "../../shared/icons/chevron-right-regular-icon";
import { EnvelopeRegularIcon } from "../../shared/icons/envelope-regular-icon";
import { UsersRegularIcon } from "../../shared/icons/users-regular-icon";
import { useInvites } from "../../shared/invites-context";
import { useNotificationCount } from "../../shared/notification-count-context";
import { Link } from "../../shared/ui/link";
import { usePendingActionsCount } from "../../shared/use-pending-actions-count";
import { useMyOpenInputRequests } from "../actions.page/approvals/use-my-open-input-requests";
import { useNotificationsWithLinksContextValue } from "../messages.page/notifications-with-links-context";
import { useNotificationTarget } from "../messages.page/use-notification-target";
import {
  DashboardRow,
  DashboardSection,
  SectionStatus,
  ShortDate,
} from "./dashboard-section";

import type { Notification } from "../messages.page/notifications-with-links-context";
import type { ReactNode } from "react";

const InboxHeading = ({
  title,
  href,
  count,
  icon,
}: {
  title: string;
  href: string;
  count?: number;
  icon: ReactNode;
}) => (
  <Link
    noLinkStyle
    href={href}
    sx={{
      display: "block",
      bgcolor: "gray.10",
      color: "gray.80",
      "&:hover, &:focus-visible": { color: "blue.70", bgcolor: "blue.10" },
      "&:focus-visible": { outlineOffset: -2 },
    }}
  >
    <Stack
      direction="row"
      alignItems="center"
      gap={1.25}
      sx={{
        px: 2.25,
        py: 1.5,
        fontWeight: 600,
        fontSize: 14,
        "& svg": { fontSize: 15, fill: "currentColor" },
      }}
    >
      {icon}
      {title}
      {!!count && (
        <Box
          component="span"
          sx={{
            px: 1,
            borderRadius: 5,
            fontSize: 12,
            color: "blue.70",
            bgcolor: "blue.20",
          }}
        >
          {count.toLocaleString()}
        </Box>
      )}
      <Box sx={{ ml: "auto", fontSize: 13, color: "gray.60", fontWeight: 500 }}>
        View all
      </Box>
      <ChevronRightRegularIcon sx={{ maxWidth: 10 }} />
    </Stack>
  </Link>
);

const Actions = () => {
  const count = usePendingActionsCount();
  const { pendingInvites, error, loading } = useInvites();
  const { count: drafts, loading: loadingDrafts } = useDraftEntitiesCount();
  const { approvals, loaded, refreshError } = useMyOpenInputRequests();
  const unavailable =
    error || refreshError || (!loadingDrafts && drafts === undefined);
  const pending = loading || !loaded || loadingDrafts;
  return (
    <Stack>
      <InboxHeading
        title="Actions"
        href="/actions"
        count={count}
        icon={<CheckRegularIcon />}
      />
      {approvals.slice(0, 3).map(({ request, requestKey, flowRunName }) => (
        <DashboardRow
          key={requestKey}
          title={
            request.type === "decision"
              ? request.data.question
              : (request.data.questions[0] ?? "Provide input")
          }
          detail={flowRunName}
          href="/actions"
        />
      ))}
      {pendingInvites
        .slice(0, 3)
        .map(({ invitationEntityId, org, invitedBy, invitedAt }) => (
          <DashboardRow
            key={invitationEntityId}
            icon={<UsersRegularIcon />}
            title={`Join ${org.displayName}`}
            detail={`Invited by ${invitedBy.displayName}`}
            aside={<ShortDate value={invitedAt} />}
            href="/actions"
          />
        ))}
      {!!drafts && (
        <DashboardRow
          title={`Review ${drafts.toLocaleString()} draft ${drafts === 1 ? "entity" : "entities"}`}
          href="/actions"
        />
      )}
      {unavailable ? (
        <SectionStatus>
          Some actions couldn’t load. <Link href="/actions">Check Actions</Link>
        </SectionStatus>
      ) : (
        !count && (
          <SectionStatus loading={pending}>No pending actions</SectionStatus>
        )
      )}
    </Stack>
  );
};

const messageTitle = (message: Notification) => {
  if (message.kind === "graph-change") {
    return `HASH AI ${message.operation}d ${message.occurredInEntityLabel}`;
  }
  const actor = message.triggeredByUser.displayName;
  if ("occurredInEntityLabel" in message) {
    const label = message.opportunityLabel ?? message.occurredInEntityLabel;
    return message.kind === "opportunity-status-participation"
      ? `${actor} added an update to ${label}`
      : `${actor} mentioned you in ${label}`;
  }
  const { title } = simplifyProperties(message.occurredInEntity.properties);
  const verb = {
    "new-comment": "commented on",
    "comment-reply": "replied to your comment on",
    "comment-mention": "mentioned you in a comment on",
    "page-mention": "mentioned you in",
  }[message.kind];
  return `${actor} ${verb} ${title || "an untitled page"}`;
};

const Message = ({ message }: { message: Notification }) => {
  const href = useNotificationTarget(message);
  const { markNotificationAsRead } = useNotificationCount();
  return (
    <DashboardRow
      title={messageTitle(message)}
      href={href ?? "/messages"}
      aside={
        <ShortDate
          value={message.entity.metadata.provenance.createdAtDecisionTime}
        />
      }
      icon={
        !message.readAt && (
          <Box
            component="span"
            aria-label="Unread"
            sx={{
              bgcolor: "blue.60",
              width: 8,
              height: 8,
              borderRadius: "50%",
            }}
          />
        )
      }
      onClick={() => {
        if (href && !message.readAt) {
          void markNotificationAsRead({
            notificationEntityId: message.entity.entityId,
          });
        }
      }}
    />
  );
};

const Messages = () => {
  const { numberOfUnreadNotifications } = useNotificationCount();
  const { notifications, error } = useNotificationsWithLinksContextValue(4);
  return (
    <Stack>
      <InboxHeading
        title="Messages"
        href="/messages"
        count={numberOfUnreadNotifications}
        icon={<EnvelopeRegularIcon />}
      />
      {notifications?.map((message) => (
        <Message key={message.entity.entityId} message={message} />
      ))}
      {error ? (
        <SectionStatus>
          Messages couldn’t load. <Link href="/messages">Check Messages</Link>
        </SectionStatus>
      ) : (
        !notifications?.length && (
          <SectionStatus loading={!notifications}>
            No messages yet
          </SectionStatus>
        )
      )}
    </Stack>
  );
};

export const Inbox = () => (
  <DashboardSection title="Inbox">
    <Actions />
    <Messages />
  </DashboardSection>
);
