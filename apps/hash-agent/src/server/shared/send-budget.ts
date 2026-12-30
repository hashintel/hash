/**
 * How many new sends each actor may make a minute, across its conversations: Brunch's limit for HASH turns, counted here
 * because a send whose commit rolled back is given back. The windows live in this process's memory.
 */
import {
  type TurnAdmission,
  turnSubmissionsPerMinute,
  type TurnWindows,
} from "@hashintel/brunch-agent/server/http";

const windowMs = 60_000;

export type SendReservation =
  | (Extract<TurnAdmission, { allowed: true }> & {
      /** Gives the send back to the window it was counted in, even when a later one is current. Call at most once. */
      readonly refund: () => void;
    })
  | Extract<TurnAdmission, { allowed: false }>;

export type ReserveSend = (actorKey: string) => SendReservation;

/**
 * Counts each actor's sends in fixed one-minute windows: the first send after a window ends opens the next. Reserving
 * is synchronous, so concurrent sends never share a place. `now` is a clock in milliseconds that never goes back.
 */
export const createSendBudget = (
  now: () => number = () => performance.now(),
): ReserveSend => {
  const windows: TurnWindows = new Map();
  return (actorKey) => {
    const at = now();
    let current = windows.get(actorKey);
    if (current === undefined || current.resetsAt <= at) {
      for (const [key, { resetsAt }] of windows) {
        if (resetsAt <= at) {
          windows.delete(key);
        }
      }
      current = { count: 0, resetsAt: at + windowMs };
      windows.set(actorKey, current);
    }
    if (current.count >= turnSubmissionsPerMinute) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((current.resetsAt - at) / 1000),
      };
    }
    const reserved = current;
    reserved.count += 1;
    return {
      allowed: true,
      refund: () => {
        reserved.count -= 1;
      },
    };
  };
};
