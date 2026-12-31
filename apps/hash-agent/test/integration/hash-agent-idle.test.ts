/**
 * Which conversations give up their writer, when, and what becomes of a request that finds its writer gone or going,
 * over HTTP and Postgres. Most tests make the server's looks for idle writers themselves (`look`), so what is in place
 * at each look is certain. `Harness.open` is wrapped to tell which writers were asked to close, and to hold or fail a
 * close; the Harness is otherwise the real one.
 */
import { setImmediate } from "node:timers/promises";

import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { Harness } from "@earendil-works/pi-durable";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest";

import { createConversationRegistry } from "../../src/server/conversation-registry.ts";
import { maxUnsettledSends } from "../../src/server/submit.ts";
import { submitRequestId } from "../../src/shared/send-identity.ts";
import { PostgresStorage } from "../../src/storage/postgres/postgres-storage.ts";
import {
  abort,
  aliceIn,
  claimElsewhere,
  heldProvider,
  keyOf,
  minuteEachSend,
  observe,
  observedFrame,
  pageOrigin,
  poolIsIdle,
  provider as unusedProvider,
  runtimePool,
  schema,
  scriptedProvider,
  send,
  serveErrors,
  setUpHashAgentFixture,
  startServer,
  storageRow,
  storedDocuments,
  storedTasks,
  submit,
  textOf,
  waitFor,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

import type { HashAgentServer } from "../../src/server/server.ts";

setUpHashAgentFixture();

const idleSweepMs = 1_000;

/** Every writer opened, in order. */
type OpenedWriter = {
  readonly key: string;
  readonly harness: Harness;
  /** Whether its close was asked for. */
  closing: boolean;
};
const opened: OpenedWriter[] = [];
/** Each claim of a storage as it is sent, and each end of a writer's close, in order, with the storage key. */
const events: { readonly event: "claim" | "closed"; readonly key: string }[] =
  [];
const heldCloses = new Map<string, PromiseWithResolvers<void>>();
const failingCloses = new Map<string, Error>();

/** The next statement `matches` holds of waits, before it is sent, until `release()`. */
let heldStatement:
  | {
      readonly matches: (sql: string, params: readonly unknown[]) => boolean;
      readonly gate: PromiseWithResolvers<void>;
      reached: boolean;
    }
  | undefined;
/** The next statement `matches` holds of fails instead of being sent. */
let failingStatement: ((sql: string) => boolean) | undefined;

beforeAll(() => {
  interceptPool(runtimePool()).setAround(async (sql, run, _client, params) => {
    if (sql.includes(".storages (storage_key, owner_token")) {
      events.push({ event: "claim", key: String(params[0]) });
    }
    if (failingStatement?.(sql) === true) {
      failingStatement = undefined;
      throw new Error("Injected: statement");
    }
    if (
      heldStatement?.reached === false &&
      heldStatement.matches(sql, params)
    ) {
      heldStatement.reached = true;
      await heldStatement.gate.promise;
    }
    return run();
  });

  const open = Harness.open.bind(Harness);
  vi.spyOn(Harness, "open").mockImplementation(async (storage, ...rest) => {
    const harness = await open(storage, ...rest);
    if (!(storage instanceof PostgresStorage)) {
      throw new Error("Not a Postgres storage.");
    }
    const { key } = storage;
    const writer: OpenedWriter = { key, harness, closing: false };
    opened.push(writer);
    const close = harness.close.bind(harness);
    harness.close = async (closeContext) => {
      writer.closing = true;
      await heldCloses.get(key)?.promise;
      await close(closeContext);
      events.push({ event: "closed", key });
      const failure = failingCloses.get(key);
      if (failure !== undefined) {
        failingCloses.delete(key);
        throw failure;
      }
    };
    return harness;
  });
});
afterAll(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  opened.length = 0;
  events.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

/** One look for idle writers, made now, and the closes it asks for asked: nothing else here uses an interval. */
const look = async () => {
  vi.advanceTimersByTime(idleSweepMs);
  await setImmediate();
};

const holdStatement = (
  matches: (sql: string, params: readonly unknown[]) => boolean,
) => {
  const statement = {
    matches,
    gate: Promise.withResolvers<void>(),
    reached: false,
  };
  heldStatement = statement;
  return {
    reached: () => waitFor(() => statement.reached),
    release: () => {
      heldStatement = undefined;
      statement.gate.resolve();
    },
  };
};

/** Holds the close of `conversationId`'s writer, from when it is asked for. */
const holdClose = (conversationId: string) => {
  const gate = Promise.withResolvers<void>();
  heldCloses.set(keyOf(conversationId), gate);
  return () => {
    heldCloses.delete(keyOf(conversationId));
    gate.resolve();
  };
};

const latestWriter = (conversationId: string) => {
  const writer = opened.findLast(({ key }) => key === keyOf(conversationId));
  if (writer === undefined) {
    throw new Error(`${conversationId} was never opened.`);
  }
  return writer;
};

/** The conversations of `ids` whose latest writer was not asked to close. */
const openOf = (...ids: string[]) =>
  ids.filter((id) => !latestWriter(id).closing);

/** Waits until `conversationId`'s open writer needs no process. */
const finished = (conversationId: string) =>
  waitFor(() => {
    const wake = latestWriter(conversationId).harness.wake();
    return !wake.active && wake.at === undefined;
  });

const sendTo = (
  server: HashAgentServer,
  conversationId: string,
  deliveryKey: string,
  text?: string,
) =>
  submit(server, {
    ...aliceIn(conversationId),
    body: send(deliveryKey, text),
  });

/** Sends to `conversationId` and waits until it is answered and its writer needs no process. */
const answered = async (
  server: HashAgentServer,
  conversationId: string,
  deliveryKey = "first",
) => {
  const response = await sendTo(server, conversationId, deliveryKey);
  expect(response.status).toBe(200);
  await finished(conversationId);
  return response.body;
};

const closedNow = async (server: HashAgentServer, conversationId: string) => {
  await look();
  await look();
  expect(openOf(conversationId)).toEqual([]);
  await waitFor(() => server.writers === 0);
};

/** Two looks close the finished, unused conversation `beside`, and leave `kept` its writer. */
const expectKept = async (
  server: HashAgentServer,
  kept: string,
  beside: string,
) => {
  expect(openOf(kept, beside)).toEqual([kept, beside]);
  await look();
  await look();
  expect(openOf(kept, beside)).toEqual([kept]);
  await waitFor(() => server.writers === 1);
};

/**
 * Answers every request with its last user text, `held` ones only once released; the first request that says
 * `overloaded` fails as one to retry.
 */
const echoing = () => {
  const scripted = scriptedProvider();
  const gate = Promise.withResolvers<void>();
  let overloaded = false;
  scripted.script(
    Array.from({ length: 200 }, () => async ({ messages }) => {
      scripted.requests.push(structuredClone(messages));
      const content = messages.findLast(({ role }) => role === "user")?.content;
      const asked = typeof content === "string" ? content : "";
      if (asked.includes("held")) {
        await gate.promise;
      }
      if (asked.includes("overloaded") && !overloaded) {
        overloaded = true;
        return fauxAssistantMessage("", {
          stopReason: "error",
          errorMessage: "503 overloaded",
        });
      }
      return fauxAssistantMessage(`Answer to ${asked}`);
    }),
  );
  return {
    models: scripted.models,
    model: scripted.model,
    requests: scripted.requests,
    release: () => {
      gate.resolve();
    },
  };
};

/** A server whose looks the test makes, closed after `run`, with no interval left. */
const withLooks = async (
  run: (
    server: HashAgentServer,
    provider: ReturnType<typeof echoing>,
  ) => Promise<void>,
  options: Parameters<typeof withServer>[1] = {},
) => {
  const provider = echoing();
  await withServer((server) => run(server, provider), {
    provider,
    idleSweepMs,
    ...options,
  });
  expect(vi.getTimerCount()).toBe(0);
};

const createRegistry = () => {
  const closeErrors: { storageKey: string; error: unknown }[] = [];
  const conversations = createConversationRegistry({
    pool: runtimePool(),
    schema,
    models: unusedProvider.models,
    onReport: () => {},
    onCloseError: (storageKey, error) => {
      closeErrors.push({ storageKey, error });
    },
    idleSweepMs,
  });
  return { conversations, closeErrors };
};

test("a hundred conversations answered and left give up every writer while the server runs", async () => {
  vi.useRealTimers();
  const ids = Array.from({ length: 100 }, (_unused, index) => `many-${index}`);
  await withServer(
    async (server) => {
      const responses = await Promise.all(
        ids.map((id) => sendTo(server, id, "first")),
      );
      expect(new Set(responses.map(({ status }) => status))).toEqual(
        new Set([200]),
      );
      await waitFor(() => server.writers === 0);
      expect(poolIsIdle()).toBe(true);
      expect(new Set(opened.map(({ key }) => key))).toEqual(
        new Set(ids.map((id) => keyOf(id))),
      );
      const { record } = await observedFrame(server, aliceIn("many-99"));
      expect(record.settlements).toMatchObject([{ outcome: "completed" }]);
    },
    {
      provider: echoing(),
      idleSweepMs: 20,
      sendBudgetClock: minuteEachSend(),
    },
  );
});

test("a writer closes at the second look in a row that finds it idle and not used or observed in between", async () => {
  await withLooks(async (server) => {
    await answered(server, "looked-at");
    await look();
    expect(openOf("looked-at")).toEqual(["looked-at"]);
    await answered(server, "looked-at");
    await look();
    expect(openOf("looked-at")).toEqual(["looked-at"]);
    await observedFrame(server, aliceIn("looked-at"));
    await waitFor(() => server.observing === 0);
    await look();
    expect(openOf("looked-at")).toEqual(["looked-at"]);
    await look();
    expect(openOf("looked-at")).toEqual([]);
    await waitFor(() => server.writers === 0);
  });
});

test("a conversation whose writer closed is answered as if it had stayed open", async () => {
  await withLooks(async (server, provider) => {
    const alice = aliceIn("returning");
    const first = await answered(server, "returning");
    await closedNow(server, "returning");

    // Nothing to stop: decided without a writer.
    expect((await abort(server, alice)).body).toEqual({
      status: "already-settled",
    });
    expect(server.writers).toBe(0);

    expect(await sendTo(server, "returning", "first")).toMatchObject({
      status: 200,
      body: {
        submissionId: first.submissionId,
        settlement: { outcome: "completed" },
      },
    });
    expect(provider.requests).toHaveLength(1);
    await closedNow(server, "returning");

    await answered(server, "returning", "second");
    const context = JSON.stringify(provider.requests.at(-1));
    expect(context).toContain('"Text of first"');
    expect(context).toContain("Answer to Text of first");
    await closedNow(server, "returning");

    const watching = await observe(server, alice);
    const { record } = await watching.frameWhen(() => true, 0);
    expect(record.messages.map(({ parts }) => textOf(parts).text)).toEqual([
      "Text of first",
      "Answer to Text of first",
      "Text of second",
      "Answer to Text of second",
    ]);
    expect(server.writers).toBe(0);
    expect((await sendTo(server, "returning", "third")).status).toBe(200);
    const last = await watching.frameWhen(
      ({ settlements, state }) => settlements.length === 3 && state === "idle",
    );
    expect(textOf(last.record.messages.at(-1)?.parts).text).toBe(
      "Answer to Text of third",
    );
    watching.leave();
  });
});

test("a run in progress keeps its writer, though nobody watches", async () => {
  await withLooks(async (server, provider) => {
    await answered(server, "beside-run");
    expect((await sendTo(server, "running", "held")).status).toBe(200);
    await waitFor(() => provider.requests.length === 2);
    await expectKept(server, "running", "beside-run");
    provider.release();
    await finished("running");
    await closedNow(server, "running");
    expect(
      (await observedFrame(server, aliceIn("running"))).record.settlements,
    ).toMatchObject([{ outcome: "completed" }]);
  });
});

test("a failed request waiting for its retry keeps its writer, and then finishes by itself", async () => {
  // The wait cannot end while the clock stands still.
  const realNow = Date.now;
  const stoppedAt = realNow();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => stoppedAt);
  try {
    await withLooks(async (server) => {
      await answered(server, "beside-retry");
      expect((await sendTo(server, "retrying", "overloaded")).status).toBe(200);
      await waitFor(
        () => latestWriter("retrying").harness.wake().at !== undefined,
      );
      expect(latestWriter("retrying").harness.wake().active).toBe(false);
      await expectKept(server, "retrying", "beside-retry");

      clock.mockImplementation(() => realNow());
      await finished("retrying");
      await closedNow(server, "retrying");
      expect(
        (await observedFrame(server, aliceIn("retrying"))).record.settlements,
      ).toMatchObject([{ outcome: "completed" }]);
    });
  } finally {
    clock.mockRestore();
  }
});

test("an observed conversation keeps its writer, though idle, until its last observer leaves", async () => {
  await withLooks(async (server) => {
    await answered(server, "beside-observed");
    await answered(server, "observed");
    const watching = await observe(server, aliceIn("observed"));
    await watching.frameWhen(() => true, 0);
    await expectKept(server, "observed", "beside-observed");

    await answered(server, "observed", "second");
    const { record } = await watching.frameWhen(
      ({ settlements }) => settlements.length === 2,
    );
    expect(textOf(record.messages.at(-1)?.parts).text).toBe(
      "Answer to Text of second",
    );
    await look();
    await look();
    expect(openOf("observed")).toEqual(["observed"]);
    watching.leave();
    await waitFor(() => server.observing === 0);
    await closedNow(server, "observed");
  });
});

test.each([
  { held: "its open conversation's writer", id: "held-send", existing: true },
  { held: "the conversation it created", id: "held-first", existing: false },
])(
  "a send held between getting $held and its commit keeps that writer",
  async ({ id, existing }) => {
    await withLooks(async (server) => {
      const beside = `beside-${id}`;
      await answered(server, beside);
      if (existing) {
        await answered(server, id);
      }
      const requestId = submitRequestId("second");
      const statement = holdStatement(
        (sql, params) =>
          sql.includes("request_id = $3") && params.includes(requestId),
      );
      try {
        const sending = sendTo(server, id, "second");
        await statement.reached();
        // The conversation is stored, and nothing but the send needs its writer.
        expect((await storedDocuments(keyOf(id)))?.root).toBe(true);
        await finished(id);
        await expectKept(server, id, beside);
        statement.release();
        expect((await sending).status).toBe(200);
      } finally {
        statement.release();
      }
      await finished(id);
      await closedNow(server, id);
    });
  },
);

test("a stop held between getting its writer and its decision keeps that writer", async () => {
  await withLooks(async (server) => {
    await answered(server, "beside-stop");
    await answered(server, "held-stop");
    const statement = holdStatement(
      (sql, params) =>
        sql.includes(".submissions") && params.includes("queued"),
    );
    try {
      const stopping = abort(server, aliceIn("held-stop"));
      await statement.reached();
      await finished("held-stop");
      await expectKept(server, "held-stop", "beside-stop");
      statement.release();
      expect(await stopping).toMatchObject({
        status: 200,
        body: { status: "already-settled" },
      });
    } finally {
      statement.release();
    }
    await closedNow(server, "held-stop");
  });
});

test("whichever way a request ends, it no longer keeps its conversation's writer", async () => {
  let now = 0;
  /** Each reading opens a new minute, except while this holds one open. */
  let isMinuteHeld = false;
  await withLooks(
    async (server, provider) => {
      const other = (id: string) => aliceIn(id, "web-other");
      const cases: Record<string, (id: string) => Promise<unknown>> = {
        "send-forbidden": async (id) =>
          (await submit(server, { ...other(id), body: send("second") })).status,
        "stop-forbidden": async (id) => (await abort(server, other(id))).status,
        "observation-forbidden": async (id) =>
          (await observe(server, other(id))).status,
        "send-too-large": async (id) =>
          (await sendTo(server, id, "second", "x".repeat(32_001))).status,
        "send-rate-limited": async (id) => {
          now += 60_000;
          isMinuteHeld = true;
          for (let index = 0; index < 30; index += 1) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
            await answered(server, id, `spent-${index}`);
          }
          const { status } = await sendTo(server, id, "over");
          isMinuteHeld = false;
          return status;
        },
        "send-saturated": async (id) => {
          for (let index = 0; index < maxUnsettledSends; index += 1) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
            await sendTo(server, id, `held-${index}`);
          }
          const { status } = await sendTo(server, id, "ninth");
          provider.release();
          return status;
        },
        "send-fenced": async (id) => {
          await claimElsewhere(keyOf(id));
          const { status } = await sendTo(server, id, "second");
          // Its writer is given up at once: the next send opens another.
          await answered(server, id, "third");
          return status;
        },
        "send-failed": async (id) => {
          latestWriter(id).harness.root = () =>
            Promise.reject(new Error("Injected: root"));
          const { status } = await sendTo(server, id, "second");
          return [status, serveErrors.splice(0)];
        },
        "client-left": async (id) => {
          const requestId = submitRequestId("second");
          const statement = holdStatement(
            (sql, params) =>
              sql.includes("request_id = $3") && params.includes(requestId),
          );
          const controller = new AbortController();
          const { session, webId } = aliceIn(id);
          const sending = fetch(`${server.url}/conversations/${id}/submit`, {
            method: "POST",
            signal: controller.signal,
            headers: {
              "content-type": "application/json",
              cookie: `ory_kratos_session=${session}`,
              origin: pageOrigin,
              "x-hash-web-id": webId,
            },
            body: JSON.stringify(send("second")),
          });
          await statement.reached();
          controller.abort();
          await expect(sending).rejects.toThrow("abort");
          statement.release();
          await waitFor(async () => {
            const { record } = await observedFrame(server, aliceIn(id));
            return record.settlements.length === 2;
          });
          return "left";
        },
      };
      const ids = Object.keys(cases);
      const outcomes: Record<string, unknown> = {};
      for (const [id, run] of Object.entries(cases)) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- One case after the other.
        await answered(server, id);
        // oxlint-disable-next-line eslint/no-await-in-loop -- One case after the other.
        outcomes[id] = await run(id);
        // oxlint-disable-next-line eslint/no-await-in-loop -- One case after the other.
        await finished(id);
      }
      expect(outcomes).toEqual({
        "send-forbidden": 403,
        "stop-forbidden": 403,
        "observation-forbidden": 403,
        "send-too-large": 413,
        "send-rate-limited": 429,
        "send-saturated": 503,
        "send-fenced": 503,
        "send-failed": [500, [new Error("Injected: root")]],
        "client-left": "left",
      });
      await waitFor(() => server.observing === 0);
      expect(openOf(...ids)).toEqual(ids);
      await look();
      await look();
      expect(openOf(...ids)).toEqual([]);
      await waitFor(() => server.writers === 0);

      // Failed before it had a writer.
      failingStatement = (sql) => sql.startsWith("SELECT storage_id");
      expect((await sendTo(server, "send-forbidden", "second")).status).toBe(
        500,
      );
      expect(failingStatement).toBeUndefined();
      expect(serveErrors.splice(0)).toEqual([new Error("Injected: statement")]);
      expect(server.writers).toBe(0);
      await answered(server, "send-forbidden", "third");
      await closedNow(server, "send-forbidden");
    },
    {
      sendBudgetClock: () => {
        now += isMinuteHeld ? 0 : 60_000;
        return now;
      },
    },
  );
});

/** Two looks ask `conversationId`'s finished writer to close, which waits until the function returned is called. */
const closeHeld = async (conversationId: string) => {
  const release = holdClose(conversationId);
  await look();
  await look();
  expect(openOf(conversationId)).toEqual([]);
  return release;
};

/** What was claimed or closed of `conversationId` from `from` on, in order. */
const eventsOf = (conversationId: string, from: number) =>
  events
    .slice(from)
    .filter(({ key }) => key === keyOf(conversationId))
    .map(({ event }) => event);

/**
 * Checks that a request which has asked for a writer waits for the close held: its claim, sent at once if it did not
 * wait, would have been sent before the read made here is answered.
 */
const expectNoClaim = async (conversationId: string, token?: string) => {
  for (let turn = 0; turn < 5; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- One turn after the other.
    await setImmediate();
  }
  expect((await storageRow(keyOf(conversationId)))?.owner_token).toBe(token);
};

/**
 * A conversation of this ID with an interrupted turn whose task no installed definition can run: work for a stop, and
 * none that needs a process.
 */
const storeBlocked = async (conversationId: string) => {
  const holding = heldProvider();
  const server = await startServer(holding);
  try {
    expect((await sendTo(server, conversationId, "first")).status).toBe(200);
    await waitFor(() => holding.started === 1);
  } finally {
    await server.close();
  }
  const { rowCount } = await runtimePool().query(
    `UPDATE "${schema}".tasks SET kind = 'gone', record = jsonb_set(record::jsonb, '{kind}', '"gone"')::text
      WHERE status <> 'terminal'
        AND storage_id = (SELECT storage_id FROM "${schema}".storages WHERE storage_key = $1)`,
    [keyOf(conversationId)],
  );
  expect(rowCount).toBe(1);
};

test("a send that arrives while its conversation's writer closes waits for the close, then opens it once; an observation started then shows the record and the answer", async () => {
  await withLooks(async (server) => {
    const alice = aliceIn("closing-send");
    await answered(server, "closing-send");
    const token = (await storageRow(keyOf("closing-send")))?.owner_token;
    const release = await closeHeld("closing-send");
    const from = events.length;
    try {
      const watching = await observe(server, alice);
      const { record } = await watching.frameWhen(() => true, 0);
      expect(record.messages.map(({ parts }) => textOf(parts).text)).toEqual([
        "Text of first",
        "Answer to Text of first",
      ]);

      const sending = [
        sendTo(server, "closing-send", "second"),
        sendTo(server, "closing-send", "third"),
      ];
      // The writer closing, and the one that waits for it.
      await waitFor(() => server.writers === 2);
      await expectNoClaim("closing-send", token);
      release();
      expect((await Promise.all(sending)).map(({ status }) => status)).toEqual([
        200, 200,
      ]);
      const last = await watching.frameWhen(
        ({ settlements, state }) =>
          settlements.length === 3 && state === "idle",
      );
      expect(last.record.settlements[0]?.outcome).toBe("completed");
      expect(eventsOf("closing-send", from)).toEqual(["closed", "claim"]);
      expect((await storageRow(keyOf("closing-send")))?.owner_token).not.toBe(
        token,
      );
      watching.leave();
    } finally {
      release();
    }
  });
});

test("a send after a stale writer was given up opens another at once, though the stale one is still closing", async () => {
  await withLooks(async (server) => {
    await answered(server, "stale");
    await claimElsewhere(keyOf("stale"));
    const release = holdClose("stale");
    try {
      expect((await sendTo(server, "stale", "second")).status).toBe(503);
      expect(openOf("stale")).toEqual([]);
      const from = events.length;
      const sending = sendTo(server, "stale", "third");
      await waitFor(() => eventsOf("stale", from).length > 0);
      expect((await sending).status).toBe(200);
      expect(eventsOf("stale", from)).toEqual(["claim"]);
      expect(server.writers).toBe(2);
      release();
      await waitFor(() => server.writers === 1);
    } finally {
      release();
    }
  });
});

test("a stop with work to do that arrives while its conversation's writer closes waits for the close, then stops the work", async () => {
  await storeBlocked("closing-stop");
  await withLooks(
    async (server) => {
      // The writer that stored the turn, and the one the recovery opened.
      await waitFor(() => opened.length === 2);
      await finished("closing-stop");
      const token = (await storageRow(keyOf("closing-stop")))?.owner_token;
      const release = await closeHeld("closing-stop");
      const from = events.length;
      try {
        const stopping = abort(server, aliceIn("closing-stop"));
        await waitFor(() => server.writers === 2);
        await expectNoClaim("closing-stop", token);
        release();
        expect(await stopping).toMatchObject({
          status: 200,
          body: { status: "stop-requested" },
        });
        expect(eventsOf("closing-stop", from)).toEqual(["closed", "claim"]);
        await waitFor(async () =>
          (await storedTasks(keyOf("closing-stop"))).every(
            ({ status }) => status === "terminal",
          ),
        );
      } finally {
        release();
      }
    },
    {
      recover: {
        storageKeys: [keyOf("closing-stop")],
        onError: (_storageKey, error) => {
          serveErrors.push(error);
        },
      },
    },
  );
});

test("a use that ends while another of its conversation is under way leaves that one its writer", async () => {
  const { conversations } = createRegistry();
  const key = keyOf("overlap");
  const [first, second] = [
    Promise.withResolvers<void>(),
    Promise.withResolvers<void>(),
  ];
  try {
    const writer = await conversations.acquire(key);
    await finished("overlap");
    const [ending, staying] = [first, second].map(({ promise }) =>
      conversations.use(key, () => promise),
    );
    first.resolve();
    await ending;
    await look();
    await look();
    expect(conversations.isAvailable(writer)).toBe(true);
    second.resolve();
    await staying;
    await look();
    await look();
    expect(conversations.isAvailable(writer)).toBe(false);
  } finally {
    await conversations.close();
  }
});

test("two acquires during an idle writer's close share one open after it; a failed close is told once with its key and the open goes ahead", async () => {
  const { conversations, closeErrors } = createRegistry();
  const key = keyOf("acquired");
  try {
    for (const failure of [undefined, new Error("Injected: close")]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- One close after the other.
      const writer = await conversations.acquire(key);
      // oxlint-disable-next-line eslint/no-await-in-loop -- One close after the other.
      await finished("acquired");
      // oxlint-disable-next-line eslint/no-await-in-loop -- One close after the other.
      const token = (await storageRow(key))?.owner_token;
      if (failure !== undefined) {
        failingCloses.set(key, failure);
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- One close after the other.
      const release = await closeHeld("acquired");
      expect(conversations.isAvailable(writer)).toBe(false);
      expect(conversations.current(key)).toBeUndefined();
      const from = events.length;
      const acquiring = Promise.all([
        conversations.acquire(key),
        conversations.acquire(key),
      ]);
      // oxlint-disable-next-line eslint/no-await-in-loop -- One close after the other.
      await expectNoClaim("acquired", token);
      release();
      // oxlint-disable-next-line eslint/no-await-in-loop -- One close after the other.
      const [one, two] = await acquiring;
      expect(one).toBe(two);
      expect(one).not.toBe(writer);
      expect(eventsOf("acquired", from)).toEqual(["closed", "claim"]);
      expect(closeErrors).toEqual(
        failure === undefined ? [] : [{ storageKey: key, error: failure }],
      );
    }
  } finally {
    await conversations.close();
  }
  expect(closeErrors).toHaveLength(1);
  expect(conversations.size).toBe(0);
});

test("a send after an idle writer's close failed is answered, and the server is told the failure once", async () => {
  await withLooks(async (server) => {
    await answered(server, "failed-close");
    failingCloses.set(keyOf("failed-close"), new Error("Injected: close"));
    await closedNow(server, "failed-close");
    await answered(server, "failed-close", "second");
    expect(serveErrors.splice(0)).toEqual([new Error("Injected: close")]);
  });
});

test("a server's close waits for an idle writer's close under way", async () => {
  const server = await startServer(echoing(), { idleSweepMs });
  await answered(server, "closing-server");
  const release = await closeHeld("closing-server");
  let isClosed = false;
  const closing = server.close().then(() => {
    isClosed = true;
  });
  await waitFor(() =>
    fetch(server.url).then(
      () => false,
      () => true,
    ),
  );
  await expectNoClaim(
    "closing-server",
    (await storageRow(keyOf("closing-server")))?.owner_token,
  );
  expect(isClosed).toBe(false);
  release();
  await closing;
  expect(server.writers).toBe(0);
  expect(serveErrors).toEqual([]);
});

test("a registry closed while an acquire waits for an idle writer's close opens nothing", async () => {
  const { conversations, closeErrors } = createRegistry();
  await conversations.acquire(keyOf("sealed"));
  await finished("sealed");
  const token = (await storageRow(keyOf("sealed")))?.owner_token;
  const release = await closeHeld("sealed");
  const acquiring = conversations.acquire(keyOf("sealed"));
  const closing = conversations.close();
  release();
  await expect(acquiring).rejects.toThrow(
    "The conversation registry is closed",
  );
  await closing;
  expect((await storageRow(keyOf("sealed")))?.owner_token).toBe(token);
  expect(opened).toHaveLength(1);
  expect(conversations.size).toBe(0);
  expect(closeErrors).toEqual([]);
});

test("the timer that looks for idle writers does not keep the process alive, and is cleared by the server's close", async () => {
  vi.useRealTimers();
  const set = vi.spyOn(globalThis, "setInterval");
  const clear = vi.spyOn(globalThis, "clearInterval");
  try {
    const server = await startServer(echoing(), { idleSweepMs: 54_321 });
    const index = set.mock.calls.findIndex(([, delay]) => delay === 54_321);
    const timer = set.mock.results[index]?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(false);
    await server.close();
    expect(clear).toHaveBeenCalledWith(timer);
  } finally {
    set.mockRestore();
    clear.mockRestore();
  }
});

test("a writer whose Harness cannot say whether it is idle is passed over, and the others close", async () => {
  await withLooks(async (server) => {
    await answered(server, "broken");
    await answered(server, "beside-broken");
    const { harness } = latestWriter("broken");
    const wake = harness.wake.bind(harness);
    let asked = 0;
    harness.wake = () => {
      asked += 1;
      throw new Error("Injected: wake");
    };
    await expectKept(server, "broken", "beside-broken");
    expect(asked).toBe(2);
    harness.wake = wake;
    await closedNow(server, "broken");
  });
});

test("a conversation still opening is not looked at", async () => {
  const { conversations } = createRegistry();
  const statement = holdStatement((sql) =>
    sql.includes(".storages (storage_key, owner_token"),
  );
  try {
    const acquiring = conversations.acquire(keyOf("opening"));
    await statement.reached();
    await look();
    await look();
    statement.release();
    expect(conversations.isAvailable(await acquiring)).toBe(true);
  } finally {
    statement.release();
    await conversations.close();
  }
});
