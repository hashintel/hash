/**
 * Names a HASH agent request's actor from the caller's own HASH session. The
 * browser sends its session cookie to the agent server, which forwards it to
 * hash-api's `sessionAccount` query and takes the user, and whether their
 * signup is complete, only from hash-api's answer. The server never talks to
 * Kratos, and nothing between the browser and the server claims an identity,
 * so a request can only ever act as the user who made it.
 *
 * The session's account web names who acts. It is not the web a conversation
 * targets: a host checks that against the conversation's own binding.
 */
import { createHash } from "node:crypto";

import pMemoize from "p-memoize";
import * as v from "valibot";

/**
 * HASH's Kratos session cookie, the only cookie the server reads or passes
 * on.
 */
export const hashSessionCookie = "ory_kratos_session";

/**
 * How long a resolved session is reused. A logout or revoked session reaches
 * the server this much later at most, in exchange for one hash-api call per
 * session per window rather than one per request: a turn makes about twenty
 * requests, and each check costs hash-api a Kratos session check and a user
 * lookup.
 */
const cacheTtlMs = 30_000;

/**
 * How many resolved sessions the cache holds at most. It bounds what is
 * kept, not who is let in: a session evicted early is checked again.
 */
const cacheMaxEntries = 1_024;

/** An answer that never comes bounds the request rather than hanging it. */
const sessionCheckTimeoutMs = 5_000;

/**
 * The session's account alone: hash-api answers it from the session, with
 * no graph query, and applies its own rule for a completed signup.
 */
const sessionAccountQuery =
  "query brunchSessionActor { sessionAccount { webId accountSignupComplete } }";

/** hash-api refuses the query with this code when the request has no session. */
const sessionRefusalSchema = v.object({
  errors: v.pipe(
    v.array(v.object({ extensions: v.object({ code: v.string() }) })),
    v.someItem((error) => error.extensions.code === "FORBIDDEN"),
  ),
});

const sessionAccountAnswerSchema = v.object({
  data: v.object({
    sessionAccount: v.object({
      webId: v.pipe(v.string(), v.minLength(1)),
      accountSignupComplete: v.boolean(),
    }),
  }),
});

/** Resolved sessions, keyed by a digest of the session cookie. */
export type SessionActorCache = Map<
  string,
  { readonly actorKey: string; readonly expiresAt: number }
>;

/** Where a failed session check is told; given no session, cookie or answer body. */
export type SessionCheckWarning = (
  message: string,
  fields?: Readonly<Record<string, unknown>>,
) => void;

/**
 * A request's HASH session: its actor, or why it has none. `refused` (no
 * session cookie, a session hash-api doesn't sign in, an account mid-signup,
 * or no hash-api configured) is an HTTP 401; `unavailable` (hash-api can't
 * answer) is a 503.
 */
export type HashSessionActor =
  | {
      readonly kind: "actor";
      /** Who acts: `hash:` and the account's web. */
      readonly actorKey: string;
      /** The session account's web, not a conversation's target web. */
      readonly webId: string;
    }
  | { readonly kind: "refused" }
  | { readonly kind: "unavailable" };

const actorKeyPrefix = "hash:";

/**
 * The session cookie's pair, alone. Every other cookie the browser sends to
 * the server's host stays out of the hash-api call.
 */
const sessionCookiePair = (headers: Headers): string | undefined => {
  const prefix = `${hashSessionCookie}=`;
  return (headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix) && part.length > prefix.length);
};

/** Keys the cache by digest, so a full session is never held as a key. */
const cacheKey = (cookiePair: string) =>
  createHash("sha256").update(cookiePair).digest("hex");

/** The actor of a HASH user: their web, prefixed to keep HASH users apart from other actors. */
const sessionActor = (actorKey: string): HashSessionActor => ({
  kind: "actor",
  actorKey,
  webId: actorKey.slice(actorKeyPrefix.length),
});

type Answer =
  | { readonly kind: "actor"; readonly actorKey: string }
  | { readonly kind: "signup-incomplete" }
  | { readonly kind: "unauthenticated" }
  | { readonly kind: "unavailable" };

const askHashApi = async (
  graphqlUrl: URL,
  cookiePair: string,
  logWarning: SessionCheckWarning,
): Promise<Answer> => {
  let response: Response;
  try {
    response = await fetch(graphqlUrl, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        cookie: cookiePair,
      },
      body: JSON.stringify({ query: sessionAccountQuery }),
      // Following a redirect would hand the session to its target.
      redirect: "manual",
      signal: AbortSignal.timeout(sessionCheckTimeoutMs),
    });
  } catch (error) {
    logWarning("HASH session check failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { kind: "unavailable" };
  }
  if (response.status !== 200) {
    // Unread, the answer would hold its connection until the server ends it.
    response.body?.cancel().catch(() => {});
  }
  const body: unknown =
    response.status === 200
      ? await response.json().catch(() => undefined)
      : undefined;
  if (body === undefined) {
    logWarning("HASH session check answered unexpectedly", {
      status: response.status,
    });
    return { kind: "unavailable" };
  }
  if (v.is(sessionRefusalSchema, body)) {
    return { kind: "unauthenticated" };
  }
  const answer = v.safeParse(sessionAccountAnswerSchema, body);
  if (!answer.success) {
    logWarning("HASH session check named no account");
    return { kind: "unavailable" };
  }
  const { webId, accountSignupComplete } = answer.output.data.sessionAccount;
  return accountSignupComplete
    ? { kind: "actor", actorKey: `${actorKeyPrefix}${webId}` }
    : { kind: "signup-incomplete" };
};

/** `value` without any `/` that ends it. */
const withoutTrailingSlashes = (value: string) => {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") {
    end -= 1;
  }
  return value.slice(0, end);
};

/**
 * A resolver of a request's HASH session, from its headers alone. Only a
 * complete account's answer is cached, for 30 seconds, so finishing signup
 * takes effect on the next request and a refusal is always asked again;
 * the cache holds at most 1,024 sessions. Concurrent lookups of one session
 * through one resolver share a single hash-api call. Pass one `cache` to
 * resolvers that should share answers; by default each resolver keeps its
 * own.
 */
export const hashSessionActorResolver = ({
  apiOrigin,
  cache = new Map(),
  logWarning,
}: {
  /** hash-api's origin. Unset or empty refuses every request. */
  readonly apiOrigin: string | undefined;
  readonly cache?: SessionActorCache;
  readonly logWarning: SessionCheckWarning;
}): ((request: { readonly headers: Headers }) => Promise<HashSessionActor>) => {
  const graphqlUrl = apiOrigin
    ? new URL("graphql", `${withoutTrailingSlashes(apiOrigin)}/`)
    : undefined;
  // Keyed by the session's digest; `cache: false` shares only a lookup in
  // flight, so no answer, and no refusal or failure, outlives its call.
  const lookUp = pMemoize(
    async (
      key: string,
      url: URL,
      cookiePair: string,
    ): Promise<HashSessionActor> => {
      // The answer counts from when it was asked for.
      const askedAt = Date.now();
      const answer = await askHashApi(url, cookiePair, logWarning);
      if (answer.kind === "unavailable") {
        return answer;
      }
      // An account mid-signup is refused exactly as an anonymous caller is,
      // as hash-api treats it outside GraphQL.
      if (answer.kind !== "actor") {
        return { kind: "refused" };
      }
      // Entries may lapse while the lookup runs: judge them as of now.
      const now = Date.now();
      for (const [entryKey, entry] of cache) {
        if (entry.expiresAt <= now) {
          cache.delete(entryKey);
        }
      }
      // Re-inserted, the session counts as the newest; the oldest go first.
      cache.delete(key);
      for (const oldestKey of cache.keys()) {
        if (cache.size < cacheMaxEntries) {
          break;
        }
        cache.delete(oldestKey);
      }
      cache.set(key, {
        actorKey: answer.actorKey,
        expiresAt: askedAt + cacheTtlMs,
      });
      return sessionActor(answer.actorKey);
    },
    { cache: false },
  );
  return async ({ headers }) => {
    const cookiePair = sessionCookiePair(headers);
    if (!graphqlUrl || !cookiePair) {
      return { kind: "refused" };
    }
    const key = cacheKey(cookiePair);
    const cached = cache.get(key);
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      return sessionActor(cached.actorKey);
    }
    return lookUp(key, graphqlUrl, cookiePair);
  };
};
