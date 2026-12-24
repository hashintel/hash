/**
 * HASH's entry: what every request passes before a route acts on it.
 *
 * 1. Credentialed CORS for the exact origins configured. A request whose `Origin` is not one of them is refused 403
 *    before anything else; one without `Origin` (no browser page) goes on, still needing a session. Answers to an
 *    allowed origin carry the CORS headers, so the page can read every refusal after this one. A preflight allows
 *    `GET`, `POST`, `Content-Type` and `x-hash-web-id`, and every answer exposes `Retry-After`.
 * 2. Every answer is `Cache-Control: no-store`: each names a session's user.
 * 3. The session's actor, from the HASH session cookie alone (`hashSessionActorResolver`): 401 without a complete
 *    HASH account's session, 503 when hash-api cannot answer.
 * 4. The target web the request names in `x-hash-web-id`: the caller's choice of web, not the session account's,
 *    and no evidence of membership. It is compared with the web the conversation was created for; nothing is read
 *    from or done in that web on its strength.
 *
 * The conversation's storage key is `conversationInstanceId` of the session's actor and the conversation ID the path
 * names; nothing a client sends names it directly.
 */
import { type Context } from "@earendil-works/chord/context";
import {
  type Conversation,
  type ConversationRecord,
  type Harness,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";

import {
  conversationInstanceId,
  exactHttpOrigin,
  hashSessionActorResolver,
  parseCorsAllowedOrigins,
  type SessionCheckWarning,
} from "@hashintel/brunch-agent/server/http";

import { ConversationActorDoc } from "./hash-entry/conversation-actor-doc.ts";

import type { PostgresSnapshot } from "../storage/postgres/postgres-storage.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

/** The request header naming the conversation's target web. */
export const webIdHeader = "x-hash-web-id";

/** How long a browser may reuse a preflight's answer, in seconds. */
const preflightMaxAgeSeconds = 600;

export type HashEntryConfig = {
  /** hash-api's origin, whose GraphQL `sessionAccount` resolves the session cookie. */
  readonly apiOrigin: string;
  /** The exact origins whose pages may send the session cookie and read the answers. */
  readonly allowedOrigins: readonly string[];
};

export const hashEntryVariables = {
  apiOrigin: "API_ORIGIN",
  allowedOrigins: "HASH_AGENT_CORS_ALLOWED_ORIGINS",
} as const satisfies Record<keyof HashEntryConfig, string>;

/**
 * The entry's configuration, both required: `API_ORIGIN`, hash-api's origin, and `HASH_AGENT_CORS_ALLOWED_ORIGINS`,
 * comma-separated exact HTTP(S) origins without wildcards. Anything else throws.
 */
export const hashEntryFromEnvironment = (
  environment: NodeJS.ProcessEnv,
): HashEntryConfig => {
  const apiOrigin = exactHttpOrigin(
    environment[hashEntryVariables.apiOrigin]?.trim() ?? "",
  );
  if (apiOrigin === undefined) {
    throw new Error(
      `Set ${hashEntryVariables.apiOrigin} to hash-api's HTTP(S) origin; HASH's entry checks sessions there.`,
    );
  }
  const allowedOrigins = parseCorsAllowedOrigins(
    environment[hashEntryVariables.allowedOrigins],
    { variable: hashEntryVariables.allowedOrigins, wildcards: false },
  );
  if (allowedOrigins.length === 0) {
    throw new Error(
      `Set ${hashEntryVariables.allowedOrigins} to comma-separated exact HTTP(S) origins: the HASH pages that may call with their session.`,
    );
  }
  return { apiOrigin, allowedOrigins };
};

/** One header's value, when sent exactly once and not empty; `undefined` when absent, repeated or empty. */
export const singleHeaderOf = (
  request: IncomingMessage,
  name: string,
): string | undefined => {
  const values = request.headersDistinct[name];
  return values?.length === 1 && values[0] !== "" ? values[0] : undefined;
};

export type EntryDecision =
  | { readonly kind: "continue" }
  | { readonly kind: "answered" };

export type SessionActor = {
  readonly actorKey: string;
};

export const createHashEntry = ({
  apiOrigin,
  allowedOrigins,
  logWarning,
}: HashEntryConfig & { readonly logWarning: SessionCheckWarning }) => {
  const resolveActor = hashSessionActorResolver({ apiOrigin, logWarning });

  return {
    /**
     * Apply CORS and caching headers to `response`, and answer a refused origin or a preflight. `continue` when the
     * request goes on to a route.
     */
    admit: (
      request: IncomingMessage,
      response: ServerResponse,
    ): EntryDecision => {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Vary", "Origin");
      const origin = request.headers.origin;
      if (origin !== undefined) {
        if (!allowedOrigins.includes(origin)) {
          response.writeHead(403, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: "origin-not-allowed" }));
          return { kind: "answered" };
        }
        response.setHeader("Access-Control-Allow-Origin", origin);
        response.setHeader("Access-Control-Allow-Credentials", "true");
        response.setHeader("Access-Control-Expose-Headers", "Retry-After");
        if (
          request.method === "OPTIONS" &&
          request.headers["access-control-request-method"] !== undefined
        ) {
          response.writeHead(204, {
            "Access-Control-Allow-Methods": "GET, POST",
            "Access-Control-Allow-Headers": `Content-Type, ${webIdHeader}`,
            "Access-Control-Max-Age": String(preflightMaxAgeSeconds),
          });
          response.end();
          return { kind: "answered" };
        }
      }
      return { kind: "continue" };
    },

    /** The session's actor, or the status to refuse with: 401 without a session, 503 when hash-api cannot answer. */
    actorOf: async (
      request: IncomingMessage,
    ): Promise<
      | { readonly kind: "actor"; readonly actor: SessionActor }
      | { readonly kind: "refused"; readonly status: 401 | 503 }
    > => {
      const headers = new Headers();
      const cookie = request.headers.cookie;
      if (cookie !== undefined) {
        headers.set("cookie", cookie);
      }
      const actor = await resolveActor({ headers });
      switch (actor.kind) {
        case "actor":
          return { kind: "actor", actor: { actorKey: actor.actorKey } };
        case "refused":
          return { kind: "refused", status: 401 };
        case "unavailable":
          return { kind: "refused", status: 503 };
      }
    },
  };
};

export type HashEntry = ReturnType<typeof createHashEntry>;

/** The storage key of `conversationId` for `actorKey`: never taken from the client. */
export const conversationStorageKey = (
  actorKey: string,
  conversationId: string,
) => conversationInstanceId({ actorKey, conversationId });

/** Who asks, and which conversation binding they claim. */
export type ConversationBinding = {
  readonly actorKey: string;
  readonly webId: string;
};

/** Whether the stored binding is exactly `binding`: a missing or partial one admits nobody. */
export const bindingAllows = (
  stored: { readonly actorKey: string | null; readonly webId: string | null },
  binding: ConversationBinding,
) => stored.actorKey === binding.actorKey && stored.webId === binding.webId;

/** `harness`'s root conversation when `binding` may act on it; `absent` before the first commit, `forbidden` otherwise. */
export const harnessRootFor = async (
  harness: Harness,
  binding: ConversationBinding,
  context: Context,
): Promise<Conversation | "absent" | "forbidden"> => {
  const root = await harness.conversation(ROOT_CONVERSATION_ID, context);
  if (root === undefined) {
    return "absent";
  }
  const stored = await harness.snapshot(ConversationActorDoc, root.id, context);
  return stored !== undefined && bindingAllows(stored, binding)
    ? root
    : "forbidden";
};

/** `snapshot`'s root conversation when `binding` may act on it; `absent` before the first commit, `forbidden` otherwise. */
export const snapshotRootFor = async (
  snapshot: PostgresSnapshot,
  binding: ConversationBinding,
): Promise<ConversationRecord | "absent" | "forbidden"> => {
  const root = await snapshot.conversation(ROOT_CONVERSATION_ID);
  if (root === undefined) {
    return "absent";
  }
  const stored = await snapshot.doc(ConversationActorDoc, root.id);
  return bindingAllows(stored, binding) ? root : "forbidden";
};
