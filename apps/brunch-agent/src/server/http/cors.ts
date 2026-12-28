import { cors } from "hono/cors";

import { brunchHeaders } from "@hashintel/brunch-agent";
import {
  type CorsOriginListOptions,
  parseCorsAllowedOrigins as parseOriginList,
} from "@hashintel/brunch-agent/server/http";

import { brunchEnv } from "../../env.ts";

import type { MiddlewareHandler } from "hono";

const AGENT_CORS_METHODS = ["GET", "POST", "OPTIONS"];
const AGENT_CORS_REQUEST_HEADERS = [
  "Content-Type",
  brunchHeaders.actor,
  // Temporary, as Brunch reads it: until no browser sends the former name.
  brunchHeaders.legacyPrincipal,
  brunchHeaders.conversation,
];
/**
 * The HASH route's request headers. Its client still sends the actor header,
 * which the route ignores; no HASH client sends the former name.
 */
const HASH_CORS_REQUEST_HEADERS = [
  "Content-Type",
  brunchHeaders.actor,
  brunchHeaders.conversation,
];
/**
 * Response headers a cross-origin browser must be able to read: the
 * durable-streams client reads its next offset, cursor and up-to-date state
 * from the `stream-*` headers, and a conversation's admission names its
 * instance in `location`.
 */
const AGENT_CORS_RESPONSE_HEADERS = [
  "location",
  "stream-next-offset",
  "stream-cursor",
  "stream-up-to-date",
  "stream-closed",
  "stream-sse-data-encoding",
  "flue-error-ref",
];
/**
 * Wildcard entries match exactly one host label, like a wildcard TLS certificate:
 * `https://*.stage.hash.ai` admits `https://petrinaut-git-main.stage.hash.ai` but not
 * `https://stage.hash.ai` or `https://a.b.stage.hash.ai`.
 */
const isAllowedOrigin = (
  allowedOrigins: readonly string[],
  origin: string,
): boolean => {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin === "null") {
    return false;
  }

  return allowedOrigins.some((entry) => {
    if (!entry.includes("*")) {
      return entry === url.origin;
    }
    const pattern = new URL(entry);
    if (pattern.protocol !== url.protocol || pattern.port !== url.port) {
      return false;
    }
    const suffix = pattern.hostname.slice(1); // ".stage.hash.ai"
    if (!url.hostname.endsWith(suffix)) {
      return false;
    }
    const label = url.hostname.slice(0, -suffix.length);
    return label.length > 0 && !label.includes(".");
  });
};

/**
 * `BRUNCH_CORS_ALLOWED_ORIGINS` by default, which may hold wildcards; pass
 * the HASH route's variable and `wildcards: false` for its list.
 */
export const parseCorsAllowedOrigins = (
  value: string | undefined,
  options: CorsOriginListOptions = {
    variable: brunchEnv.corsAllowedOrigins,
    wildcards: true,
  },
): string[] => parseOriginList(value, options);

/**
 * CORS for one agent's routes. With `sessionCredentials`, for the HASH route
 * alone: the allowed origins may send the user's HASH session cookie and read
 * the answers to it, so that list holds HASH's exact origins and nothing else.
 * Every request under the agent's mount but the identity route must carry
 * the conversation header, so a page on another origin, even one the
 * cookie's domain covers, is stopped at the preflight before Brunch acts on
 * it. The identity route needs no header but changes nothing, and CORS keeps
 * its answer from such a page.
 */
export const createAgentCors = (
  allowedOrigins: readonly string[],
  {
    sessionCredentials = false,
  }: { readonly sessionCredentials?: boolean } = {},
): MiddlewareHandler => {
  const honoCors = cors({
    origin: (origin) =>
      isAllowedOrigin(allowedOrigins, origin) ? origin : null,
    allowMethods: AGENT_CORS_METHODS,
    allowHeaders: sessionCredentials
      ? HASH_CORS_REQUEST_HEADERS
      : AGENT_CORS_REQUEST_HEADERS,
    exposeHeaders: AGENT_CORS_RESPONSE_HEADERS,
    credentials: sessionCredentials,
    maxAge: 600,
  });

  return async (context, next) => {
    const isOptions = context.req.method === "OPTIONS";
    const hasOrigin = (context.req.header("Origin")?.trim().length ?? 0) > 0;
    const hasRequestedMethod =
      (context.req.header("Access-Control-Request-Method")?.trim().length ??
        0) > 0;

    if (isOptions && (!hasOrigin || !hasRequestedMethod)) {
      return next();
    }

    return honoCors(context, next);
  };
};
