/**
 * Hono middleware that names the HASH agent route's actor from the caller's
 * own HASH session, as `@hashintel/brunch-agent/server/http` resolves it:
 * Brunch forwards the session cookie, and no other, to hash-api's
 * `sessionAccount` query and takes the user only from its answer, so a
 * request can only ever act as the user who made it.
 */
import {
  hashSessionActorResolver,
  type SessionActorCache,
} from "@hashintel/brunch-agent/server/http";

import { logger } from "../logger.ts";

import type { MiddlewareHandler } from "hono";

declare module "hono" {
  interface ContextVariableMap {
    /** The actor key the session resolved to. */
    hashSessionActorKey: string;
  }
}

export { hashSessionCookie } from "@hashintel/brunch-agent/server/http";

/**
 * Resolves the request's session to its actor key and puts it on the context
 * for the ownership guard and the identity route: 401 without a session
 * cookie, for one hash-api doesn't sign in, for an account that hasn't
 * completed signup, and for every request when hash-api's address is not
 * configured; 503 when hash-api can't answer. Only a complete account's
 * answer is cached, so finishing signup takes effect on the next request.
 */
export const hashSessionActor = ({
  apiOrigin,
  cache,
}: {
  /** hash-api's origin. Unset or empty refuses the whole route. */
  readonly apiOrigin: string | undefined;
  readonly cache?: SessionActorCache;
}): MiddlewareHandler => {
  const resolve = hashSessionActorResolver({
    apiOrigin,
    cache,
    logWarning: (message, fields) =>
      logger.warn(`[brunch] ${message}`, ...(fields ? [fields] : [])),
  });
  return async (context, next) => {
    const actor = await resolve(context.req.raw);
    if (actor.kind === "unavailable")
      return context.json({ error: "session check unavailable" }, 503);
    if (actor.kind === "refused")
      return context.json({ error: "unauthorized" }, 401);
    context.set("hashSessionActorKey", actor.actorKey);
    await next();
  };
};
