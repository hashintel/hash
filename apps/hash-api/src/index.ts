import http from "node:http";
import { promisify } from "node:util";

import KeyvRedis from "@keyv/redis";
import * as Sentry from "@sentry/node";
import cors from "cors";
import {
  Cause,
  Effect,
  Exit,
  Layer,
  Logger,
  ManagedRuntime,
  References,
} from "effect";
import express, { raw } from "express";
import { create as handlebarsCreate } from "express-handlebars";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { StatsD } from "hot-shots";
import {
  createProxyMiddleware,
  fixRequestBody,
  responseInterceptor,
} from "http-proxy-middleware";
import httpTerminator from "http-terminator";
import Keyv from "keyv";
import { v7 as uuidv7 } from "uuid";

import { JsonDecoder, JsonEncoder } from "@local/harpc-client/codec";
import { Client as RpcClient, Transport } from "@local/harpc-client/net";
import { RequestIdProducer } from "@local/harpc-client/wire-protocol";
import {
  createGraphClient,
  forwardClientToGraph,
} from "@local/hash-backend-utils/create-graph-client";
import {
  getRequiredEnv,
  waitOnResource,
} from "@local/hash-backend-utils/environment";
import { HEALTH_PATH } from "@local/hash-backend-utils/opentelemetry";
import { createRedisClient } from "@local/hash-backend-utils/redis";
import { GracefulShutdown } from "@local/hash-backend-utils/shutdown";
import { createTemporalClient } from "@local/hash-backend-utils/temporal";
import { createVaultClient } from "@local/hash-backend-utils/vault";
import { EchoSubsystem } from "@local/hash-graph-sdk/harpc";
import { isUserHashInstanceAdmin } from "@local/hash-graph-sdk/principal/hash-instance-admins";
import { clayConnectionPath } from "@local/hash-isomorphic-utils/clay-integration";
import { customerIoConnectionPath } from "@local/hash-isomorphic-utils/customer-io-integration";
import {
  getHashClientTypeFromRequest,
  getUserAgentFromRequest,
  hashClientHeaderKey,
} from "@local/hash-isomorphic-utils/http-requests";
import { isSelfHostedInstance } from "@local/hash-isomorphic-utils/instance";

import { openInferEntitiesWebSocket } from "./ai/infer-entities-websocket";
import { setupAnalysisHandler } from "./analysis/setup-analysis-handler";
import { setupAtlasProxy } from "./atlas-proxy";
import {
  addKratosAfterRegistrationHandler,
  createAuthMiddleware,
} from "./auth/create-auth-handlers";
// import { createUnverifiedEmailCleanupJob } from "./auth/create-unverified-email-cleanup-job";
import { getActorIdFromRequest } from "./auth/get-actor-id";
import {
  issueSiteIdentity,
  prepareSiteVerification,
  type SiteVerification,
} from "./auth/issue-site-identity";
import { guardKratosProxy } from "./auth/kratos-endpoint-allowlist";
import {
  oauthConsentRequestHandler,
  oauthConsentSubmissionHandler,
} from "./auth/oauth-consent-handlers";
import { hydraPublicUrl } from "./auth/ory-hydra";
import { kratosFrontendApi, kratosPublicUrl } from "./auth/ory-kratos";
import { setupBlockProtocolExternalServiceMethodProxy } from "./block-protocol-external-service-method-proxy";
import { createEmailTransporter } from "./email/create-email-transporter";
import { setupFlowRunRecordHandler } from "./flows/setup-flow-run-record-handler";
import { ensureSystemGraphIsInitialized } from "./graph/ensure-system-graph-is-initialized";
import { ensureHashSystemAccountExists } from "./graph/system-account";
import { createApolloServer } from "./graphql/create-apollo-server";
import { otelSetup } from "./instrument.mjs";
import {
  connectClay,
  disconnectClay,
  getClayConnectionSettings,
} from "./integrations/clay/connection";
import {
  connectCustomerIo,
  disconnectCustomerIo,
  getCustomerIoConnectionSettings,
} from "./integrations/customer-io/connection";
import { checkGoogleAccessToken } from "./integrations/google/check-access-token";
import { getGoogleAccessToken } from "./integrations/google/get-access-token";
import { googleOAuthCallback } from "./integrations/google/oauth-callback";
import { clientIpFromHeader } from "./lib/client-ip";
import {
  CORS_CONFIG,
  getEnvStorageType,
  GRAPHQL_PATH,
  LOCAL_FILE_UPLOAD_PATH,
} from "./lib/config";
import {
  clientIpSource,
  isDevEnv,
  isStatsDEnabled,
  isTestEnv,
  port,
} from "./lib/env-config";
import { isRequestAbortedError } from "./lib/is-request-aborted-error";
import { logger } from "./logger";
import { seedOrgsAndUsers } from "./seed-data";
import {
  setupFileDownloadProxyHandler,
  setupStorageProviders,
} from "./storage";
import { telemetry } from "./telemetry/telemetry";
import { setupTelemetryHandler } from "./telemetry/telemetry-endpoint";

import type { ProvidedEntityEditionProvenance } from "@blockprotocol/type-system";
import type { ErrorRequestHandler, Request, Response } from "express";
import type { Options as RateLimitOptions } from "express-rate-limit";

const app = express();

const httpServer = http.createServer(app);

const shutdown = new GracefulShutdown(logger, "SIGINT", "SIGTERM");

// Register OpenTelemetry first so it flushes last — `GracefulShutdown`
// runs cleanups in reverse registration order. Cleanup hooks added below
// can still emit shutdown spans / logs before the providers disconnect
// from the collector. `otelSetup` is `undefined` when no
// `HASH_OTLP_ENDPOINT` is configured (no collector) or when bootstrap
// throws.
if (otelSetup) {
  shutdown.addCleanup("OpenTelemetry", otelSetup.shutdown);
}

const baseRateLimitOptions: Partial<RateLimitOptions> = {
  windowMs: process.env.NODE_ENV === "test" ? 10 : 1000 * 10, // 10 seconds
  limit: 12, // Limit each IP to 12 requests every 10 seconds
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
};

/**
 * Key the rate limiter by remote IP. Mirrors the default `express-rate-limit`
 * behaviour but falls back to a literal `"ip-unavailable"` bucket when
 * `req.ip` is undefined (which can happen behind certain proxy configurations)
 * so the default keyGenerator's IP-undefined validation doesn't reject the
 * request.
 */
const ipKey: RateLimitOptions["keyGenerator"] = (req) =>
  req.ip ? ipKeyGenerator(req.ip) : "ip-unavailable";

/**
 * A rate limiter for routes which grant authentication or authorization credentials
 */
const authRouteRateLimiter = rateLimit(baseRateLimitOptions);

/**
 * Rate limit for state-changing Kratos proxy requests (POST login/registration/
 * settings/recovery/verification submissions).
 *
 * These are the endpoints where credential brute-force or stuffing attacks
 * are meaningful, but the limit is loose enough to cover legitimate bursty
 * interactions (fat-finger password retries, signup + verify + MFA-setup
 * in quick succession). Per-identifier brute-force is additionally bounded
 * by {@link userIdentifierRateLimiter}. GETs on the same proxy are handled
 * separately by {@link kratosProxyReadRateLimiter}.
 */
const kratosProxyMutationRateLimiter = rateLimit({
  ...baseRateLimitOptions,
  limit: 30,
  keyGenerator: ipKey,
  // Apply to anything that isn't a GET — POST is the credential-bearing
  // method on the Kratos self-service endpoints, but PUT/PATCH/DELETE
  // would also count as state-changing if they ever appear.
  skip: (req) => req.method === "GET",
});

/**
 * Rate limit for Kratos proxy GET reads other than `/sessions/whoami`.
 *
 * Flow-creation GETs such as `/self-service/settings/browser` persist a row
 * in Kratos's DB, so we keep a bound to prevent trivial DB-bloat abuse. The
 * budget is generous (relative to the credential limit) because a single
 * user's interaction with an auth flow can legitimately involve several
 * flow fetches in quick succession.
 *
 * `/sessions/whoami` is exempted entirely: it is a cheap session lookup with
 * no brute-forceable value, and several components in the frontend call it
 * independently during navigation.
 */
const kratosProxyReadRateLimiter = rateLimit({
  ...baseRateLimitOptions,
  limit: 60,
  keyGenerator: ipKey,
  skip: (req) => req.method !== "GET" || req.path === "/sessions/whoami",
});

/**
 * A rate limiter for the GraphQL endpoint.
 *
 * Authenticated users get a higher limit because normal page loads
 * can generate 5–10+ individual GraphQL requests (context providers,
 * page content, comments, etc.), and navigating between pages or
 * using features like flows can produce rapid bursts.
 *
 * Unauthenticated users are given a tighter limit because they
 * access far less functionality.
 */
const graphqlRateLimiter = rateLimit({
  windowMs: process.env.NODE_ENV === "test" ? 10 : 1000 * 60, // 1 minute
  limit: (req) => (req.user ? 1_000 : 120),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    if (req.user) {
      return getActorIdFromRequest(req);
    }
    return ipKeyGenerator(req.ip!);
  },
  message: {
    errors: [
      {
        message: "Too many requests, please try again later.",
        extensions: { code: "RATE_LIMITED" },
      },
    ],
  },
});

/**
 * A rate limit which throttles signin attempts per user identifier rather than
 * per IP address, to mitigate brute-force attempts spread across many IPs.
 *
 * Applied only when the request body carries an `identifier` field (i.e. an
 * actual signin submission). Requests without an identifier are not limited
 * here — the per-IP {@link kratosProxyMutationRateLimiter} handles those.
 */
const userIdentifierRateLimiter = rateLimit({
  ...baseRateLimitOptions,
  keyGenerator: (req) => req.body?.identifier as string,
  skip: (req) => typeof req.body?.identifier !== "string",
});

const hydraProxy = hydraPublicUrl
  ? createProxyMiddleware<Request, Response>({
      target: hydraPublicUrl,
      pathRewrite: (_, req) => req.originalUrl,
    })
  : undefined;

const redactAuthQueryParams = (value: string): string =>
  value
    /**
     * Fail closed for auth logs by replacing complete query strings.
     * This avoids relying on an allowlist of sensitive key names.
     */
    .replace(/\?[^#\s]*/g, "?[REDACTED_QUERY]");

const sanitizeProxyLogArgs = (args: unknown[]): unknown[] =>
  args.map((arg) =>
    typeof arg === "string" ? redactAuthQueryParams(arg) : arg,
  );

/**
 * Forward a `http-proxy-middleware` variadic log call to the
 * structured logger as `(message, meta?)`. Without this, passing the
 * raw `args` array as a single argument to `logger.info` results in
 * the OTLP body being a JSON-encoded array (`["[HPM] …"]`) instead of
 * the proxy log message itself.
 */
const forwardProxyLog = (level: "info" | "warn" | "error", args: unknown[]) => {
  const sanitized = sanitizeProxyLogArgs(args);
  if (sanitized.length === 0) {
    return;
  }
  const [first, ...rest] = sanitized;
  if (typeof first === "string") {
    if (rest.length === 0) {
      logger[level](first);
    } else {
      logger[level](first, { args: rest });
    }
    return;
  }
  logger[level]("[HPM]", { args: sanitized });
};

const kratosProxyLogger = {
  /**
   * `http-proxy-middleware` logs include request URLs.
   *
   * `/auth/*` requests can include Ory self-service query parameters, so we
   * sanitize all forwarded log levels consistently.
   */
  info: (...args: unknown[]) => forwardProxyLog("info", args),
  warn: (...args: unknown[]) => forwardProxyLog("warn", args),
  error: (...args: unknown[]) => forwardProxyLog("error", args),
};

// Only the matching proxy response can consume the pre-submit snapshot.
// Keep it off request headers, logs and shared caches.
const verificationTargets = new WeakMap<Request, SiteVerification>();
const identityReadOptions = () => ({
  timeout: 500,
  maxRedirects: 0,
  signal: AbortSignal.timeout(500),
});
const readSiteSession = async (cookie: string) =>
  (await kratosFrontendApi.toSession({ cookie }, identityReadOptions())).data;

/**
 * The `/auth` proxy to the Ory Kratos public API, guarded by a default-deny
 * allow-list of the Kratos endpoints we actually use. See
 * `./auth/kratos-endpoint-allowlist` for the list itself.
 */
const kratosProxy = guardKratosProxy({
  logger,
  proxy: createProxyMiddleware<Request, Response>({
    target: kratosPublicUrl,
    pathRewrite: {
      /**
       * Remove the `/auth` prefix from the request path, so the path is
       * formatted correctly for the Ory Kratos API.
       */
      "^/auth": "",
    },
    logger: kratosProxyLogger,
    selfHandleResponse: true,
    on: {
      proxyReq: fixRequestBody,
      /**
       * Ory Kratos includes the wildcard `*` in the `Access-Control-Allow-Origin`
       * by default, which is not permitted by browsers when including credentials
       * in requests.
       *
       * When setting the value of the `Access-Control-Allow-Origin` header in
       * the Ory Kratos configuration, the frontend URL is included twice in the
       * header for some reason (e.g. ["https://localhost:3000", "https://localhost:3000"]),
       * which is also not permitted by browsers when including credentials in requests.
       *
       * Therefore we manually set the `Access-Control-Allow-Origin` header to the
       * expected value here before returning the response, to prevent CORS errors
       * in modern browsers.
       */
      proxyRes: (proxyRes, req, res) => {
        const expectedAccessControlAllowOriginHeader = res.getHeader(
          "access-control-allow-origin",
        );

        return responseInterceptor(
          async (responseBuffer, _, __, inflightRes) => {
            if (typeof expectedAccessControlAllowOriginHeader === "string") {
              inflightRes.setHeader(
                "access-control-allow-origin",
                expectedAccessControlAllowOriginHeader,
              );
            }

            if (
              !isSelfHostedInstance &&
              process.env.SITE_IDENTITY_HANDOFF_ENABLED === "true"
            ) {
              const proof = await issueSiteIdentity({
                method: req.method,
                originalUrl: req.originalUrl,
                headers: req.headers,
                status: proxyRes.statusCode,
                setCookies: proxyRes.headers["set-cookie"],
                body: responseBuffer,
                verification: verificationTargets.get(req),
                readSession: readSiteSession,
              });
              if (proof) {
                inflightRes.setHeader("Cache-Control", "private, no-store");
                inflightRes.setHeader("X-Site-Identity", proof);
                inflightRes.appendHeader(
                  "Access-Control-Expose-Headers",
                  "X-Site-Identity",
                );
              }
            }
            return responseBuffer;
          },
        )(proxyRes, req, res);
      },
    },
  }),
});

const main = async () => {
  logger.info("Type System initialized");

  // Configure the StatsD client for reporting metrics
  let statsd: StatsD | undefined;
  try {
    if (isStatsDEnabled) {
      const statsdHost = process.env.STATSD_HOST;
      const statsdPort = Number.parseInt(process.env.STATSD_PORT || "8125", 10);
      await waitOnResource(`tcp:${statsdHost}:${statsdPort}`, logger);

      statsd = new StatsD({
        host: statsdHost,
        port: statsdPort,
      });
      shutdown.addCleanup("StatsD", async () => {
        // eslint-disable-next-line @typescript-eslint/unbound-method
        await promisify((statsd as StatsD).close).bind(statsd)();
      });
    }
  } catch (error) {
    logger.error("Could not start StatsD client", { error });
  }

  app.use(cors(CORS_CONFIG));

  /**
   * Registered ahead of the request logger, the proxies, the rate limiters and
   * `authMiddleware`, so a probe cannot be slowed down or rejected by any of
   * them. `authMiddleware` in particular would otherwise resolve the session on
   * every probe.
   */
  app.get(HEALTH_PATH, (_req, res) => {
    res.type("application/health+json").status(200).send({ status: "pass" });
  });

  if (clientIpSource !== "connect-info") {
    /**
     * When the header holds no usable address, falls back to the connection
     * address, which is what Express reads without this override.
     */
    Object.defineProperty(app.request, "ip", {
      configurable: true,
      enumerable: true,
      get(this: Request) {
        return (
          clientIpFromHeader(this.get(clientIpSource)) ??
          this.socket.remoteAddress
        );
      },
    });
  }

  app.use((req, res, next) => {
    const requestId = uuidv7();
    res.set("x-hash-request-id", requestId);
    forwardClientToGraph(req, requestId, next);
  });

  // Add logging of requests. /graphql is logged at the operation level
  // (query/mutation name) by the Apollo plugin in `create-apollo-server.ts`,
  // so logging it here would be a less informative duplicate.
  app.use((req, res, next) => {
    const requestId = res.get("x-hash-request-id");

    if (req.path !== "/graphql") {
      logger.info(`${req.method} ${req.path}`, {
        requestId,
        origin: req.headers.origin,
        ip: req.ip,
        userAgent: req.headers["user-agent"],
        graphqlClient:
          req.headers[hashClientHeaderKey] ??
          req.headers["apollographql-client-name"],
      });
    }

    next();
  });

  const redisHost = getRequiredEnv("HASH_REDIS_HOST");
  const redisPort = Number.parseInt(getRequiredEnv("HASH_REDIS_PORT"), 10);
  const redisEncryptedTransit =
    process.env.HASH_REDIS_ENCRYPTED_TRANSIT === "true";
  const redisUrl = `redis${redisEncryptedTransit ? "s" : ""}://${redisHost}:${redisPort}`;

  const graphApiHost = getRequiredEnv("HASH_GRAPH_HTTP_HOST");
  const graphApiPort = Number.parseInt(
    getRequiredEnv("HASH_GRAPH_HTTP_PORT"),
    10,
  );

  await Promise.all([
    waitOnResource(`tcp:${redisHost}:${redisPort}`, logger),
    waitOnResource(`tcp:${graphApiHost}:${graphApiPort}`, logger),
  ]);

  // Connect to Redis
  const redis = await createRedisClient({ url: redisUrl, logger }).connect();
  shutdown.addCleanup("Redis", async () => redis.close());

  /**
   * `@keyv/redis` bundles its own `@redis/client` whose types are
   * incompatible with our RESP3-configured client, so let it manage its own
   * connection from the URL.
   */
  const keyvRedisStore = new KeyvRedis(redisUrl);
  const keyv = new Keyv({ store: keyvRedisStore });
  shutdown.addCleanup("Keyv Redis", async () => keyvRedisStore.disconnect());

  // Connect to the Graph API
  const graphApi = createGraphClient(logger, {
    host: graphApiHost,
    port: graphApiPort,
  });

  const FILE_UPLOAD_PROVIDER = getEnvStorageType();
  // Setup upload storage provider and express routes for local file uploads
  const uploadProvider = setupStorageProviders(app, FILE_UPLOAD_PROVIDER);

  const temporalClient = await createTemporalClient();

  const vaultClient = await createVaultClient({ logger });

  if (!vaultClient && !isSelfHostedInstance) {
    throw new Error("Failed to create Vault client, check preceding logs.");
  }

  const machineProvenance: ProvidedEntityEditionProvenance = {
    actorType: "machine",
    origin: {
      type: "api",
    },
  };

  const machineActorContext = {
    graphApi,
    provenance: machineProvenance,
    uploadProvider,
    temporalClient,
  };

  if (isDevEnv) {
    await ensureSystemGraphIsInitialized({
      logger,
      context: machineActorContext,
      seedSystemPolicies: false,
    });
  } else {
    // Globally sets `systemAccountId`
    await ensureHashSystemAccountExists({
      logger,
      context: machineActorContext,
    });
  }

  const userProvenance: ProvidedEntityEditionProvenance = {
    actorType: "user",
    origin: {
      type: "api",
    },
  };

  const userActorContext = {
    graphApi,
    provenance: userProvenance,
    uploadProvider,
    temporalClient,
  };

  // This will seed users, an org and pages.
  // Configurable through environment variables.
  await seedOrgsAndUsers({ logger, context: userActorContext });

  // Set sensible default security headers: https://www.npmjs.com/package/helmet
  // Hardening directives that helmet sets by default but are lost when providing
  // a custom contentSecurityPolicy (which replaces rather than merges directives).
  const cspHardeningDirectives = {
    baseUri: ["'self'"],
    objectSrc: ["'none'"],
    scriptSrcAttr: ["'none'"],
    frameAncestors: ["'self'"],
  } as const;

  const defaultHelmet = helmet();

  const graphqlExplorerHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://embeddable-sandbox.cdn.apollographql.com",
          "https://apollo-server-landing-page.cdn.apollographql.com",
        ],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        imgSrc: [
          "'self'",
          "data:",
          "https://apollo-server-landing-page.cdn.apollographql.com",
        ],
        connectSrc: [
          "'self'",
          "https://apollo-server-landing-page.cdn.apollographql.com",
          "https://embeddable-sandbox.cdn.apollographql.com",
        ],
        frameSrc: ["'self'", "https://sandbox.embed.apollographql.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        manifestSrc: [
          "'self'",
          "https://apollo-server-landing-page.cdn.apollographql.com",
        ],
        ...cspHardeningDirectives,
      },
    },
  });

  // The OAuth consent page (views/consent.hbs) loads normalize.css from cdnjs
  // and consent.js from the local public directory.
  const oauthConsentHelmet = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https://cdnjs.cloudflare.com"],
        ...cspHardeningDirectives,
      },
    },
  });

  app.use((req, res, next) => {
    if (req.path === GRAPHQL_PATH && req.method === "GET") {
      return graphqlExplorerHelmet(req, res, next);
    }
    if (req.path === "/oauth2/consent") {
      return oauthConsentHelmet(req, res, next);
    }
    return defaultHelmet(req, res, next);
  });

  app.use(express.static("public"));

  const jsonParser = express.json({
    // default is 100kb
    limit: "16mb",
  });
  const rawParser = raw({ type: "application/json" });

  /**
   * PROXIES – these should come BEFORE bodyParser so that the body is proxied without being consumed and parsed
   * @see https://www.npmjs.com/package/express-http-proxy#middleware-mixing
   *
   * Kratos is given an exception as we check the body for rate limiting purposes and parsing it out doesn't break it.
   */

  /**
   * Proxy to Ory Hydra's OAuth2 authorization and token endpoints, for OAuth2 clients
   */
  if (hydraProxy) {
    app.use("/oauth2/auth", authRouteRateLimiter, hydraProxy);
    app.use("/oauth2/token", authRouteRateLimiter, hydraProxy);
    app.use("/oauth2/fallbacks", authRouteRateLimiter, hydraProxy);
  }

  /**
   * The atlas REST surface, proxied to the `hash-graph atlas` server. The caller's Kratos session
   * credential crosses the hop untouched, and the atlas resolves the actor itself.
   *
   * Mounted here so the body reaches the proxy unread: the atlas digests the body it is handed,
   * and a parse-then-re-serialise round trip does not preserve JSON text. See `setupAtlasProxy`.
   */
  setupAtlasProxy(app, logger);

  /** END PROXIES */

  /** Body parsing middleware */
  app.use((req, res, next) => {
    if (
      req.path.startsWith("/webhooks/") ||
      req.path === LOCAL_FILE_UPLOAD_PATH
    ) {
      // webhooks typically need the raw body for signature verification
      return rawParser(req, res, next);
    }
    return jsonParser(req, res, next);
  });

  /**
   * Proxy for requests to the Ory Kratos public API, to be consumed by the frontend.
   *
   * Although the proxy would ideally come before the body parser, so that we're passing it through untouched,
   * we check the body in this process in order to rate limit requests based on the user attempting to log in.
   *
   * The proxy's own allow-list runs last, after `cors`, so that the `OPTIONS`
   * preflight is already answered (`preflightContinue` is left at its default of
   * `false`) and preflights never need to be allow-listed, and so that probing
   * for non-allow-listed endpoints is still rate limited.
   */
  app.use(
    "/auth",
    kratosProxyMutationRateLimiter,
    kratosProxyReadRateLimiter,
    userIdentifierRateLimiter,
    cors(CORS_CONFIG),
    (req, _res, next) => {
      if (
        isSelfHostedInstance ||
        process.env.SITE_IDENTITY_HANDOFF_ENABLED !== "true" ||
        req.path !== "/self-service/verification"
      ) {
        next();
        return;
      }

      void prepareSiteVerification({
        method: req.method,
        originalUrl: req.originalUrl,
        headers: req.headers,
        body: req.body,
        readSession: readSiteSession,
        readFlow: async (id, cookie) =>
          (
            await kratosFrontendApi.getVerificationFlow(
              { id, cookie },
              identityReadOptions(),
            )
          ).data,
      }).then(
        (target) => {
          if (target) {
            verificationTargets.set(req, target);
          }
          next();
        },
        () => next(),
      );
    },
    kratosProxy,
  );

  // Set up authentication related middleware and routes
  addKratosAfterRegistrationHandler({
    app,
    context: machineActorContext,
    logger,
  });
  const authMiddleware = createAuthMiddleware({
    logger,
    context: machineActorContext,
  });
  app.use(authMiddleware);

  /**
   * Add scope to Sentry, now the user has been checked.
   * We could set some of this scope earlier, but it doesn't get picked up for GraphQL requests for some reason
   * if the middleware comes earlier.
   */
  app.use((req, _res, next) => {
    // Sentry forks the isolation scope for each request. Data set on the
    // current scope here does not reach errors raised in later middleware.
    const scope = Sentry.getIsolationScope();

    if (req.ip) {
      /**
       * Sentry has its own logic to attach an IP to requests, which will favour X-Forwarded-For headers.
       * We additionally attach our req.ip as context; `HASH_API_CLIENT_IP_SOURCE` sets where it is read from.
       * Both can be spoofed, but X-Forwarded-For is a bit easier to spoof, as it just involves adding an entry to that header with whatever.
       */
      scope.setContext("request", { ip: req.ip });
    }

    const user = req.user;
    scope.setUser({
      id: getActorIdFromRequest(req),
      email: user?.emails[0],
      username: user?.shortname ?? "public",
    });

    next();
  });

  /** OAuth2 consent flow */
  app.get("/oauth2/consent", authRouteRateLimiter, oauthConsentRequestHandler);
  app.post(
    "/oauth2/consent",
    authRouteRateLimiter,
    oauthConsentSubmissionHandler,
  );

  const hbs = handlebarsCreate({ defaultLayout: "main", extname: ".hbs" });
  app.engine(
    "hbs",
    // eslint-disable-next-line @typescript-eslint/no-misused-promises
    hbs.engine,
  );
  app.set("view engine", "hbs");
  app.set("views", "./views");

  const emailTransporter = createEmailTransporter();

  const [apolloServer, apolloMiddleware] = await createApolloServer({
    graphApi,
    uploadProvider,
    temporalClient,
    vaultClient,
    cache: keyv,
    emailTransporter,
    logger,
    statsd,
    httpServer,
  });

  // Make the data sources/clients available to REST controllers
  // @todo figure out sharing of context between REST and GraphQL without repeating this
  app.use((req, _res, next) => {
    const provenance: ProvidedEntityEditionProvenance = {
      actorType: "user",
      origin: {
        type: getHashClientTypeFromRequest(req) ?? "api",
        userAgent: getUserAgentFromRequest(req),
      },
    };

    req.context = {
      graphApi,
      provenance,
      temporalClient,
      uploadProvider,
      vaultClient,
    };
    next();
  });

  /**
   * Debugging endpoint to check how the server resolves the client's IP.
   * Restricted to instance admins as it reveals proxy/CDN configuration details.
   */
  app.get("/my-ip", async (req, res) => {
    const { user } = req;
    if (!user) {
      res.status(401).send("Not authenticated");
      return;
    }

    const isAdmin = await isUserHashInstanceAdmin(
      req.context,
      { actorId: user.accountId },
      { userAccountId: user.accountId },
    );

    if (!isAdmin) {
      res.status(403).send("Forbidden");
      return;
    }

    res.send(req.ip);
  });

  setupFileDownloadProxyHandler(app, keyv);

  setupFlowRunRecordHandler(app);

  setupAnalysisHandler(app, keyv);

  setupTelemetryHandler(app);
  shutdown.addCleanup("Rudderstack Telemetry", async () => telemetry.flush());

  setupBlockProtocolExternalServiceMethodProxy(app);

  app.get("/", (_req, res) => {
    res.send("Hello World");
  });

  /** RPC */
  if (process.env.HASH_RPC_ENABLED === "true") {
    const rpcClient = RpcClient.layer();

    const runtime = ManagedRuntime.make(
      Layer.mergeAll(
        rpcClient,
        RequestIdProducer.layer,
        JsonDecoder.layer,
        JsonEncoder.layer,
        Logger.layer([Logger.consolePretty(), Logger.tracerLogger]),
      ),
    );

    shutdown.addCleanup("ManagedRuntime", () => runtime.dispose());

    const rpcHost = getRequiredEnv("HASH_GRAPH_RPC_HOST");
    const rpcPort = Number.parseInt(
      process.env.HASH_GRAPH_RPC_PORT ?? "4002",
      10,
    );

    // print out (temporary) DNS diagnostics
    // see: https://linear.app/hash/issue/H-3813/remove-dns-logging-durring-hash-api-start
    void (async () => {
      const { default: dns } = await import("node:dns/promises");
      const { default: fs } = await import("node:fs/promises");

      const servers = dns.getServers();
      logger.info("DNS servers", { servers });

      try {
        const resolveAny = await dns.resolveAny(rpcHost);
        logger.info(`DNS resolution for ${rpcHost}`, { resolveAny });
      } catch (error) {
        logger.error(`DNS resolution for ${rpcHost} failed`, { error });
      }

      // log out /etc/hosts, if it exists
      try {
        const hosts = await fs.readFile("/etc/hosts", "utf8");
        logger.info(`Contents of /etc/hosts`, { hosts });
      } catch (error) {
        logger.error(`Could not read /etc/hosts`, { error });
      }
    })();

    app.get("/rpc/echo", (req, res) => {
      // eslint-disable-next-line func-names
      const effect = Effect.gen(function* () {
        const textQueryParam = req.query.text;
        if (typeof textQueryParam !== "string") {
          return yield* new Cause.IllegalArgumentError(
            "text query parameter is required",
          );
        }

        const response = yield* EchoSubsystem.echo(textQueryParam);
        res.status(200).send(response);
      }).pipe(
        Effect.provide(
          RpcClient.connectLayer(
            Transport.multiaddr(`/dns/${rpcHost}/tcp/${rpcPort}`),
          ),
        ),
        Effect.provideService(References.MinimumLogLevel, "Trace"),
      );

      runtime.runCallback(effect, {
        onExit: (exit) => {
          if (Exit.isFailure(exit)) {
            res.status(500).send(exit.cause.toString());
          }
        },
      });
    });
  }

  app.use((req, _res, next) => {
    if (req.path !== "/graphql") {
      if (!req.user?.isAccountSignupComplete) {
        /**
         * Only GraphQL requests need to be provided with incomplete users, to allow them to complete signup
         *   – otherwise they should be treated as anonymous requests.
         */
        delete req.user;
      }
    }
    next();
  });

  // Integrations
  app.post("/oauth/google/callback", authRouteRateLimiter, googleOAuthCallback);
  app.post("/oauth/google/token", authRouteRateLimiter, getGoogleAccessToken);
  app.post(
    "/oauth/google/check-token",
    authRouteRateLimiter,
    checkGoogleAccessToken,
  );

  app.get(clayConnectionPath, authRouteRateLimiter, getClayConnectionSettings);
  app.post(clayConnectionPath, authRouteRateLimiter, connectClay);
  app.delete(clayConnectionPath, authRouteRateLimiter, disconnectClay);

  app.get(
    customerIoConnectionPath,
    authRouteRateLimiter,
    getCustomerIoConnectionSettings,
  );
  app.post(
    customerIoConnectionPath,
    authRouteRateLimiter,
    connectCustomerIo(redis),
  );
  app.delete(
    customerIoConnectionPath,
    authRouteRateLimiter,
    disconnectCustomerIo(redis),
  );

  // Fallback error handler for errors that haven't been caught and sent as a response already
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (!isRequestAbortedError(err)) {
      Sentry.captureException(err);
    }

    res.status(500).send(err.message);
  };
  app.use(errorHandler);

  // Note: calling `close` on a `http.Server` stops new connections, but it does not
  // close active connections. This can result in the server hanging indefinitely. We
  // use the `http-terminator` library to shut down the server properly.
  const terminator = httpTerminator.createHttpTerminator({
    server: httpServer,
  });
  shutdown.addCleanup("HTTP Server", async () => terminator.terminate());

  openInferEntitiesWebSocket({
    context: machineActorContext,
    httpServer,
    logger,
    temporalClient,
  });

  // Start the Apollo GraphQL server.
  shutdown.addCleanup("ApolloServer", async () => apolloServer.stop());

  app.use(
    GRAPHQL_PATH,
    cors<cors.CorsRequest>(CORS_CONFIG),
    graphqlRateLimiter,
    express.json(),
    apolloMiddleware,
  );

  // Start the HTTP server before setting up the integration listener
  // This is done because the Redis client blocks when instantiated
  // and we must ensure that the health checks are available ASAP.
  await new Promise<void>((resolve) => {
    httpServer.listen({ host: "0.0.0.0", port }, () => {
      logger.info(`Listening on port ${port}`);
      logger.info(`GraphQL path: ${GRAPHQL_PATH}`);
      resolve();
    });
  });

  if (!isTestEnv) {
    /**
     * H-6218 – introduce this after optimising the query and doing more testing
     */
    // const unverifiedEmailCleanupJob = createUnverifiedEmailCleanupJob({
    //   context: machineActorContext,
    //   logger,
    // });
    // await unverifiedEmailCleanupJob.start();
    // shutdown.addCleanup(
    //   "Unverified email cleanup job",
    //   unverifiedEmailCleanupJob.stop,
    // );
  }
};

void main().catch(async (err) => {
  logger.error(err);
  await shutdown.trigger();
});
