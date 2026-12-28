/**
 * How many turns each HASH user may start a minute, since every turn costs
 * model spend. Which requests start a turn, and how a refusal is answered,
 * are the host's.
 */

/**
 * Turn submissions each actor may make per minute. A person typing messages
 * or answering the agent stays far below it; a runaway script or loop does
 * not.
 */
export const turnSubmissionsPerMinute = 30;

const windowMs = 60_000;

/** Each actor's current window: how many turns it has started, and when the window ends. */
export type TurnWindows = Map<
  string,
  { count: number; readonly resetsAt: number }
>;

/** Whether an actor may start a turn now, and if not, in how many seconds it may. */
export type TurnAdmission =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterSeconds: number };

/**
 * Counts each actor's turns in fixed one-minute windows: the first turn
 * after a window ends opens the next. A turn past `turnSubmissionsPerMinute`
 * is refused, with the seconds left in its window, and not counted. Call it
 * only for a request that starts a turn, after the host has authenticated
 * the actor and checked the request, so a refused request is never counted.
 *
 * The windows live in this process's memory, so an actor can start up to the
 * limit on each server task running at the time, old and new alike during a
 * deploy. Spend stays bounded by the limit times the task count. Pass one
 * `windows` to every budget that counts the same turns; a budget for other
 * requests takes its own, so the two never share a count.
 */
export const hashTurnBudget = ({
  windows = new Map(),
}: { readonly windows?: TurnWindows } = {}): ((
  actorKey: string,
) => TurnAdmission) => {
  return (actorKey) => {
    const now = Date.now();
    let window = windows.get(actorKey);
    if (window === undefined || window.resetsAt <= now) {
      for (const [key, entry] of windows) {
        if (entry.resetsAt <= now) {
          windows.delete(key);
        }
      }
      window = { count: 0, resetsAt: now + windowMs };
      windows.set(actorKey, window);
    }
    if (window.count >= turnSubmissionsPerMinute) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((window.resetsAt - now) / 1000),
      };
    }
    window.count += 1;
    return { allowed: true };
  };
};
