/**
 * The HASH agent server's HTTP listener, on Node's own `http`: HASH's entry (`hash-entry.ts`) in front of its three
 * routes, `POST /conversations/:conversationId/submit`, which stores a send and answers once it is stored, never
 * waiting for the model, `POST /conversations/:conversationId/abort`, which stops the conversation and answers its stop's
 * stored decision, never waiting for the stopped work to end (`abort.ts`), and
 * `GET /conversations/:conversationId/observe`, which streams the conversation's public record as server-sent events
 * (`observe.ts`). Every other path is 404.
 *
 * A submit request is checked in this order: origin and preflight, route, UTF-8 JSON content type (415), session
 * (401/503), conversation ID and `x-hash-web-id` (400), body (413 past `maxBodyBytes`, 400 for invalid UTF-8/JSON,
 * delivery key > 256 encoded bytes, or invalid input/context/comments), conversation binding (403), then ingress input
 * bounds (413 for input JSON > 64 KiB or text > 32,000 code points, before storage) and unsettled-send cap (503 with
 * `Retry-After` at > 8 placed + queued), then, for a new send only, its actor's budget (429 with `Retry-After` past 30 a
 * minute over all its conversations). A key the conversation already holds returns its stored receipt (200), uncounted.
 * With no writer open for the conversation, a snapshot is read first, and a refusal (403, 413 or 429) decided from it
 * opens and creates nothing.
 *
 * An abort request is checked as a submit is as far as its body, which must be an empty JSON object (400 otherwise),
 * then the conversation's binding (403), before anything is claimed. It answers `200 {status}`: `stop-requested` when
 * its stop marked a live run or withdrew a queued send, `already-settled` when it found nothing to stop, a conversation
 * not yet created included, which it does not create. A writer found stale is 503 with `Retry-After`.
 *
 * An observe request is checked as far as the session, the conversation ID and `x-hash-web-id`, as a submit is, then
 * the conversation's binding: 403 before any byte of the stream, and 503 with `Retry-After` when its writer is found
 * stale. Once the first frame is ready the session is checked again: 401 or 503 as before, and 403 when it is now
 * another actor's. Only then do the `200` headers go out, with the first frame. Each frame is written only once the
 * previous one was taken by the connection (`drain`), and the next is pulled from the observation only then. A client
 * that leaves, or the server's close, ends its observation whatever it awaits, a session lookup included: the
 * observation stops waiting for it, and starts nothing after it.
 *
 * Once it listens, it opens the conversations it was told to recover, in the background (`recover-conversations.ts`).
 * It looks for none itself: any other conversation is opened only by a send, or by a stop that finds work. An opened
 * conversation is closed again once it has been finished, unobserved and unused for a while
 * (`conversation-registry.ts`); the next request to it is answered as if it had stayed open.
 *
 * `close()` first seals the conversations, synchronously, so no writer opens and no send is admitted once it began; then
 * ends every observation, stops accepting connections, and waits for the observations' ends and every writer's close,
 * one still opening included; the caller owns the pool.
 */
import { once } from "node:events";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";

import { type ModelRef, type Report } from "@earendil-works/pi-durable";

import { isWellFormedText } from "../shared/well-formed-text.ts";
import { abortConversation } from "./abort.ts";
import { createConversationRegistry } from "./conversation-registry.ts";
import {
  conversationStorageKey,
  createHashEntry,
  type HashEntryConfig,
  singleHeaderOf,
  webIdHeader,
} from "./hash-entry.ts";
import { ObserveForbidden, observeConversation } from "./observe.ts";
import { recoverConversations } from "./recover-conversations.ts";
import { createSendBudget } from "./shared/send-budget.ts";
import { parseSubmitBody } from "./shared/user-input.ts";
import { ConversationUnavailable, submitToConversation } from "./submit.ts";

import type { Models } from "@earendil-works/pi-ai";
import type { SessionCheckWarning } from "@hashintel/brunch-agent/server/http";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";

/** The largest request body read, as Brunch's HASH route allows; a transport bound, not a limit on a send's size. */
const maxBodyBytes = 16 * 1024 * 1024;

/** A new conversation's `maxTurns` unless the server is given one: the tool rounds one run takes at most. */
export const defaultMaxTurns = 100;

/** Seconds a 503 asks the client to wait before retrying. */
const retryAfterSeconds = 1;

/** `promise`'s value, or `undefined` once `signal` aborts first; `promise` itself runs on, its rejection then ignored. */
const untilAborted = <T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T | undefined> =>
  new Promise<T | undefined>((resolve, reject) => {
    const onAbort = () => {
      resolve(undefined);
    };
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });

const conversationPath = /^\/conversations\/([^/]+)\/(submit|observe|abort)$/u;

/** How long an observation waits without a change before it sends a heartbeat comment, by default. */
const defaultObserveHeartbeatMs = 15_000;

export type HashAgentServerOptions = HashEntryConfig & {
  readonly host: string;
  readonly port: number;
  readonly pool: Pool;
  readonly schema: string;
  readonly models: Models;
  /** A new conversation's model. */
  readonly model: ModelRef;
  /** A new conversation's `maxTurns`, the tool rounds one run takes at most; `defaultMaxTurns` when absent. */
  readonly maxTurns?: number;
  readonly logWarning: SessionCheckWarning;
  /** Told each Pi Durable report of a conversation's writer, with its storage key. */
  readonly onReport: (storageKey: string, report: Report) => void;
  /** Told an unexpected error a request was answered 500 for, or the close of a retired or idle writer failed with. */
  readonly onServeError: (error: unknown) => void;
  /** The conversations to open once listening, to finish the work a stopped server left; none when absent. */
  readonly recover?: {
    readonly storageKeys: readonly string[];
    /** Told each one that failed to open, with its storage key. */
    readonly onError: (storageKey: string, error: unknown) => void;
  };
  /** How long an observation waits without a change before it sends a heartbeat comment; 15 s when absent. */
  readonly observeHeartbeatMs?: number;
  /** How often to look for idle conversations to close; 60 s when absent. */
  readonly idleSweepMs?: number;
  /** The clock of the actors' send budget, in milliseconds; a monotonic one when absent. */
  readonly sendBudgetClock?: () => number;
};

export type HashAgentServer = {
  readonly url: string;
  readonly port: number;
  /** How many observations are streaming or about to: each until its generator has finished. */
  readonly observing: number;
  /** How many conversations' writers are open, opening or closing. */
  readonly writers: number;
  close(): Promise<void>;
};

const answer = (
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
) => {
  response.writeHead(status, {
    "Content-Type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(body));
};

const unavailable = (response: ServerResponse) =>
  answer(
    response,
    503,
    { error: "unavailable" },
    { "Retry-After": String(retryAfterSeconds) },
  );

/** Refuses a request for its session: none (401), another actor's (403), or one that cannot be checked now (503). */
const refuseSession = (response: ServerResponse, status: 401 | 403 | 503) => {
  if (status === 503) {
    unavailable(response);
  } else {
    answer(response, status, {
      error: status === 401 ? "unauthorized" : "forbidden",
    });
  }
};

/**
 * Whether the request declares a JSON body this server reads: `application/json`, with no charset or `utf-8`. JSON
 * exchanged between systems is UTF-8; a body declared in another charset is refused rather than misread.
 */
const isJson = (request: IncomingMessage) => {
  const [type, ...parameters] = (request.headers["content-type"] ?? "").split(
    ";",
  );
  if (type?.trim().toLowerCase() !== "application/json") {
    return false;
  }
  return parameters.every((parameter) => {
    const [name, value] = parameter.split("=", 2);
    return (
      name?.trim().toLowerCase() !== "charset" ||
      value
        ?.trim()
        .replace(/^"(.*)"$/u, "$1")
        .toLowerCase() === "utf-8"
    );
  });
};

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The body, whole; `undefined` as soon as it declares or reaches more than `maxBodyBytes`, reading no further. */
const readBody = async (
  request: IncomingMessage,
): Promise<Buffer | undefined> => {
  const declared = Number(request.headers["content-length"]);
  if (Number.isFinite(declared) && declared > maxBodyBytes) {
    return undefined;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      return undefined;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

/** Whether `value` is a JSON object with no members: a stop's whole body. */
const isEmptyObject = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).length === 0;

/** The path's conversation ID, percent-decoded as well-formed non-NUL UTF-8; `undefined` otherwise. */
const conversationIdOf = (encoded: string) => {
  try {
    const decoded = decodeURIComponent(encoded);
    return isWellFormedText(decoded) ? decoded : undefined;
  } catch {
    return undefined;
  }
};

export const startHashAgentServer = async ({
  apiOrigin,
  allowedOrigins,
  host,
  port,
  pool,
  schema,
  models,
  model,
  maxTurns = defaultMaxTurns,
  logWarning,
  onReport,
  onServeError,
  recover,
  observeHeartbeatMs = defaultObserveHeartbeatMs,
  idleSweepMs,
  sendBudgetClock,
}: HashAgentServerOptions): Promise<HashAgentServer> => {
  const entry = createHashEntry({ apiOrigin, allowedOrigins, logWarning });
  const conversations = createConversationRegistry({
    pool,
    schema,
    models,
    onReport,
    onCloseError: (_storageKey, error) => {
      onServeError(error);
    },
    idleSweepMs,
  });
  const submitOptions = {
    pool,
    schema,
    conversations,
    model,
    maxTurns,
    reserveSend: createSendBudget(sendBudgetClock),
  };

  /** Every observation not yet finished: how to stop it, and when it has. */
  const observations = new Set<{
    readonly controller: AbortController;
    readonly finished: Promise<void>;
  }>();
  let closing: Promise<void> | undefined;

  const admitConversation = async (
    request: IncomingMessage,
    response: ServerResponse,
    encodedConversationId: string,
    signal?: AbortSignal,
  ) => {
    const session =
      signal === undefined
        ? await entry.actorOf(request)
        : await untilAborted(entry.actorOf(request), signal);
    if (session === undefined) {
      if (!response.destroyed) {
        unavailable(response);
      }
      return undefined;
    }
    if (session.kind === "refused") {
      refuseSession(response, session.status);
      return undefined;
    }
    const conversationId = conversationIdOf(encodedConversationId);
    if (conversationId === undefined) {
      answer(response, 400, { error: "invalid-conversation-id" });
      return undefined;
    }
    const webId = singleHeaderOf(request, webIdHeader);
    if (webId === undefined || !isWellFormedText(webId)) {
      answer(response, 400, { error: "invalid-web-id" });
      return undefined;
    }
    return {
      conversationId,
      storageKey: conversationStorageKey(
        session.actor.actorKey,
        conversationId,
      ),
      binding: { actorKey: session.actor.actorKey, webId },
    };
  };

  const handleObserve = async (
    request: IncomingMessage,
    response: ServerResponse,
    encodedConversationId: string,
  ) => {
    if (request.method !== "GET") {
      answer(response, 405, { error: "method-not-allowed" }, { Allow: "GET" });
      return;
    }
    if (closing !== undefined || conversations.sealed) {
      unavailable(response);
      return;
    }

    // Tracked from here, so a client that leaves, or the server's close, ends it whatever it awaits.
    const controller = new AbortController();
    const { signal } = controller;
    let finish: () => void = () => {};
    const tracked = {
      controller,
      finished: new Promise<void>((resolve) => {
        finish = resolve;
      }),
    };
    observations.add(tracked);
    const onClose = () => {
      controller.abort();
    };
    response.on("close", onClose);
    if (request.socket.destroyed) {
      controller.abort();
    }
    let frames: AsyncGenerator<string, void, undefined> | undefined;
    try {
      // The lookup may be shared with other requests: ending stops waiting for it, never cancels it.
      const admitted = await admitConversation(
        request,
        response,
        encodedConversationId,
        signal,
      );
      if (admitted === undefined) {
        return;
      }
      frames = observeConversation({
        key: admitted.storageKey,
        conversationId: admitted.conversationId,
        binding: admitted.binding,
        conversations,
        pool,
        schema,
        signal,
        heartbeatMs: observeHeartbeatMs,
      });
      // Nothing is sent before the first frame decides the answer: the binding is checked by then.
      let next: IteratorResult<string, void>;
      try {
        next = await frames.next();
      } catch (error) {
        if (error instanceof ObserveForbidden) {
          answer(response, 403, { error: "forbidden" });
          return;
        }
        throw error;
      }
      if (next.done === true) {
        // Ended before its first frame: by a client that left, or by the server's close.
        if (!response.destroyed) {
          unavailable(response);
        }
        return;
      }
      /** The status to refuse the observation with as its session stands now, or 503 once it is ending. */
      const sessionRefusal = async () => {
        const session = await untilAborted(entry.actorOf(request), signal);
        if (signal.aborted || session === undefined) {
          return 503;
        }
        if (session.kind === "refused") {
          return session.status;
        }
        return session.actor.actorKey === admitted.binding.actorKey
          ? undefined
          : 403;
      };
      const refusal = await sessionRefusal();
      if (refusal !== undefined) {
        if (!response.destroyed) {
          refuseSession(response, refusal);
        }
        return;
      }
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
      });
      for (let frame: string | undefined = next.value; frame !== undefined;) {
        if (!response.write(frame)) {
          try {
            // oxlint-disable-next-line eslint/no-await-in-loop -- The next frame is pulled once this one is taken.
            await once(response, "drain", { signal });
          } catch (error) {
            if (signal.aborted) {
              break;
            }
            throw error;
          }
          // oxlint-disable-next-line eslint/no-await-in-loop -- Re-check after backpressure before pulling again.
          if ((await sessionRefusal()) !== undefined) {
            break;
          }
        }
        if (signal.aborted) {
          break;
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- Pull-paced: one frame at a time.
        const pulled = await frames.next();
        frame =
          // oxlint-disable-next-line eslint/no-await-in-loop -- Re-check before each subsequent data or heartbeat write.
          pulled.done !== true && (await sessionRefusal()) === undefined
            ? pulled.value
            : undefined;
      }
      if (signal.aborted && response.writableNeedDrain) {
        // Ended while the client is not taking what was written: it would never take the end either.
        response.destroy();
      } else {
        response.end();
      }
    } finally {
      response.off("close", onClose);
      controller.abort();
      // Ends the generator, which the abort has woken; resolves once its `finally` has run.
      await frames?.return().catch(() => {});
      observations.delete(tracked);
      finish();
    }
  };

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    if (entry.admit(request, response).kind === "answered") {
      return;
    }
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const match = conversationPath.exec(path);
    if (match === null) {
      answer(response, 404, { error: "not-found" });
      return;
    }
    if (match[2] === "observe") {
      await handleObserve(request, response, match[1] ?? "");
      return;
    }
    if (request.method !== "POST") {
      answer(response, 405, { error: "method-not-allowed" }, { Allow: "POST" });
      return;
    }
    if (!isJson(request)) {
      answer(response, 415, { error: "unsupported-media-type" });
      return;
    }
    const admitted = await admitConversation(request, response, match[1] ?? "");
    if (admitted === undefined) {
      return;
    }
    const raw = await readBody(request);
    if (raw === undefined) {
      answer(response, 413, { error: "request-too-large" });
      return;
    }
    let text: string;
    try {
      text = utf8.decode(raw);
    } catch {
      answer(response, 400, { error: "invalid-utf8" });
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      answer(response, 400, { error: "invalid-json" });
      return;
    }
    const { storageKey, binding } = admitted;
    if (match[2] === "abort") {
      if (!isEmptyObject(json)) {
        answer(response, 400, {
          error: "invalid-body",
          message: "A stop takes an empty JSON object.",
        });
        return;
      }
      const stop = await abortConversation(submitOptions, storageKey, binding);
      if (stop.kind === "forbidden") {
        answer(response, 403, { error: "forbidden" });
        return;
      }
      answer(response, 200, { status: stop.status });
      return;
    }
    const parsed = parseSubmitBody(json);
    if (parsed.kind === "invalid") {
      answer(response, 400, { error: "invalid-body", message: parsed.message });
      return;
    }

    const outcome = await submitToConversation(
      submitOptions,
      admitted,
      parsed.body,
    );
    switch (outcome.kind) {
      case "forbidden":
        answer(response, 403, { error: "forbidden" });
        return;
      case "too-large":
        answer(response, 413, { error: "send-too-large" });
        return;
      case "saturated":
        answer(
          response,
          503,
          { error: "saturated" },
          { "Retry-After": String(retryAfterSeconds) },
        );
        return;
      case "rate-limited":
        answer(
          response,
          429,
          { error: "rate-limited" },
          { "Retry-After": String(outcome.retryAfterSeconds) },
        );
        return;
      case "stored":
        break;
    }
    answer(response, 200, outcome.receipt);
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (error instanceof ConversationUnavailable) {
        if (!response.headersSent) {
          unavailable(response);
        }
        return;
      }
      onServeError(error);
      if (!response.headersSent) {
        answer(response, 500, { error: "internal" });
      } else {
        response.destroy();
      }
    });
  });
  server.listen(port, host);
  try {
    await once(server, "listening");
  } catch (error) {
    await conversations.close();
    throw error;
  }
  if (recover !== undefined) {
    void recoverConversations(
      conversations,
      recover.storageKeys,
      recover.onError,
    );
  }
  const address = server.address() as AddressInfo;
  const authority =
    address.family === "IPv6" ? `[${address.address}]` : address.address;

  return {
    url: `http://${authority}:${address.port}`,
    port: address.port,
    get observing() {
      return observations.size;
    },
    get writers() {
      return conversations.size;
    },
    close: () => {
      closing ??= (async () => {
        // Sealed at once, before anything is awaited: from now on no writer opens and no send is admitted. A request in
        // flight finishes against the sealed registry: a writer it holds settles its commit or it is refused 503.
        const draining = conversations.close();
        draining.catch(() => {
          // Awaited below.
        });
        // Then observations: each wakes from whatever it awaits and ends its response, so its connection can close.
        const ending = [...observations];
        for (const { controller } of ending) {
          controller.abort();
        }
        const stopped = new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        });
        server.closeIdleConnections();
        await Promise.all(ending.map(({ finished }) => finished));
        // Their connections, idle once their responses ended.
        server.closeIdleConnections();
        await draining;
        await stopped;
      })();
      return closing;
    },
  };
};
