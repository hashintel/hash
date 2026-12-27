/**
 * Hono middleware that limits how many turns each HASH user can start, since
 * every turn costs model spend, with the per-actor budget of
 * `@hashintel/brunch-agent/server/http`.
 */
import {
  hashTurnBudget,
  type TurnWindows,
} from "@hashintel/brunch-agent/server/http";

import type { MiddlewareHandler } from "hono";

export type { TurnWindows } from "@hashintel/brunch-agent/server/http";

/**
 * Counts each actor's turn submissions in fixed one-minute windows, answering
 * 429 past the limit. Only a turn submission counts: Flue's `send`, a `POST`
 * to the conversation's instance URL itself. Its sub-routes (`abort`,
 * browser-call claims, leases and settlements), every `GET` and the identity
 * route start no turn and pass uncounted.
 *
 * The windows live in this process's memory, so an actor can start up to the
 * limit on each Brunch task running at the time, old and new alike during a
 * deploy. Spend stays bounded by the limit times the task count, which is
 * what the limit is for; FE-2198 holds a limit shared across tasks.
 *
 * Mounted after the session and ownership checks, so a refused request is
 * never counted.
 */
export const hashTurnLimit = ({
  mountPrefix,
  windows,
}: {
  /** The agent's mount, with its trailing slash. */
  readonly mountPrefix: string;
  readonly windows?: TurnWindows;
}): MiddlewareHandler => {
  const admitTurn = hashTurnBudget({ windows });
  const isTurnSubmission = (method: string, path: string) =>
    method === "POST" &&
    path.startsWith(mountPrefix) &&
    /^[^/]+\/?$/u.test(path.slice(mountPrefix.length));

  return async (context, next) => {
    if (!isTurnSubmission(context.req.method, context.req.path)) {
      await next();
      return;
    }
    const admission = admitTurn(context.get("hashSessionActorKey"));
    if (!admission.allowed) {
      context.header("retry-after", String(admission.retryAfterSeconds));
      return context.json({ error: "too many turns" }, 429);
    }
    await next();
  };
};
