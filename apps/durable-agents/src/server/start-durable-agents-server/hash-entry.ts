/**
 * HASH's entry to the durable agents server: what a HASH page's request
 * passes before any route reads it, in Brunch's HASH route's order.
 *
 * 1. Credentialed CORS for the exact origins configured, allowing
 *    `Content-Type` and the conversation and web headers and exposing
 *    `Retry-After`, with preflights cached for ten minutes. It runs first, so
 *    the refusals after it are readable by the page, and it answers
 *    `serveNode`'s refusals before a body is read too: the 413 for a body
 *    over the limit (`refuseTooLarge`) and the 415 for a POST that is not
 *    JSON (`refuseUnread`), so neither body is read.
 * 2. The session actor (`hashSessionActor`): 401 without a complete HASH
 *    account's session, 503 when hash-api cannot answer. The byte limit on
 *    bodies runs before all of this, in `serveNode`, whose 413 carries the
 *    entry's CORS headers.
 * 3. `GET /agents/hash/identity`, which answers the session's
 *    `{ actorKey }`, uncached, and needs no conversation.
 * 4. Ownership, on every route that names a conversation: the instance ID it
 *    names (`POST /chat`'s body `id`, else the `:id` of `/chat/:id/…` and of
 *    the browser-call routes) must be `flueConversationId` of the
 *    session's actor and the raw conversation ID in `brunchHeaders.conversation`,
 *    and `brunchHeaders.web` must name a web. 401 without either header, 400
 *    for a web longer than 256 characters, or for a conversation ID, in the
 *    header or as the instance ID, the server does not accept
 *    (`parseStoredId`), before anything is compared; 403 for another
 *    instance, and for a chat body's binding naming another conversation
 *    than the header.
 * 5. The turn limit (`hashTurnLimit`), on `POST /chat` alone, and a limit
 *    of its own on hand-edit reports, `handEditReportsPerMinute` per actor,
 *    refused with 429 `too many hand-edits` and `Retry-After` beyond it.
 * 6. The follower limit (`streamFollowerLimit`), on `GET /chat/:id/stream`:
 *    at most `maxFollowersPerConversation` reconnected streams per
 *    conversation and `maxFollowersPerActor` per actor at once, refused with
 *    429 and `Retry-After` beyond them.
 *
 * All of these refuse a request before the server's routes, so before it
 * counts as watching a turn. Behind them, the server asks the entry twice:
 * a new conversation records its actor and web (`ConversationActorDoc`) in
 * its creating commit (`recordActor`), and every route that opens a
 * conversation refuses with 403 a request whose actor or web is not the
 * recorded one, or a conversation with none recorded (`admitConversation`),
 * before the request watches it or an open recovers or resumes its work.
 */
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

import { brunchHeaders, brunchRoutes } from "@hashintel/brunch-agent";
import {
  exactHttpOrigin,
  hashSessionActor,
  hashTurnLimit,
  ownsFlueInstance,
  parseCorsAllowedOrigins,
  type SessionActorCache,
  type SessionCheckWarning,
  type TurnWindows,
} from "@hashintel/brunch-agent/server";

import { refuseNonJsonPost } from "../../shared/json-post-only";
import { parseStoredId } from "../../shared/stored-id";
import { ConversationActorDoc } from "./hash-entry/conversation-actor-doc";
import {
  type FollowerCounts,
  streamFollowerLimit,
} from "./hash-entry/stream-follower-limit";

import type { Environment } from "../../shared/integer-from-environment";
import type {
  ConversationSeed,
  OpenConversation,
} from "../durable-agents-server";

/** Where the entry checks a request's session, and whose pages may send it. */
export type HashEntryConfig = {
  /** hash-api's origin, whose GraphQL `sessionAccount` resolves the session cookie. */
  readonly apiOrigin: string;
  /** The exact origins whose pages may send the session cookie and read the answers. */
  readonly allowedOrigins: readonly string[];
};

export type HashEntryOptions = HashEntryConfig & {
  /** Told when hash-api could not answer a session check, without the session. */
  readonly logWarning: SessionCheckWarning;
  readonly sessionCache?: SessionActorCache;
  readonly turnWindows?: TurnWindows;
  readonly handEditWindows?: TurnWindows;
  readonly followerCounts?: FollowerCounts;
};

const variables = {
  apiOrigin: "API_ORIGIN",
  allowedOrigins: "BRUNCH_HASH_CORS_ALLOWED_ORIGINS",
} as const satisfies Record<keyof HashEntryConfig, string>;

/**
 * Hand-edit reports each actor may make per minute. A person's edits, each
 * reported once the net has been idle for a second, stay far below it.
 */
export const handEditReportsPerMinute = 60;

/** The longest web header the entry reads; a conversation header is capped as any conversation ID is. */
const maxHeaderLength = 256;

const unauthorized = { error: "unauthorized" } as const;
const forbidden = { error: "forbidden" } as const;

/** What an ownership check's instance reader answers for a request that names another conversation than its header. */
const foreignInstance = Symbol("foreign instance");

/**
 * The entry's configuration from the process environment, both required:
 * `API_ORIGIN`, hash-api's origin, and `BRUNCH_HASH_CORS_ALLOWED_ORIGINS`,
 * comma-separated exact HTTP(S) origins, parsed as Brunch's HASH route parses
 * them (`parseCorsAllowedOrigins`, no wildcards). Brunch's route reads a
 * blank list as no cross-origin access; this server has no other callers, so
 * it requires one. Anything else throws.
 */
export const hashEntryFromEnvironment = (
  environment: Environment,
): HashEntryConfig => {
  const apiOrigin = exactHttpOrigin(
    environment[variables.apiOrigin]?.trim() ?? "",
  );
  if (apiOrigin === undefined)
    throw new Error(
      `Set ${variables.apiOrigin} to hash-api's HTTP(S) origin; HASH's entry checks sessions there.`,
    );
  const allowedOrigins = parseCorsAllowedOrigins(
    environment[variables.allowedOrigins],
    { variable: variables.allowedOrigins, wildcards: false },
  );
  if (allowedOrigins.length === 0)
    throw new Error(
      `Set ${variables.allowedOrigins} to comma-separated exact HTTP(S) origins: the HASH pages that may call with their session.`,
    );
  return { apiOrigin, allowedOrigins };
};

/** A header's trimmed value; `undefined` when absent or blank. */
const headerOf = (request: Context, name: string) => {
  const value = request.req.header(name)?.trim();
  return value === undefined || value === "" ? undefined : value;
};

/** The conversation `binding.conversationId` of a chat body names, when it names one. */
const boundConversationOf = (body: unknown): unknown => {
  if (typeof body !== "object" || body === null || !("binding" in body))
    return undefined;
  const { binding } = body;
  return typeof binding === "object" &&
    binding !== null &&
    "conversationId" in binding
    ? binding.conversationId
    : undefined;
};

export const createHashEntry = ({
  apiOrigin,
  allowedOrigins,
  browserCallsPrefix,
  logWarning,
  sessionCache,
  turnWindows,
  handEditWindows,
  followerCounts,
}: HashEntryOptions & {
  /** Where the browser-call routes are mounted: `<prefix>/:id/browser-calls/…`. */
  readonly browserCallsPrefix: string;
}) => {
  const credentialedCors = cors({
    origin: (origin) => (allowedOrigins.includes(origin) ? origin : null),
    allowMethods: ["GET", "POST", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      brunchHeaders.conversation,
      brunchHeaders.web,
    ],
    // A 429 or 503 says when to try again.
    exposeHeaders: ["Retry-After"],
    credentials: true,
    maxAge: 600,
  });
  /** CORS for a cross-origin request; an `OPTIONS` that is no preflight goes on to the session check. */
  const entryCors: MiddlewareHandler = (request, next) =>
    request.req.method === "OPTIONS" &&
    (headerOf(request, "origin") === undefined ||
      headerOf(request, "access-control-request-method") === undefined)
      ? next()
      : credentialedCors(request, next);

  /**
   * Ownership of the instance `instanceOf` reads from the request, which is
   * `foreignInstance` when the request names another conversation otherwise.
   */
  const ownership =
    (instanceOf: (request: Context) => Promise<unknown>): MiddlewareHandler =>
    async (request, next) => {
      const actorKey = request.get("hashSessionActorKey");
      const conversationId = headerOf(request, brunchHeaders.conversation);
      const webId = headerOf(request, brunchHeaders.web);
      if (conversationId === undefined || webId === undefined)
        return request.json(unauthorized, 401);
      if (
        parseStoredId(conversationId) === undefined ||
        webId.length > maxHeaderLength
      )
        return request.json({ error: "invalid-header" }, 400);
      const instanceId = await instanceOf(request);
      if (instanceId === foreignInstance) return request.json(forbidden, 403);
      // Checked before it is compared: a malformed ID is a bad request, not another instance.
      const parsed = parseStoredId(instanceId);
      if (parsed === undefined)
        return request.json({ error: "invalid-conversation-id" }, 400);
      if (!ownsFlueInstance({ actorKey, conversationId }, parsed))
        return request.json(forbidden, 403);
      return next();
    };

  const chatBodyOwnership = ownership(async (request) => {
    // A clone, so the route still reads the whole body.
    const body: unknown = await request.req.raw
      .clone()
      .json()
      .catch(() => undefined);
    const bound = boundConversationOf(body);
    if (
      bound !== undefined &&
      bound !== headerOf(request, brunchHeaders.conversation)
    )
      return foreignInstance;
    return typeof body === "object" && body !== null && "id" in body
      ? body.id
      : undefined;
  });
  const chatOwnership: MiddlewareHandler = (request, next) =>
    request.req.method === "POST" ? chatBodyOwnership(request, next) : next();
  const routeOwnership = ownership(async (request) => request.req.param("id"));

  /** `serveNode`'s refusals of a request before its route reads its body, each with the entry's CORS headers. */
  const refusals = new Hono<{ Bindings: { readonly refusal: Response } }>();
  refusals.use("*", entryCors);
  refusals.all("*", (request) => request.env.refusal);
  const withCors = async (request: Request, refusal: Response) =>
    refusals.fetch(request, { refusal });

  return {
    /** The answer to a body over `serveNode`'s limit, given the request without its body: a 413 the page can read. */
    refuseTooLarge: (request: Request) =>
      withCors(
        request,
        Response.json({ error: "request too large" }, { status: 413 }),
      ),
    /** `serveNode`'s refusal of a POST that is not JSON before it reads the body (`refuseNonJsonPost`): a 415 the page can read. */
    refuseUnread: async (request: Request) => {
      const refusal = refuseNonJsonPost(request);
      return refusal === undefined ? undefined : withCors(request, refusal);
    },
    /**
     * Mount the entry on `app`, before the routes it guards: every request
     * `app` serves passes it.
     */
    mount: (app: Hono) => {
      app.use(
        "*",
        entryCors,
        hashSessionActor({ apiOrigin, cache: sessionCache, logWarning }),
      );
      app.get(brunchRoutes.hashIdentity, (request) => {
        // The answer names the session's user, so no cache may keep it.
        request.header("Cache-Control", "no-store");
        return request.json({ actorKey: request.get("hashSessionActorKey") });
      });
      app.use("/chat", chatOwnership);
      app.use("/chat/:id/*", routeOwnership);
      app.use(`${browserCallsPrefix}/:id/*`, routeOwnership);
      app.use(
        "/chat",
        hashTurnLimit({
          isTurnSubmission: (request) =>
            request.req.method === "POST" && request.req.path === "/chat",
          windows: turnWindows,
        }),
      );
      app.use(
        `${browserCallsPrefix}/:id/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
        hashTurnLimit({
          isTurnSubmission: (request) => request.req.method === "POST",
          windows: handEditWindows,
          perMinute: handEditReportsPerMinute,
          error: "too many hand-edits",
        }),
      );
      app.use(
        "/chat/:id/stream",
        streamFollowerLimit(
          followerCounts === undefined ? {} : { counts: followerCounts },
        ),
      );
    },
    /** What a new conversation's creating commit records of the request: its session's actor and its web. */
    recordActor:
      (request: Context): NonNullable<ConversationSeed["record"]> =>
      async (tx, conversationId) => {
        const actor = await tx.doc(ConversationActorDoc, conversationId);
        actor.actorKey = request.get("hashSessionActorKey");
        actor.webId = headerOf(request, brunchHeaders.web) ?? null;
      },
    /** Refuse a request whose session's actor or web is not the one the conversation recorded. */
    admitConversation: async (
      { harness, root }: Pick<OpenConversation, "harness" | "root">,
      request: Context,
    ): Promise<Response | undefined> => {
      const actor = await harness.snapshot(
        ConversationActorDoc,
        root.id,
        BACKGROUND_CONTEXT,
      );
      // The session's actor and a web header are strings, so an unrecorded `null` never matches.
      return actor !== undefined &&
        actor.actorKey === request.get("hashSessionActorKey") &&
        actor.webId === headerOf(request, brunchHeaders.web)
        ? undefined
        : request.json(forbidden, 403);
    },
  };
};

export type HashEntry = ReturnType<typeof createHashEntry>;
