/**
 * @layerRoot react.notifications
 * @role Shows a short notice from any provider or component, once per id
 */

import { use, useState, type ReactNode } from "react";

import { Toast, Toaster } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  KeptNotificationsContext,
  NotificationsContext,
  type AddNotificationInput,
  type NotificationsContextValue,
  type ShownNotification,
} from "./context";
import { CopyDetailsButton } from "./copy-details-button";

const DEFAULT_NOTIFICATION_DURATION_MS = 3000;

const titleRowStyle = css({
  display: "flex",
  alignItems: "flex-start",
  gap: "1",
});

const titleStyle = css({
  flex: "1",
  minWidth: "0",
});

// Room for a typical two-line detail without rewrapping it.
const detailToastStyle = css({
  "--toast-max-width": "[520px]",
});

const detailStyle = css({
  maxHeight: "[240px]",
  overflow: "auto",
  whiteSpace: "pre-wrap",
});

let nextNotificationId = 0;

/**
 * Holds the notifications that outlive a `NotificationsProvider`. A switch of
 * net remounts the provider, and the notifications it holds go with it. The
 * next provider shows the ones held here.
 */
export const NotificationsKeeper = ({ children }: { children: ReactNode }) => {
  const [notifications, setNotifications] = useState<ShownNotification[]>([]);
  return (
    <KeptNotificationsContext value={{ notifications, setNotifications }}>
      {children}
    </KeptNotificationsContext>
  );
};

export const NotificationsProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const keeper = use(KeptNotificationsContext);
  const [own, setOwn] = useState<ShownNotification[]>([]);
  // One id shows once. Each holder refuses an id it already has, and the
  // same id can still be given to both: once to outlive a switch of net and
  // once not.
  const notifications = [
    ...own,
    ...(keeper?.notifications ?? []).filter(
      (kept) => !own.some((shown) => shown.id === kept.id),
    ),
  ];

  const removeNotification = (id: string) => {
    const without = (previous: ShownNotification[]) =>
      previous.filter((notification) => notification.id !== id);
    setOwn(without);
    keeper?.setNotifications(without);
  };

  const addNotification = (input: AddNotificationInput) => {
    const id = input.id ?? `notification-${nextNotificationId}`;
    nextNotificationId += 1;
    // Without a keeper nothing outlives this provider.
    const setHolder =
      input.outlivesNetSwitch === true && keeper !== null
        ? keeper.setNotifications
        : setOwn;
    setHolder((previous) =>
      previous.some((notification) => notification.id === id)
        ? previous
        : [...previous, { ...input, id }],
    );
    return id;
  };

  const value: NotificationsContextValue = {
    addNotification,
  };

  return (
    <Toaster label="Notifications">
      <NotificationsContext value={value}>
        {children}
        {notifications.map(
          ({
            id,
            action,
            detail,
            durationMs,
            layout,
            message,
            tone = "success",
          }) => {
            // An error stays until dismissed, and so does a notification
            // asked to. Detail is there to be read. Each offers a way out; a
            // plain message clears itself.
            const staysUntilDismissed =
              tone === "error" || durationMs === Infinity;
            const dismissible = detail !== undefined || staysUntilDismissed;
            return (
              <Toast
                key={id}
                id={id}
                tone={tone}
                variant="solid"
                icon={tone !== "neutral"}
                layout={layout}
                className={detail ? detailToastStyle : undefined}
                duration={
                  staysUntilDismissed
                    ? Infinity
                    : (durationMs ?? DEFAULT_NOTIFICATION_DURATION_MS)
                }
                shouldCloseOn={dismissible ? "closeButton" : "none"}
                onStatusChange={({ status }) => {
                  if (status === "exit") {
                    removeNotification(id);
                  }
                }}
              >
                <div className={titleRowStyle}>
                  <Toast.Title className={titleStyle} title={message} />
                  {detail && <CopyDetailsButton detail={detail} />}
                </div>
                {detail && (
                  <Toast.Body className={detailStyle}>{detail}</Toast.Body>
                )}
                {action && (
                  <Toast.Actions
                    actions={
                      <Toast.Action closeToast onClick={action.onClick}>
                        {action.label}
                      </Toast.Action>
                    }
                  />
                )}
              </Toast>
            );
          },
        )}
      </NotificationsContext>
    </Toaster>
  );
};
