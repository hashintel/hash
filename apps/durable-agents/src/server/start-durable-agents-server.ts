/**
 * The durable agents server as one process serves it: the chat surface
 * (`createDurableAgentsServer`) with Brunch's HASH agent (`createHashAgent`),
 * every conversation in its own Postgres schema on the process's shared pool,
 * and the browser-call routes beside it, served on Node's `http`.
 *
 * - `POST /chat`, `GET /chat/:id/stream`, `POST /chat/:id/abort`: the chat
 *   surface, whose client is AI SDK's stock `DefaultChatTransport`.
 * - `GET /chat/:id/messages`: the conversation's history for a panel that
 *   opens it.
 * - `POST /conversations/:id/browser-calls/:callId` (claim) and its `/start`,
 *   `/lease`, `/result` and `/fail`: the browser half of a waiting call.
 * - `POST /conversations/:id/browser-calls/hand-edits`: the panel's report of
 *   a hand edit, admitted as a `brunch.hand-edit` note the model reads.
 * - `GET /health`: the process's liveness, outside HASH's entry.
 *
 * A chat request carries its browser's document binding beside the messages
 * (`body: { binding }` on the transport, Brunch's `BrowserContext["binding"]`).
 * Only a request with a valid binding creates a conversation, bound to it in
 * the commit that creates it, so the calls its turn issues are claimable by
 * that binding; a malformed binding, one whose document ID is not 1 to 256
 * identifier characters (`[A-Za-z0-9_.:~-]`) included, is refused with 400,
 * a different binding later with 409, and a request without one leaves a
 * bound conversation as
 * it is, is refused with 409 by an unbound one (which a binding binds), and
 * creates none (404). Save's description names the bound document: the
 * agent's bound Save is installed on every open, before scheduling resumes,
 * and right after a binding's own commit, before the submission.
 *
 * With `hashEntry`, HASH's entry (`createHashEntry`) runs in front of every
 * route but `/health`: credentialed CORS, the session actor, the identity route, ownership
 * by instance ID and the turn limit on `POST /chat`; a new conversation
 * records its actor and web in its creating commit, and every route that
 * opens a conversation, the browser-call routes included, refuses another.
 *
 * With neither `hashEntry` nor a trusted proxy in front, the listener serves
 * only a request whose `Host` is its own loopback authority (`serveNode`'s
 * `loopbackHostOnly`), and answers any other 421.
 *
 * The server migrates the conversations' schema once as it starts, before it
 * listens (`migrateConversationsSchema`), so no request issues DDL.
 *
 * The process keeps a heartbeat (`startProcessHeartbeat`) from start until
 * its conversations are closed, so no other process's sweep takes over a
 * conversation it has open. With `sweep`, the process also resumes
 * conversations no request opens (`startConversationSweep`): at start and
 * periodically, it opens those that need running and that no live process
 * owns, so a restart finishes an interrupted turn with no browser connected.
 *
 * Limits come from the environment (`limitsFromEnvironment`) unless given.
 * A request that cannot get a pool connection within the pool's
 * `connectionTimeoutMillis`, or whose opening of its conversation waits that
 * long on a lock held elsewhere, is answered 503 with `Retry-After`. A request
 * body over `serveNode`'s `defaultMaxBodyBytes` is answered 413 before it is
 * read, and a POST that is not JSON 415 before any of its body is read
 * (`refuseNonJsonPost`), both before the entry's session check and with the
 * entry's CORS headers.
 */
import { randomUUID } from "node:crypto";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  type HarnessOptions,
  type ModelRef,
} from "@earendil-works/pi-durable";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import * as v from "valibot";

import {
  type BrowserContext,
  brunchRoutes,
  canonicalContent,
  sdcpnInitialDataSchema,
} from "@hashintel/brunch-agent";

import { createHashAgent, type HashAgent } from "../agent/hash-agent";
import {
  BrowserBindingDoc,
  bindBrowserDocument,
} from "../browser-call/browser-call";
import { createBrowserCallRouter } from "../browser-call/browser-call-router";
import { refuseNonJsonPost } from "../shared/json-post-only";
import {
  isPoolConnectTimeout,
  isStatementTimeout,
} from "../storage/postgres/postgres-config";
import {
  migrateConversationsSchema,
  postgresConversationClaim,
  postgresConversationExists,
  postgresConversationHeartbeat,
  postgresConversationStorage,
  postgresConversationWakes,
} from "./conversation-storage";
import {
  type ConversationSweep,
  defaultSweepIntervals,
  type SweepIntervals,
  startConversationSweep,
  startProcessHeartbeat,
} from "./conversation-sweep";
import {
  type ChatRefusal,
  type ConversationSeed,
  createDurableAgentsServer,
  type DurableAgentsServerLimits,
  type DurableAgentsServerOptions,
  type OpenConversation,
} from "./durable-agents-server";
import {
  createHashEntry,
  type HashEntryOptions,
} from "./start-durable-agents-server/hash-entry";
import { limitsFromEnvironment } from "./start-durable-agents-server/limits-from-environment";
import { serveNode } from "./start-durable-agents-server/serve-node";

import type { Pool } from "pg";

/** Where the browser-call routes are mounted: `<prefix>/:conversationId/browser-calls/:callId`. */
export const browserCallsPrefix = "/conversations";

export type StartDurableAgentsServerOptions = {
  /** 0 listens on any free port; the result says which. */
  readonly port: number;
  /** Loopback when absent. */
  readonly hostname?: string;
  /** Whether a proxy in front sets `Host` and `X-Forwarded-Proto` (`serveNode`'s `trustProxy`). */
  readonly trustProxy?: boolean;
  /** Told each unexpected error answered 500, in the app, the entry, or the Node adapter. */
  readonly onServeError?: (error: unknown) => void;
  /** The process's one pool; every conversation's schema is opened on it. */
  readonly pool: Pool;
  readonly models: HarnessOptions["models"];
  /** The model a new conversation's agent starts with. */
  readonly model: ModelRef;
  readonly settings?: HarnessOptions["settings"];
  /** Any of the limits, over the environment's (`limitsFromEnvironment`). */
  readonly limits?: Partial<DurableAgentsServerLimits>;
  /**
   * Told each of Pi Durable's reports, with the conversation whose Harness
   * made it: among them `task_interrupted`, a task crashes ended at the
   * restart limit (`restartLimit`).
   */
  readonly onReport?: DurableAgentsServerOptions["onReport"];
  /** Told when a stopped conversation's work fails to unwind after its stop answered. */
  readonly onStopError?: DurableAgentsServerOptions["onStopError"];
  /**
   * HASH's entry in front of every route (`createHashEntry`); `null` serves
   * without it, every request trusted, as a test or probe on loopback does.
   */
  readonly hashEntry: HashEntryOptions | null;
  /**
   * The sweep that resumes conversations no request opens: over the
   * conversations whose IDs start with `keyPrefix` (`""` for all), with any of
   * its intervals over `defaultSweepIntervals`. `null` sweeps nothing, as a
   * test whose conversations share the tables with other tests' does; the
   * process still heartbeats (every `defaultSweepIntervals.heartbeatMs`), so
   * other processes' sweeps leave its open conversations to it.
   */
  readonly sweep: {
    readonly keyPrefix: string;
    readonly intervals?: Partial<SweepIntervals>;
  } | null;
  /** Told when the heartbeat or the sweep fails: a heartbeat or its release, a pass, or a conversation it could not open. */
  readonly onSweepError?: (error: unknown, conversationId?: string) => void;
};

/** The longest of a binding's IDs: each is stored in the conversation's binding document. */
const maxBindingIdLength = 256;

/**
 * A binding's document ID: identifier characters only. Save's description
 * names it to the model, so it carries no text but an identifier.
 */
const documentIdPattern = /^[\w.:~-]+$/;

/** A chat body's `binding`: absent leaves the conversation as it is; one with a longer ID, or whose document ID is not an identifier, is malformed. */
const bindingOf = (
  body: Readonly<Record<string, unknown>>,
): BrowserContext["binding"] | "invalid" | undefined => {
  if (body.binding === undefined) return undefined;
  const parsed = v.safeParse(sdcpnInitialDataSchema, {
    binding: body.binding,
  });
  if (!parsed.success || parsed.output === undefined) return "invalid";
  const { binding } = parsed.output;
  return [
    binding.conversationId,
    binding.documentId,
    binding.incarnationId,
  ].every((id) => id === undefined || id.length <= maxBindingIdLength) &&
    documentIdPattern.test(binding.documentId)
    ? binding
    : "invalid";
};

const malformedBinding: ChatRefusal = {
  status: 400,
  error: "Expected a Brunch document binding.",
};

const unboundConversation: ChatRefusal = {
  status: 409,
  error: "The conversation is unbound; a document binding binds it.",
};

/** A new conversation needs the binding its browser calls are issued to, which its creating commit writes. */
export const admitNewConversation = (
  body: Readonly<Record<string, unknown>>,
): ChatRefusal | Required<Pick<ConversationSeed, "binding">> => {
  const binding = bindingOf(body);
  if (binding === "invalid") return malformedBinding;
  if (binding === undefined)
    return {
      status: 404,
      error: "Unknown conversation; a document binding creates one.",
    };
  return { binding };
};

/**
 * Bind an unbound conversation to the request's binding, then install the
 * bound Save before the submission; refuse a different binding, and a
 * request without one while the conversation is unbound.
 */
const admitBinding = async (
  conversation: OpenConversation,
  body: Readonly<Record<string, unknown>>,
  installBoundSave: HashAgent["installBoundSave"],
): Promise<ChatRefusal | undefined> => {
  const { harness, root } = conversation;
  const binding = bindingOf(body);
  if (binding === "invalid") return malformedBinding;
  if (binding === undefined) {
    const stored = (
      await harness.snapshot(BrowserBindingDoc, root.id, BACKGROUND_CONTEXT)
    )?.binding;
    return stored === undefined || stored === null
      ? unboundConversation
      : undefined;
  }
  const bound = await harness.commit(async (tx) => {
    const current = (await tx.doc(BrowserBindingDoc, root.id)).binding;
    if (current === null) {
      await bindBrowserDocument(tx, root.id, binding);
      return true;
    }
    return current === canonicalContent(binding);
  }, BACKGROUND_CONTEXT);
  if (!bound)
    return {
      status: 409,
      error: "The conversation is bound to a different document.",
    };
  await installBoundSave(conversation, BACKGROUND_CONTEXT);
  return undefined;
};

export const startDurableAgentsServer = async (
  options: StartDurableAgentsServerOptions,
) => {
  // Once, before anything reads the tables or the server listens: no request issues DDL.
  await migrateConversationsSchema(options.pool);
  const { agent, extensions, clientToolNames, installBoundSave } =
    createHashAgent();
  const entry =
    options.hashEntry === null
      ? undefined
      : createHashEntry({ ...options.hashEntry, browserCallsPrefix });
  // Names this process as the owner of each storage it opens, for other processes' sweeps.
  const processId = randomUUID();
  const server = createDurableAgentsServer({
    openStorage: postgresConversationStorage(
      options.pool,
      undefined,
      processId,
    ),
    claimStorage: postgresConversationClaim(options.pool, processId),
    storageExists: postgresConversationExists(options.pool),
    // Each conversation's Harness gets the agent's extensions over its own host binding.
    createRegistry: (host) => {
      const registry = createRegistry();
      for (const extension of extensions(host)) registry.install(extension);
      return registry;
    },
    models: options.models,
    agent: { ...agent, model: options.model },
    settings: options.settings,
    now: Date.now,
    // Before scheduling resumes, so no request after a reopen offers the placeholder Save.
    afterBind: installBoundSave,
    clientToolNames,
    // The panel runs a static client tool part itself; a browser call runs only through the browser-call routes.
    dynamicClientToolNames: clientToolNames,
    admitNewConversation: (body, request) => {
      const admission = admitNewConversation(body);
      return "error" in admission || entry === undefined
        ? admission
        : { ...admission, record: entry.recordActor(request) };
    },
    admitConversation: entry?.admitConversation,
    admitChat: (conversation, body) =>
      admitBinding(conversation, body, installBoundSave),
    limits: { ...limitsFromEnvironment(process.env), ...options.limits },
    onReport: options.onReport,
    onRequestError: options.onServeError,
    onStopError: options.onStopError,
    isUnavailable: (error) =>
      isPoolConnectTimeout(error) || isStatementTimeout(error),
  });
  server.app.route(
    browserCallsPrefix,
    createBrowserCallRouter({
      resolveHarness: async (conversationId, request) => {
        const conversation = await server.acquireFor(conversationId, request);
        if (conversation === undefined) return undefined;
        return "refused" in conversation
          ? conversation.refused
          : conversation.harness;
      },
      now: server.now,
    }),
  );
  // The entry is mounted before the server's routes, so it runs in front of
  // each of them; the server's app keeps its `onError`, so a storage timeout
  // is still a 503.
  const app = new Hono();
  // Catch unexpected throws in the outer app (health, HASH's entry) the same
  // way `server.app` and `serveNode` do, so none falls through to bare `console.error`.
  app.onError((error, ctx) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (options.onServeError !== undefined) options.onServeError(error);
    else {
      // oxlint-disable-next-line no-console -- As Hono's default handler, which this one replaces.
      console.error(error);
    }
    return ctx.text("Internal Server Error", 500);
  });
  // Ahead of the entry, so a load balancer's probe needs no session.
  app.get(brunchRoutes.health, (request) =>
    request.json({ status: "pass" }, 200, {
      "cache-control": "no-store",
      "content-type": "application/health+json",
    }),
  );
  entry?.mount(app);
  app.route("/", server.app);
  const reportSweepError =
    options.onSweepError ??
    ((error: unknown, conversationId?: string) => {
      // oxlint-disable-next-line no-console -- No request is left to answer with it.
      console.error("Sweep failed (conversation %s):", conversationId, error);
    });
  // Its first heartbeat lands before any conversation is opened in this process's name.
  const heartbeat = await startProcessHeartbeat({
    heartbeat: postgresConversationHeartbeat(options.pool, processId),
    heartbeatMs:
      options.sweep?.intervals?.heartbeatMs ??
      defaultSweepIntervals.heartbeatMs,
    onError: reportSweepError,
  });
  let sweep: ConversationSweep | undefined;
  if (options.sweep !== null) {
    sweep = await startConversationSweep({
      wakes: postgresConversationWakes(options.pool, {
        processId,
        keyPrefix: options.sweep.keyPrefix,
      }),
      conversations: server.conversations,
      now: server.now,
      intervals: options.sweep.intervals,
      onError: reportSweepError,
    });
  }
  const listener = await serveNode(app.fetch, {
    port: options.port,
    hostname: options.hostname,
    trustProxy: options.trustProxy,
    // Nothing in front checks who calls, so only a request addressed to loopback is served.
    loopbackHostOnly: options.hashEntry === null && options.trustProxy !== true,
    refuseTooLarge: entry?.refuseTooLarge,
    refuseUnread: entry?.refuseUnread ?? refuseNonJsonPost,
    onError: options.onServeError,
  }).catch(async (error: unknown) => {
    await sweep?.close();
    await server.close();
    await heartbeat.close();
    throw error;
  });
  return {
    port: listener.port,
    /** This process, as the storages it opens name their owner and its heartbeat row names it. */
    processId,
    /** Run a sweep pass now, after any in progress; nothing without a sweep. */
    sweep: () => sweep?.sweep() ?? Promise.resolve(),
    /**
     * Stop serving and sweeping, then close every conversation's Harness,
     * heartbeating until they are closed, and forget this process's
     * heartbeat, so another process may take its conversations over without
     * waiting for it to go stale. The pool stays the caller's.
     */
    close: async () => {
      await listener.close();
      await sweep?.close();
      await server.close();
      await heartbeat.close();
    },
  };
};
