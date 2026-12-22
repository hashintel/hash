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

/** A notification the keeper holds, with the net that was open when it was added. */
type HeldNotification = ShownNotification & { addedIn: string };

const without = <Notification extends ShownNotification>(
  notifications: Notification[],
  id: string,
): Notification[] =>
  notifications.filter((notification) => notification.id !== id);

const outlives = ({ outlivesNetSwitch }: ShownNotification): boolean =>
  outlivesNetSwitch === true;

/**
 * Holds the notifications above the `NotificationsProvider`, which a switch
 * of net remounts. `net` names the net that is open. When it changes, the
 * keeper drops every notification but the ones added with
 * `outlivesNetSwitch` while the net that closes was open: such a notice is
 * about the net that opens, and it goes when that net closes in turn.
 *
 * One id is shown once. It can be held twice, once to outlive a switch and
 * once not: the first added is shown, and the one that outlives the switch
 * is shown after it.
 */
export const NotificationsKeeper = ({
  net,
  children,
}: {
  net: string;
  children: ReactNode;
}) => {
  const [held, setHeld] = useState<{
    net: string;
    notifications: HeldNotification[];
  }>({ net, notifications: [] });
  if (net !== held.net) {
    setHeld({
      net,
      notifications: held.notifications.filter(
        (notification) =>
          outlives(notification) && notification.addedIn === held.net,
      ),
    });
  }

  const add = (notification: ShownNotification, addedIn: string) =>
    setHeld((previous) =>
      // A caller that rendered in a net that has closed adds only a notice
      // about the net that opened.
      (addedIn !== previous.net && !outlives(notification)) ||
      previous.notifications.some(
        (other) =>
          other.id === notification.id &&
          outlives(other) === outlives(notification),
      )
        ? previous
        : {
            ...previous,
            notifications: [
              ...previous.notifications,
              { ...notification, addedIn },
            ],
          },
    );
  const remove = (id: string) =>
    setHeld((previous) => ({
      ...previous,
      notifications: without(previous.notifications, id),
    }));

  return (
    <KeptNotificationsContext
      value={{
        net,
        notifications: held.notifications.filter(
          ({ id }, index, all) =>
            all.findIndex((other) => other.id === id) === index,
        ),
        add,
        remove,
      }}
    >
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
  // Under a keeper every notification is the keeper's, so one id shows once
  // whether or not it is to outlive a switch of net. Without one the
  // provider holds them, and nothing outlives it.
  const [own, setOwn] = useState<ShownNotification[]>([]);
  const notifications = keeper?.notifications ?? own;

  const removeNotification = (id: string) => {
    if (keeper === null) {
      setOwn((previous) => without(previous, id));
    } else {
      keeper.remove(id);
    }
  };

  const addNotification = (input: AddNotificationInput) => {
    const id = input.id ?? `notification-${nextNotificationId}`;
    nextNotificationId += 1;
    const notification = { ...input, id };
    if (keeper === null) {
      setOwn((previous) =>
        previous.some((shown) => shown.id === id)
          ? previous
          : [...previous, notification],
      );
    } else {
      keeper.add(notification, keeper.net);
    }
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
