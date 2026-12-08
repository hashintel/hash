/**
 * The durable agents server: Brunch's chat surface on Pi Durable, speaking AI
 * SDK's UI message stream protocol, so the stock `DefaultChatTransport` (with
 * `api` at this app's `/chat`) is its client.
 *
 * - `POST /chat` takes `DefaultChatTransport`'s body (`id`, `messages`,
 *   `trigger`, `messageId`), submits the last user message once per message id
 *   as a `brunch.user` or `brunch.ledger-comments` input (`brunchUserInput`),
 *   recording a new version load it carries for the `version_load` section
 *   in the same commit (`version-load.ts`), and answers with
 *   that submission's UI message stream. The submission's request ID is
 *   the message id in the chat namespace (`chatRequestId`); 409 when that
 *   names a submission other than an input. It is the only
 *   route that creates a conversation, and only when `admitNewConversation`
 *   lets the request.
 * - `GET /chat/:id/stream` (the transport's `reconnectToStream`) answers 204
 *   when the conversation is idle, else the running input's stream from the
 *   committed view on. A reconnect that reopens an owner can follow work it
 *   recovered even if it settled during open; 404 for an unknown conversation.
 *   If the last run ended because crashes kept cutting it off (Pi Durable's
 *   `restart_limit` or `interrupted`), reconnect replays that failed input,
 *   ending in an `error` chunk, under the same message ID, until a newer run
 *   starts.
 * - `POST /chat/:id/abort` stops the conversation; AI SDK's `stop()` only
 *   drops the client's fetch, so a client calls it itself. It answers 204
 *   once the stop is stored (its work marked aborted, queued inputs
 *   withdrawn), not once that work has unwound: a tool or model call that
 *   ignores its abort signal unwinds behind the answer, and a failure there
 *   goes to `onStopError`. 404 for an unknown conversation.
 * - `GET /chat/:id/messages` answers the conversation's history as AI SDK
 *   `UIMessage[]` (`historyHandler`), projected with the live stream's own
 *   options; 404 for an unknown conversation.
 * - Any `HEAD` request is answered 405, on these routes and on any mounted
 *   on `app` later.
 * - Any `POST` whose `Content-Type` is not `application/json` is answered
 *   415 before its body is read, on these routes and on any mounted on `app`
 *   later, the browser-call routes among them: a page of another origin can
 *   send a plain-text or form POST without a preflight, but not a JSON one,
 *   so with no HASH entry in front of the listener none reaches a route.
 *
 * Each SSE stream (`POST /chat`'s and a reconnect's) carries a comment
 * heartbeat after `sseHeartbeatMs` without a byte, between events, so the
 * proxies in front (Cloudflare closes a response after 125 s of silence)
 * keep a turn's stream open while it waits on the user or a browser call.
 * AI SDK's parser skips comments; a heartbeat is not a watcher, and a
 * stream's end or cancel stops it.
 *
 * Each conversation is its own Harness on its own storage (see
 * `createConversationRegistry`), checked to still own that storage before
 * every request. The server's limits (`DurableAgentsServerLimits`) bound a
 * run's tool rounds, the process's model requests in flight, how long a turn
 * runs with nobody watching, and how often a task may crash its process.
 */
import {
  BACKGROUND_CONTEXT,
  type Context,
} from "@earendil-works/chord/context";
import {
  DEFAULT_RESTART_LIMIT,
  LiveDoc,
  type SubmissionId,
} from "@earendil-works/pi-durable";
import {
  createUIMessageStreamResponse,
  type TextUIPart,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { type Context as HonoContext, Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { withSseHeartbeat } from "@hashintel/brunch-agent/server";

import {
  invalidConversationId,
  parseStoredId,
  storedIdRefusal,
} from "../shared/stored-id";
import { createAbandonedTurns } from "./durable-agents-server/abandoned-turns";
import {
  type AcquireOptions,
  type ConversationRegistryOptions,
  type ConversationScope,
  type ConversationSeed,
  createConversationRegistry,
  type OpenConversation,
} from "./durable-agents-server/conversation-registry";
import { historyHandler } from "./durable-agents-server/history";
import { queuedInputRecorder } from "./durable-agents-server/queued-input";
import { createRequestSlots } from "./durable-agents-server/request-slots";
import { endedByCrashes } from "./durable-agents-server/shared/crash-ending";
import {
  chatRequestId,
  type InputRequest,
} from "./durable-agents-server/shared/input-entry";
import {
  followSubmission,
  replayCrashEnding,
} from "./durable-agents-server/submission-stream";
import {
  brunchUserInput,
  type ChatInput,
} from "./durable-agents-server/user-input";
import { recordVersionLoad } from "./durable-agents-server/version-load";

export type {
  ConversationScope,
  ConversationSeed,
  OpenConversation,
} from "./durable-agents-server/conversation-registry";
export type { RequestSlotsState } from "./durable-agents-server/request-slots";

/** Why a chat request is refused before its submission. */
export type ChatRefusal = {
  readonly status: 400 | 404 | 409 | 413;
  readonly error: string;
};

/** The most text a chat request's message may carry, across its text parts, in UTF-16 code units. */
const maxUserTextLength = 100_000;

export type DurableAgentsServerLimits = {
  /** Tool rounds one run takes at most; a run that reaches it fails with `turn_limit`. */
  readonly maxTurns: number;
  /** Model requests in flight at once in this process, across conversations; more wait for a slot. */
  readonly maxConcurrentRequests: number;
  /** How long a running turn may go with no client stream and no claimed browser call before it is aborted. */
  readonly abandonedTurnMs: number;
  /**
   * Restarts in a row after which Pi Durable ends a task a crash keeps
   * cutting off (`settings.restartLimit`). Finite: a task a crash keeps
   * cutting off must end.
   */
  readonly restartLimit: number;
};

export const defaultServerLimits: DurableAgentsServerLimits = {
  // The model issues one tool call per response, so a realistic HASH net build takes about one round per element.
  maxTurns: 100,
  maxConcurrentRequests: 16,
  abandonedTurnMs: 10 * 60_000,
  restartLimit: DEFAULT_RESTART_LIMIT,
};

export type DurableAgentsServerOptions = ConversationRegistryOptions & {
  /** Tools the browser runs; their calls stream for the client's `onToolCall`. */
  readonly clientToolNames: ReadonlySet<string>;
  /** Of those, the ones streamed as dynamic tools; the live stream and the history route agree. */
  readonly dynamicClientToolNames?: ReadonlySet<string>;
  /**
   * Runs on a `POST /chat` that names a conversation that does not exist,
   * before anything is created, with the request's whole body and the
   * request. A refusal answers the request and creates nothing; a seed is
   * written in the commit that creates the conversation. Absent, every chat
   * request creates its conversation.
   */
  readonly admitNewConversation?: (
    body: Readonly<Record<string, unknown>>,
    request: HonoContext,
  ) => ChatRefusal | ConversationSeed | undefined;
  /**
   * Runs on every route that names an existing conversation, before anything
   * acts on it for the request: before the request counts as watching it, and
   * before an open recovers or resumes its work (on a conversation not open
   * here, through a read-only Harness), so a host can check the request
   * against what the conversation records, such as who owns it. It may only
   * read. A response refuses the request and is its answer. A conversation
   * `POST /chat` creates is admitted once its creating commit is stored.
   */
  readonly admitConversation?: (
    conversation: ConversationScope,
    request: HonoContext,
  ) => Promise<Response | undefined>;
  /**
   * Runs on every `POST /chat` before its submission, with the request's
   * whole body, so a host can check or record what its client sends beside
   * the messages (AI SDK's `body` option), such as the browser's document
   * binding. A refusal answers the request instead of submitting.
   */
  readonly admitChat?: (
    conversation: OpenConversation,
    body: Readonly<Record<string, unknown>>,
  ) => Promise<ChatRefusal | undefined>;
  /** Any of the limits, over `defaultServerLimits`. */
  readonly limits?: Partial<DurableAgentsServerLimits>;
  /**
   * Whether a request's error means the server is unavailable for now, such
   * as a storage connection that did not come in time: answered 503 with
   * `Retry-After` instead of 500.
   */
  readonly isUnavailable?: (error: unknown) => boolean;
  /**
   * Told when a request fails with an unexpected error and is answered 500;
   * `console.error` when absent. Not told for `HTTPException` or errors
   * `isUnavailable` answers 503 for.
   */
  readonly onRequestError?: (error: unknown) => void;
  /**
   * Told when a stopped conversation's work fails to unwind after the stop
   * answered, so no request is left to tell; `console.error` when absent.
   * Not told during `close`, which ends that wait itself.
   */
  readonly onStopError?: (conversationId: string, error: unknown) => void;
  /**
   * How long a turn's stream may go without a byte before it carries an SSE
   * comment heartbeat (`withSseHeartbeat`), so a proxy in front keeps it open
   * while the turn waits; `defaultSseHeartbeatMs` (30 s) when absent.
   */
  readonly sseHeartbeatMs?: number;
  readonly context?: Context;
};

/**
 * What `DefaultChatTransport` POSTs, as far as this server reads it. Its
 * messages stay unread until `userInput` reads the last one.
 */
type ChatRequestBody = {
  readonly id: string;
  readonly messages: readonly unknown[];
  readonly trigger: "submit-message" | "regenerate-message";
  readonly messageId?: string;
};

const isChatRequestBody = (body: unknown): body is ChatRequestBody => {
  if (typeof body !== "object" || body === null) return false;
  const { id, messages, trigger } = body as Record<string, unknown>;
  return (
    typeof id === "string" &&
    id.length > 0 &&
    Array.isArray(messages) &&
    (trigger === "submit-message" || trigger === "regenerate-message")
  );
};

/** The text a message part adds: a `TextUIPart`'s text; any other part, or one whose text is not a string, adds none. */
const partText = (part: unknown): TextUIPart["text"] | undefined =>
  typeof part === "object" &&
  part !== null &&
  "type" in part &&
  part.type === ("text" satisfies TextUIPart["type"]) &&
  "text" in part &&
  typeof part.text === "string"
    ? part.text
    : undefined;

/**
 * The user message a submit-message request sends: the last message, its
 * text parts joined, as an input. Only what this reads of the last message is
 * checked: it is refused when it is not a user message, or is one without a
 * string `id` and a list of `parts`, with 400; when its id is not one the
 * storage keeps as it is (`parseStoredId`), with 400; and when its text is
 * longer than `maxUserTextLength`, with 413.
 */
const userInput = (
  messages: readonly unknown[],
): (ChatInput & { readonly requestId: UIMessage["id"] }) | ChatRefusal => {
  const message = messages.at(-1);
  if (
    typeof message !== "object" ||
    message === null ||
    !("role" in message) ||
    message.role !== ("user" satisfies UIMessage["role"])
  )
    return { status: 400, error: "The last message must be a user message." };
  if (
    !("id" in message) ||
    typeof message.id !== "string" ||
    !("parts" in message) ||
    !Array.isArray(message.parts)
  )
    return {
      status: 400,
      error: "The last message must have a string id and a list of parts.",
    };
  if (parseStoredId(message.id) === undefined)
    return { status: 400, error: storedIdRefusal("The last message's id") };
  const parts: readonly unknown[] = message.parts;
  const text = parts.flatMap((part) => partText(part) ?? []).join("");
  if (text.length > maxUserTextLength)
    return {
      status: 413,
      error: `The message must be at most ${maxUserTextLength} characters.`,
    };
  return { requestId: message.id, ...brunchUserInput(text) };
};

const unknownConversation = "Unknown conversation.";

/** Whether a `Content-Type` names JSON (`application/json`, with any parameters). */
const isJsonMediaType = (contentType: string | undefined) =>
  contentType?.split(";", 1)[0]?.trim().toLowerCase() === "application/json";

/** What a 503 tells the client to wait before it tries again, in seconds. */
export const unavailableRetryAfterSeconds = 1;

export const createDurableAgentsServer = (
  options: DurableAgentsServerOptions,
) => {
  const context = options.context ?? BACKGROUND_CONTEXT;
  const limits = { ...defaultServerLimits, ...options.limits };
  const requestSlots = createRequestSlots(limits.maxConcurrentRequests);
  const { now } = options;
  const turns = createAbandonedTurns({
    timeoutMs: limits.abandonedTurnMs,
    now,
    // Only called once a conversation is open, after the registry exists.
    ifOwned: (conversationId) => conversations.ifOwned(conversationId),
    context,
  });
  const conversations = createConversationRegistry(
    options,
    {
      maxTurns: limits.maxTurns,
      restartLimit: limits.restartLimit,
      requestSlots,
      onOpen: (conversationId) => turns.opened(conversationId),
    },
    context,
  );
  const projection = {
    clientToolNames: options.clientToolNames,
    dynamicClientToolNames: options.dynamicClientToolNames,
  };
  const app = new Hono();

  // Hono answers HEAD with the GET route, which would follow a turn or open a conversation; no HEAD route matches.
  app.use("*", async (ctx, next) =>
    ctx.req.method === "HEAD" ? ctx.body(null, 405) : next(),
  );

  // Only a JSON POST, which no cross-origin page sends without the CORS preflight a route never answers.
  app.use("*", async (ctx, next) =>
    ctx.req.method === "POST" &&
    !isJsonMediaType(ctx.req.header("content-type"))
      ? ctx.text("A POST must have Content-Type application/json.", 415)
      : next(),
  );

  const reportStopError =
    options.onStopError ??
    ((conversationId: string, error: unknown) => {
      // oxlint-disable-next-line no-console -- No request is left to answer with it.
      console.error("Stopping conversation %s failed:", conversationId, error);
    });

  const reportRequestError =
    options.onRequestError ??
    ((error: unknown) => {
      // oxlint-disable-next-line no-console -- As Hono's default handler, which this one replaces.
      console.error(error);
    });

  // Hono's own handler, but a request the server could not serve for now is a 503 the client may retry.
  app.onError((error, ctx) => {
    if (options.isUnavailable?.(error) === true) {
      ctx.header("Retry-After", String(unavailableRetryAfterSeconds));
      return ctx.text("The server is busy; try again shortly.", 503);
    }
    if (error instanceof HTTPException) return error.getResponse();
    reportRequestError(error);
    return ctx.text("Internal Server Error", 500);
  });

  // A conversation ID is its storage key: one the storage would not keep as it is never reaches it.
  app.use("/chat/:id/*", async (ctx, next) =>
    parseStoredId(ctx.req.param("id")) === undefined
      ? ctx.text(invalidConversationId, 400)
      : next(),
  );

  /** A UI message stream as SSE, with heartbeats while it is quiet, which no cache may store: it carries the conversation. */
  const streamResponse = (stream: ReadableStream<UIMessageChunk>) =>
    withSseHeartbeat(
      createUIMessageStreamResponse({
        stream,
        headers: { "Cache-Control": "no-store" },
      }),
      { intervalMs: options.sseHeartbeatMs },
    );

  /** A client stream of `submission`, counted as watching the conversation until it ends. */
  const follow = async (
    { root }: OpenConversation,
    submission: Parameters<typeof followSubmission>[1],
    signal: AbortSignal,
    detach: () => void,
  ) =>
    streamResponse(
      await followSubmission(
        root,
        submission,
        projection,
        context,
        detach,
        signal,
      ),
    );

  /** The acquisition of a request's conversation, admitted by `admitConversation`. */
  const admitted = (
    request: HonoContext,
    rest: Omit<AcquireOptions<Response>, "admit"> = {},
  ): AcquireOptions<Response> => {
    const { admitConversation } = options;
    return {
      ...rest,
      ...(admitConversation === undefined
        ? {}
        : {
            admit: (conversation) => admitConversation(conversation, request),
          }),
    };
  };

  /**
   * A request's watch of a conversation: attached once the request is
   * admitted (a chat once `admitChat` admits it too), before the request's own
   * reads, so it invalidates an abandonment check in flight. A reconnect
   * attaches on admission, before an open recovers or resumes anything.
   */
  const watchOf = (conversationId: string) => {
    let detach: (() => void) | undefined;
    return {
      attach: () => {
        detach ??= turns.attach(conversationId);
      },
      detach: () => detach?.(),
    };
  };

  /** Admit the last user message, once per message id, and stream its answer. */
  app.post("/chat", async (ctx) => {
    const body: unknown = await ctx.req.json().catch(() => undefined);
    if (!isChatRequestBody(body)) {
      return ctx.text("Expected an AI SDK chat request.", 400);
    }
    if (parseStoredId(body.id) === undefined) {
      return ctx.text(invalidConversationId, 400);
    }
    if (body.trigger === "regenerate-message") {
      return ctx.text("Regenerating a message is not supported.", 400);
    }
    const input = userInput(body.messages);
    if ("error" in input) return ctx.text(input.error, input.status);
    // Attached once `admitChat` admits it, not on admission alone: a refused chat neither watches the turn nor restarts its abandonment clock.
    const watch = watchOf(body.id);
    const acquisition = admitted(ctx);
    let following = false;
    try {
      let conversation = await conversations.acquire(body.id, acquisition);
      if (conversation === undefined) {
        const admission = options.admitNewConversation?.(body, ctx);
        if (admission !== undefined && "error" in admission)
          return ctx.text(admission.error, admission.status);
        conversation = await conversations.create(
          body.id,
          admission,
          acquisition,
        );
      }
      if ("refused" in conversation) return conversation.refused;
      const refusal = await options.admitChat?.(conversation, body);
      if (refusal !== undefined) return ctx.text(refusal.error, refusal.status);
      // Before the request's own reads, so it invalidates an abandonment check in flight.
      watch.attach();
      const { harness, root } = conversation;
      // A repeated message id finds its original submission and records no version load.
      // Admission deliberately does not use the response's cancellation signal.
      const requestId = chatRequestId(input.requestId);
      const submissionId = await root.commit(async (tx) => {
        const existing = await tx.submissionByRequest(root.id, requestId);
        // Pi refuses a request ID of another submission type with an untyped error; this is its check.
        if (existing !== undefined)
          return existing.type === "input" ? existing.id : undefined;
        const recordQueued = await queuedInputRecorder(tx, root.id);
        const request: InputRequest = { requestId: input.requestId };
        const submitted = await root.admit(tx, {
          type: "input",
          content: input.content,
          // The entry keeps the message ID as the client sent it, which history names its message by.
          entry: { ...input.entry, data: { ...input.entry.data, ...request } },
          requestId,
          whenBusy: "followUp",
        });
        await recordVersionLoad(tx, root.id, input, submitted);
        await recordQueued(input, input.requestId, submitted);
        return submitted;
      }, context);
      if (submissionId === undefined)
        return ctx.text(
          "The message id already names a submission that is not a chat message.",
          409,
        );
      const submission = await harness.submission(submissionId, context);
      if (submission === undefined)
        throw new Error(`Submission ${submissionId} is missing.`);
      const response = await follow(
        conversation,
        submission,
        ctx.req.raw.signal,
        watch.detach,
      );
      following = true;
      return response;
    } finally {
      if (!following) watch.detach();
    }
  });

  /**
   * Follow the input the running run answers, from the committed view; 204
   * when idle. When the newest run crashes ended (`endedByCrashes`) and no
   * run followed it, replay its first input's response and the error it ended in.
   */
  app.get("/chat/:id/stream", async (ctx) => {
    const conversationId = ctx.req.param("id");
    // An admitted reconnect invalidates an abandonment check before starting its own reads.
    const watch = watchOf(conversationId);
    let following = false;
    try {
      let recoveringInput: SubmissionId | undefined;
      const conversation = await conversations.acquire(
        conversationId,
        admitted(ctx, {
          onAdmitted: watch.attach,
          onRecoveringInput: (input) => {
            recoveringInput = input;
          },
        }),
      );
      if (conversation === undefined) return ctx.text(unknownConversation, 404);
      if ("refused" in conversation) return conversation.refused;
      const { harness, root } = conversation;
      // The opening reconnect has already selected its input. Other requests
      // select independently and do not inherit that owner's recovery result.
      const live =
        recoveringInput === undefined
          ? await harness.snapshot(LiveDoc, root.id, context)
          : undefined;
      const failure =
        live?.run === undefined &&
        live?.runFailure !== undefined &&
        endedByCrashes(live.runFailure.reason)
          ? live.runFailure
          : undefined;
      const followed =
        recoveringInput ?? live?.run?.inputs.at(0) ?? failure?.inputs.at(0);
      if (followed === undefined) return ctx.body(null, 204);
      const submission = await harness.submission(followed, context);
      if (submission === undefined) return ctx.body(null, 204);
      if (failure !== undefined) {
        const stream = await replayCrashEnding(
          root,
          submission,
          failure.taskId,
          projection,
          context,
        );
        if (stream === undefined) return ctx.body(null, 204);
        const current = await harness.snapshot(LiveDoc, root.id, context);
        if (
          current?.run !== undefined ||
          current?.runFailure?.taskId !== failure.taskId
        ) {
          await stream.cancel();
          return ctx.body(null, 204);
        }
        return streamResponse(stream);
      }
      const response = await follow(
        conversation,
        submission,
        ctx.req.raw.signal,
        watch.detach,
      );
      following = true;
      return response;
    } finally {
      if (!following) watch.detach();
    }
  });

  /** Each stop whose work is still unwinding, so `close` waits for it. */
  const unwinding = new Set<Promise<void>>();
  let closing = false;

  /**
   * Stop the conversation: withdraw queued inputs and abort its current work,
   * answering once that is stored, while the work unwinds behind the answer.
   */
  app.post("/chat/:id/abort", async (ctx) => {
    const conversationId = ctx.req.param("id");
    const conversation = await conversations.acquire(
      conversationId,
      admitted(ctx),
    );
    if (conversation === undefined) return ctx.text(unknownConversation, 404);
    if ("refused" in conversation) return conversation.refused;
    const { root } = conversation;
    // Pi's `abort` puts its commit (the abort marks, the queued inputs
    // withdrawn) on the Session's line as it is called, then waits for the
    // conversation to be idle, which a tool or model call that ignores its
    // signal can hold off indefinitely.
    const unwound: Promise<void> = root
      .abort(context)
      .catch((error: unknown) => {
        // A close ends the wait with the Harness's closed error.
        if (!closing) reportStopError(conversationId, error);
      })
      .finally(() => unwinding.delete(unwound));
    unwinding.add(unwound);
    // A commit after it on the line is delivered once the abort's is stored, and fails if that failed.
    await root.commit(() => undefined, context);
    return ctx.body(null, 204);
  });

  /** The conversation's history, as the live stream projects it. */
  app.get(
    "/chat/:id/messages",
    historyHandler({
      acquire: (conversationId, request) =>
        conversations.acquire(conversationId, admitted(request)),
      context,
      ...projection,
    }),
  );

  return {
    app,
    conversations,
    /** `conversations.acquire`, admitted for `request` by `admitConversation`: for the routes mounted beside the app. */
    acquireFor: (conversationId: string, request: HonoContext) =>
      conversations.acquire(conversationId, admitted(request)),
    /** The Harness clock, for the browser-call routes mounted beside the app. */
    now,
    requestSlots: { state: requestSlots.state },
    close: async () => {
      closing = true;
      turns.close();
      await conversations.close();
      await Promise.all(unwinding);
    },
  };
};
