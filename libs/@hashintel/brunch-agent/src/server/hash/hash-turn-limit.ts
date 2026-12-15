/**
 * Hono middleware that limits how many requests of one kind each HASH user
 * can make a minute: by default turns, since every turn costs model spend.
 */
import type { Context, MiddlewareHandler } from "hono";

/**
 * Turn submissions each actor may make per minute. A person typing messages
 * or answering the agent stays far below it; a runaway script or loop does
 * not.
 */
export const turnSubmissionsPerMinute = 30;

const windowMs = 60_000;

export type TurnWindows = Map<
  string,
  { count: number; readonly resetsAt: number }
>;

/**
 * Counts each actor's requests of one kind in fixed one-minute windows,
 * answering 429 with `error` and `Retry-After` past `perMinute`. Only a
 * request `isTurnSubmission` names counts. With the defaults it limits turn
 * submissions: the server's reads, stops, browser-call traffic and identity
 * route start no turn and pass uncounted. A limit on another kind of request
 * takes its own `windows`, so the two budgets never share a count. The actor
 * is the one `hashSessionActor` put on the context.
 *
 * The windows live in this process's memory, so an actor can make up to the
 * limit on each server task running at the time, old and new alike during a
 * deploy. Spend stays bounded by the limit times the task count, which is
 * what the limit is for; FE-2198 holds a limit shared across tasks.
 *
 * Mount it after the session and ownership checks, so a refused request is
 * never counted.
 */
export const hashTurnLimit = ({
  isTurnSubmission,
  windows = new Map(),
  perMinute = turnSubmissionsPerMinute,
  error = "too many turns",
}: {
  /** Whether the request counts: by default, whether it submits a turn. */
  readonly isTurnSubmission: (context: Context) => boolean;
  readonly windows?: TurnWindows;
  /** Counted requests each actor may make per minute; `turnSubmissionsPerMinute` by default. */
  readonly perMinute?: number;
  /** The 429's `error`; `"too many turns"` by default. */
  readonly error?: string;
}): MiddlewareHandler => {
  return async (context, next) => {
    if (!isTurnSubmission(context)) return next();
    const actorKey = context.get("hashSessionActorKey");
    const now = Date.now();
    let window = windows.get(actorKey);
    if (window === undefined || window.resetsAt <= now) {
      for (const [key, entry] of windows)
        if (entry.resetsAt <= now) windows.delete(key);
      window = { count: 0, resetsAt: now + windowMs };
      windows.set(actorKey, window);
    }
    if (window.count >= perMinute) {
      context.header(
        "retry-after",
        String(Math.ceil((window.resetsAt - now) / 1000)),
      );
      return context.json({ error }, 429);
    }
    window.count += 1;
    return next();
  };
};
