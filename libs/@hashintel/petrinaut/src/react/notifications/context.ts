import { createContext } from "react";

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
   * Keeps the notification through the next switch of net, which clears the
   * others. For a notice about the net that opens, added while the last one
   * closes. It goes when that net closes in turn.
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
 * The notifications `NotificationsKeeper` holds above the provider, which a
 * switch of net remounts. Null without a keeper: the provider then holds its
 * notifications itself, and none outlives it.
 */
export const KeptNotificationsContext = createContext<{
  /** The net that is open. */
  net: string;
  notifications: ShownNotification[];
  /**
   * Shows `notification`, unless one is on screen under its id: it is then
   * shown after a switch of net that it outlives and the other does not.
   * `addedIn` is the net that was open where the caller rendered.
   */
  add: (notification: ShownNotification, addedIn: string) => void;
  remove: (id: string) => void;
} | null>(null);
