import { FlueApiError } from "@flue/sdk";

import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationState,
} from "@flue/sdk";

/** One send as it reached the fake server, admitted or not. */
export interface FakeFlueSend {
  /** The conversation instance the send went to. */
  readonly url: string;
  readonly idempotencyKey: string | undefined;
  readonly message: unknown;
  readonly initialData: unknown;
}

/**
 * How the fake server answers the next send: `refuse` throws before anything
 * is admitted, once `released` resolves when given, `lose-response` admits
 * the send and then loses its answer, and `hold` admits it only once
 * `released` resolves, losing its answer too when that resolves to
 * `"lose-response"`.
 */
export type FakeSendFailure =
  | {
      readonly kind: "refuse";
      readonly error: unknown;
      readonly released?: Promise<void>;
    }
  | { readonly kind: "lose-response" }
  | {
      readonly kind: "hold";
      readonly released: Promise<void | "lose-response">;
    };

/** One browser Flue client the page built, with what it asked of the server. */
export interface FakeFlueClient {
  readonly url: string;
  /** The `fetch` the client was given, which carries its requests. */
  readonly fetch: typeof fetch | undefined;
  /** Each abort the client asked for. */
  aborts: number;
  /** Each observation the client opened, and whether it is closed. */
  readonly observations: { closed: boolean }[];
  /** Each `history()` read; the session's one observation should make none. */
  historyReads: number;
  /** Each `refresh()` the page asked of an open observation. */
  refreshes: number;
}

/**
 * Flue's conversation server as the page's browser client reaches it,
 * in memory: each conversation instance (one per client URL) holds the
 * record the test publishes, every observation of it sees that record, and
 * a send is admitted by its delivery key as Flue admits it (the same payload
 * again returns its admission, another payload under the key is a
 * `submission_conflict`). Nothing runs a model: the test publishes what the
 * record shows. Pass `createFlueClient` as `@flue/sdk`'s in a `vi.mock`.
 */
export const createFakeFlueServer = () => {
  const records = new Map<
    string,
    {
      state: FlueConversationState | undefined;
      /** The observation's trouble, shown over the record while set. */
      trouble?: {
        readonly phase: "connecting" | "error";
        readonly error?: Error;
      };
      readonly listeners: Set<() => void>;
      readonly refreshers: Set<() => void>;
    }
  >();
  const recordOf = (url: string) => {
    let record = records.get(url);
    if (record === undefined) {
      record = {
        state: undefined,
        listeners: new Set(),
        refreshers: new Set(),
      };
      records.set(url, record);
    }
    return record;
  };
  const clients: FakeFlueClient[] = [];
  const sends: FakeFlueSend[] = [];
  const admitted = new Map<
    string,
    { readonly message: string; readonly submissionId: string }
  >();
  const sendFailures: FakeSendFailure[] = [];
  let submissions = 0;
  /** While set, a conversation with no record shows as still being read. */
  let historyHeld = false;

  const conflict = (submissionId: string) =>
    new FlueApiError(409, {
      error: {
        details: "",
        message: "The delivery key already names another payload.",
        meta: { submissionId },
        type: "submission_conflict",
      },
    });

  const createFlueClient = (options: {
    readonly url: string;
    readonly fetch?: typeof fetch;
  }): FlueClient => {
    const { url } = options;
    const entry: FakeFlueClient = {
      url,
      fetch: options.fetch,
      aborts: 0,
      observations: [],
      historyReads: 0,
      refreshes: 0,
    };
    clients.push(entry);
    const record = recordOf(url);
    return {
      url,
      observe: () => {
        const observed = { closed: false };
        entry.observations.push(observed);
        const listeners = new Set<() => void>();
        let snapshot: AgentConversationObservationSnapshot | undefined;
        let snapshotOf: FlueConversationState | undefined;
        let snapshotHeld = historyHeld;
        // Flue's observation gives up on an error: it keeps the error and the
        // record it had, whatever the server does next, until `refresh()`.
        let failed:
          | {
              readonly trouble: NonNullable<typeof record.trouble>;
              readonly state: FlueConversationState | undefined;
            }
          | undefined;
        const visibleTrouble = () => failed?.trouble ?? record.trouble;
        let snapshotTrouble = record.trouble;
        // Flue's observation of an absent conversation has no live stream:
        // once it sees no record on the server, later records appear only
        // after `refresh()` asks the server again (FE-2335).
        let awaitingRefresh = record.state === undefined && !historyHeld;
        const visibleState = () =>
          failed !== undefined
            ? failed.state
            : awaitingRefresh
              ? undefined
              : record.state;
        const failOnError = () => {
          if (failed === undefined && record.trouble?.phase === "error") {
            failed = { trouble: record.trouble, state: visibleState() };
          }
        };
        failOnError();
        const getSnapshot = (): AgentConversationObservationSnapshot => {
          if (observed.closed && snapshot !== undefined) return snapshot;
          const state = visibleState();
          const trouble = visibleTrouble();
          if (
            snapshot === undefined ||
            snapshotOf !== state ||
            snapshotHeld !== historyHeld ||
            snapshotTrouble !== trouble
          ) {
            snapshotOf = state;
            snapshotHeld = historyHeld;
            snapshotTrouble = trouble;
            snapshot = {
              conversation: state,
              offset: undefined,
              phase:
                trouble?.phase ??
                (state !== undefined
                  ? "live"
                  : historyHeld
                    ? "loading"
                    : "absent"),
              error: trouble?.error,
            };
          }
          return snapshot;
        };
        const notify = () => {
          for (const listener of listeners) listener();
        };
        const onRecordChange = () => {
          if (failed !== undefined) return;
          failOnError();
          if (record.state === undefined && !historyHeld) {
            awaitingRefresh = true;
          }
          if (
            awaitingRefresh &&
            record.state !== undefined &&
            record.trouble === undefined
          ) {
            return;
          }
          notify();
        };
        const refresh = () => {
          if (observed.closed) return;
          const wasAwaiting = awaitingRefresh;
          const wasFailed = failed !== undefined;
          awaitingRefresh = false;
          failed = undefined;
          failOnError();
          if (wasFailed || (wasAwaiting && record.state !== undefined)) {
            notify();
          }
        };
        record.listeners.add(onRecordChange);
        record.refreshers.add(refresh);
        return {
          getSnapshot,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          refresh: () => {
            if (!observed.closed) entry.refreshes += 1;
            refresh();
          },
          // As Flue's: once, it shows itself closed, then drops its listeners.
          close: () => {
            if (observed.closed) return;
            record.listeners.delete(onRecordChange);
            record.refreshers.delete(refresh);
            snapshot = { ...getSnapshot(), phase: "closed" };
            observed.closed = true;
            notify();
            listeners.clear();
          },
        };
      },
      history: () => {
        entry.historyReads += 1;
        return Promise.reject(
          new Error("The page reads history only through its observation."),
        );
      },
      send: async ({
        idempotencyKey,
        message,
        initialData,
      }: {
        idempotencyKey?: string;
        message: unknown;
        initialData?: unknown;
      }) => {
        sends.push({ url, idempotencyKey, message, initialData });
        const failure = sendFailures.shift();
        if (failure?.kind === "refuse") {
          await failure.released;
          throw failure.error;
        }
        const held =
          failure?.kind === "hold" ? await failure.released : undefined;
        const key = `${url}\n${idempotencyKey ?? ""}`;
        const payload = JSON.stringify(message);
        const existing = admitted.get(key);
        if (existing !== undefined && existing.message !== payload) {
          throw conflict(existing.submissionId);
        }
        let submissionId = existing?.submissionId;
        if (submissionId === undefined) {
          submissions += 1;
          submissionId = `submission-${submissions}`;
          admitted.set(key, { message: payload, submissionId });
        }
        if (failure?.kind === "lose-response" || held === "lose-response") {
          throw new TypeError("Connection lost after request write");
        }
        return {
          submissionId,
          uid: "instance",
          offset: "-1",
          streamUrl: `${url}/stream`,
          deduplicated: existing !== undefined,
        };
      },
      abort: async () => {
        entry.aborts += 1;
        return { aborted: true };
      },
    } as unknown as FlueClient;
  };

  return {
    createFlueClient,
    /** Every browser client made, in order. */
    clients,
    /** Every send that reached the server, in order. */
    sends,
    /** Queues how the server answers the next send. */
    failNextSend: (failure: FakeSendFailure) => {
      sendFailures.push(failure);
    },
    /** Holds the next send until `release` is called; it is then admitted. */
    holdNextSend: () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      sendFailures.push({ kind: "hold", released: promise });
      return { release: () => resolve() };
    },
    /** The record the conversation at `url` shows now. */
    recordAt: (url: string) => recordOf(url).state,
    /**
     * Puts the server in trouble at `url`: every observation of it shows
     * itself reconnecting, or failed with `error`, keeping the record it had.
     * `undefined` ends the trouble: a reconnecting observation is then live
     * again, and a failed one stays failed until it is refreshed.
     */
    trouble: (
      url: string,
      trouble:
        | { readonly phase: "connecting" | "error"; readonly error?: Error }
        | undefined,
    ) => {
      const record = recordOf(url);
      record.trouble = trouble;
      for (const listener of record.listeners) listener();
    },
    /** Shows `state` as the conversation's record to every observation of it. */
    publish: (url: string, state: FlueConversationState) => {
      const record = recordOf(url);
      record.state = state;
      for (const listener of record.listeners) listener();
    },
    /** Asks every open observation of `url` to refresh (e.g. another tab created the conversation). */
    refresh: (url: string) => {
      for (const refresh of recordOf(url).refreshers) refresh();
    },
    /**
     * Shows a conversation with no record as still being read, until
     * `releaseHistory` shows it absent; a published record shows at once.
     */
    holdHistory: () => {
      historyHeld = true;
    },
    releaseHistory: () => {
      historyHeld = false;
      for (const record of records.values()) {
        for (const listener of record.listeners) listener();
      }
    },
    /** Forgets every conversation, client and send. */
    reset: () => {
      historyHeld = false;
      records.clear();
      clients.length = 0;
      sends.length = 0;
      admitted.clear();
      sendFailures.length = 0;
      submissions = 0;
    },
  };
};

export type FakeFlueServer = ReturnType<typeof createFakeFlueServer>;

/**
 * The browser requests a session makes beyond its Flue client, as a host
 * `fetch`: each claim of an issued browser call (answered from `issued`,
 * given the call's id and the `binding` the claim names, or 404 while the
 * call is not issued yet), its lease, result and failure posts,
 * and the live tool-input stream, which stays open until it is aborted.
 * Every request is recorded as `METHOD path`.
 */
export const createBrowserCallFetch = (
  issued: (toolCallId: string, binding: string | null) => unknown,
) => {
  const requests: string[] = [];
  const bodies: { readonly path: string; readonly body: unknown }[] = [];
  const hostFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname, searchParams } = new URL(request.url);
    requests.push(`${request.method} ${pathname}`);
    const call = /\/browser-calls\/([^/]+)(\/[a-z]+)?$/u.exec(pathname);
    if (call !== null) {
      const toolCallId = decodeURIComponent(call[1] ?? "");
      if (request.method === "GET") {
        const claim = issued(toolCallId, searchParams.get("binding"));
        return claim === undefined
          ? new Response(null, { status: 404 })
          : Response.json(claim);
      }
      bodies.push({ path: pathname, body: await request.json() });
      return Response.json({ ok: true });
    }
    // The live tool-input stream: open, with nothing on it, until aborted.
    const { signal } = request;
    return new Promise<Response>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  };
  return { fetch: hostFetch, requests, bodies };
};
