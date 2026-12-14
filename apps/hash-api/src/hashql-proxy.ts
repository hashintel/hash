/**
 * Reverse-proxy mount forwarding `POST /_api/hashql` on `apps/hash-api` to `hash-graph server`.
 *
 * The proxy operates as an unparsed byte-stream pass-through with no service delegation:
 * - Identity: forwards the caller's `X-Session-Token` header or `ory_kratos_session` cookie
 *   untouched so `hash-graph` authenticates the caller via `KratosSessionProvider` and enforces
 *   entity-level authorization directly.
 * - Client & request context: passes `CF-Connecting-IP` and `User-Agent` through, appends the
 *   connection address to `X-Forwarded-For` (`xfwd: true`), and sets `Request-Id` from the API's
 *   `x-hash-request-id` response header (stripping any caller-supplied `Request-Id` otherwise).
 * - Stream fidelity: must be mounted above `express.json()` so 128-bit integer literals past
 *   `Number.MAX_SAFE_INTEGER`, float vs integer spellings (`1.0` vs `1`), escape sequences, and
 *   key ordering arrive at the HashQL J-Expr parser unmodified.
 * - CORS & failure envelope: exposes {@link hashqlRateLimitHeaders} to cross-origin browser
 *   callers and renders upstream connection failures as RFC 9457 `502 application/problem+json`.
 *
 * @module
 */
import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";

import { getRequiredEnv } from "@local/hash-backend-utils/environment";

import type { Logger } from "@local/hash-backend-utils/logger";
import type { Express, Request, Response } from "express";

/**
 * Non-CORS-safelisted rate-limit response headers emitted by `hash-graph server` on
 * `POST /_api/hashql`, exposed via `Access-Control-Expose-Headers` so browser clients can pace
 * retries and concurrent queries.
 */
export const hashqlRateLimitHeaders = [
  "RateLimit-Policy",
  "RateLimit",
  "Retry-After",
] as const;

/**
 * Exact Express mount path for the Graph HashQL query endpoint.
 *
 * `@local/hashql` sends `POST ${baseUrl}/_api/hashql`, so mounting at `/_api/hashql` lets browser
 * and SSR clients pass `baseUrl: apiOrigin` without path translation.
 */
export const hashqlMountPath = "/_api/hashql";

/**
 * Resolves the Graph HTTP listener origin (`http://${HASH_GRAPH_HTTP_HOST}:${HASH_GRAPH_HTTP_PORT}`).
 *
 * `hash-graph server` serves `POST /_api/hashql` on `HASH_GRAPH_HTTP_HOST:HASH_GRAPH_HTTP_PORT`,
 * distinct from `hash-graph atlas` (which serves spatial 2D layout tiles).
 *
 * @throws {Error} Synchronously if `HASH_GRAPH_HTTP_HOST` or `HASH_GRAPH_HTTP_PORT` is unset.
 */
export const graphHttpTarget = (): string => {
  const host = getRequiredEnv("HASH_GRAPH_HTTP_HOST");
  const port = Number.parseInt(getRequiredEnv("HASH_GRAPH_HTTP_PORT"), 10);

  return `http://${host}:${port}`;
};

/**
 * Mounts the Graph HashQL proxy at `/_api/hashql` on `app`.
 *
 * Precondition: register this mount before any JSON or raw body-parsing middleware on `app`. If an
 * earlier middleware populates `req.body`, `fixRequestBody` re-serializes it via `JSON.stringify`,
 * which prevents the request from hanging but corrupts 128-bit integer precision and `1.0` float
 * literal syntax.
 *
 * Only exact requests to `/_api/hashql` (with an optional query string) are proxied; subpaths such
 * as `/_api/hashql/*` fall through to `next()` so unrelated paths answer `404`. When `hash-graph`
 * cannot be reached and response headers have not yet been sent on an open socket, responds with
 * status `502` and an `application/problem+json` body (`type: "about:blank"`).
 *
 * @throws {Error} Synchronously during setup if `HASH_GRAPH_HTTP_HOST` or `HASH_GRAPH_HTTP_PORT`
 * is unset.
 */
export const setupHashqlProxy = (app: Express, logger: Logger): void => {
  const target = graphHttpTarget();

  const proxy = createProxyMiddleware<Request, Response>({
    target,
    xfwd: true,
    pathRewrite: (path) =>
      path === "/" ? hashqlMountPath : `${hashqlMountPath}${path.slice(1)}`,
    logger: {
      info: () => {},
      warn: (...logArguments: unknown[]) => {
        logger.warn(`[hashql-proxy] ${logArguments.map(String).join(" ")}`);
      },
      error: (...logArguments: unknown[]) => {
        logger.error(`[hashql-proxy] ${logArguments.map(String).join(" ")}`);
      },
    },
    on: {
      proxyReq: (proxyReq, req, res) => {
        const requestId = res.getHeader("x-hash-request-id");

        if (typeof requestId === "string" && requestId !== "") {
          proxyReq.setHeader("Request-Id", requestId);
        } else {
          proxyReq.removeHeader("Request-Id");
        }

        fixRequestBody(proxyReq, req);
      },
      error: (error, _req, res) => {
        logger.error(`[hashql-proxy] upstream error: ${error.message}`);
        if (
          "headersSent" in res &&
          !res.headersSent &&
          !("destroyed" in res && res.destroyed) &&
          "status" in res
        ) {
          res
            .status(502)
            .type("application/problem+json")
            .send(
              JSON.stringify({
                type: "about:blank",
                title: "Graph HashQL server unreachable",
                status: 502,
              }),
            );
        }
      },
    },
  });

  app.use(hashqlMountPath, (req, res, next) => {
    // Only proxy the exact `/_api/hashql` endpoint (with optional query string), never subpaths.
    if (req.url !== "/" && !req.url.startsWith("/?")) {
      next();
      return;
    }

    res.setHeader(
      "Access-Control-Expose-Headers",
      hashqlRateLimitHeaders.join(", "),
    );

    return proxy(req, res, next);
  });

  logger.info(
    `HashQL proxy: ${hashqlMountPath} -> ${target}${hashqlMountPath}`,
  );
};
