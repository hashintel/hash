import { createContext, type Dispatch, type SetStateAction } from "react";

export type NotificationTone = "error" | "neutral" | "success" | "warning";

export type AddNotificationInput = {
  /** Names the notification: one still on screen under this id is not shown again. */
  id?: string;
  /** A button on the notification; clicking it runs `onClick` and dismisses it. */
  action?: { label: string; onClick: () => void };
  detail?: string;
  message: string;
  tone?: NotificationTone;
  /**
   * How long it stays, in milliseconds. `Infinity` keeps it until it is
   * dismissed, which an error is whatever this says.
   */
  durationMs?: number;
  /** Where the action sits: `singleLine` keeps it beside the message instead of wrapping it below. */
  layout?: "auto" | "singleLine";
  /**
   * Keeps the notification through a switch of net, which clears the others.
   * For a notice about the net that opens, added while the last one closes.
   */
  outlivesNetSwitch?: boolean;
};

export type NotificationsContextValue = {
  addNotification: (notification: AddNotificationInput) => string;
};

export const NotificationsContext = createContext<NotificationsContextValue>({
  addNotification: () => "",
});

/** A notification on screen, under the id it was given or took. */
export type ShownNotification = AddNotificationInput & { id: string };

/**
 * The notifications that outlive a switch of net, which `NotificationsKeeper`
 * holds above the provider. Null without a keeper: the provider then holds
 * every notification itself.
 */
export const KeptNotificationsContext = createContext<{
  notifications: ShownNotification[];
  setNotifications: Dispatch<SetStateAction<ShownNotification[]>>;
} | null>(null);
