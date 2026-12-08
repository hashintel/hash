/**
 * Resuming conversations no request opens, on the compose Postgres: each
 * conversation's recorded wake follows its Harness's `wake()`; a sweep resumes
 * a conversation whose sleep came due while nothing had it open, leaves one
 * that a live process took over after the sweep found it unowned, and, on the
 * real wiring, leaves a conversation to a live process that runs no sweep
 * until it closes, and finishes a turn whose server process was killed, with
 * no client connected.
 *
 * Every test sweeps only its own conversations (a key prefix of its own), so
 * none opens another test's.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  createRegistry,
  Harness,
  ROOT_CONVERSATION_ID,
  type Wake,
} from "@earendil-works/pi-durable";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Pool } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";

import {
  browserCallExtension,
  browserToolName,
  callTtlMs,
  claimBrowserCall,
  finishBrowserCall,
} from "../../src/browser-call/browser-call";
import {
  type ClaimConversationStorage,
  conversationsSchema,
  migrateConversationsSchema,
  type OpenConversationStorage,
  postgresConversationClaim,
  postgresConversationExists,
  postgresConversationHeartbeat,
  postgresConversationStorage,
  postgresConversationWakes,
} from "../../src/server/conversation-storage";
import {
  type ConversationWakes,
  startConversationSweep,
} from "../../src/server/conversation-sweep";
import { createDurableAgentsServer } from "../../src/server/durable-agents-server";
import { startDurableAgentsServer } from "../../src/server/start-durable-agents-server";
import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";
import { deleteStorage, quoteIdentifier } from "../postgres-storages";
import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../scripted-model";

import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";

const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });
const origin = "http://durable.test";
const schema = quoteIdentifier(conversationsSchema);

// `startInstance` builds the server without `startDurableAgentsServer`, which would migrate the schema first.
beforeAll(() => migrateConversationsSchema(admin));
afterAll(() => admin.end());

/** A key prefix of the test's own, so its sweeps see only its conversations. */
const prefix = () => `sweep-${randomUUID()}-`;

/** A model answer that waits for `release`, and a promise settled once the model was asked. */
const heldAnswer = (answer: FauxResponseStep) => {
  let asked: () => void = () => {};
  let release: () => void = () => {};
  const wasAsked = new Promise<void>((resolve) => {
    asked = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const step: FauxResponseStep = async (...args) => {
    asked();
    await released;
    return typeof answer === "function" ? answer(...args) : answer;
  };
  return { step, wasAsked, release };
};

/** One server process without its HTTP listener: its own pool, model and process ID, opens and claims counted. */
const startInstance = (options: {
  readonly responses: FauxResponseStep[];
  readonly now: () => number;
  readonly processId?: string;
}) => {
  const pool = new Pool(poolConfig);
  const processId = options.processId ?? randomUUID();
  const opens = new Map<string, number>();
  const count = (conversationId: string) =>
    opens.set(conversationId, (opens.get(conversationId) ?? 0) + 1);
  const postgres = postgresConversationStorage(pool, undefined, processId);
  const openStorage: OpenConversationStorage = (conversationId) => {
    count(conversationId);
    return postgres(conversationId);
  };
  const postgresClaim = postgresConversationClaim(pool, processId);
  const claimStorage: ClaimConversationStorage = async (
    conversationId,
    options,
  ) => {
    const storage = await postgresClaim(conversationId, options);
    if (storage !== undefined) count(conversationId);
    return storage;
  };
  const reports: unknown[] = [];
  const { models, model, state } = scriptedModel(options.responses);
  const server = createDurableAgentsServer({
    now: options.now,
    openStorage,
    claimStorage,
    storageExists: postgresConversationExists(pool),
    createRegistry: () => {
      const registry = createRegistry();
      registry.install(browserCallExtension);
      return registry;
    },
    models,
    agent: { model },
    clientToolNames: new Set([browserToolName]),
    onReport: (_conversationId, report) => reports.push(report),
    context,
  });
  const transport = new DefaultChatTransport<UIMessage>({
    api: `${origin}/chat`,
    fetch: async (input, init) =>
      server.app.request(
        input instanceof Request ? input : String(input),
        init,
      ),
  });
  return {
    pool,
    processId,
    opens,
    reports,
    server,
    modelRequests: () => state.callCount,
    /** Start a turn in `chatId` and follow it in the background, as a browser would. */
    send: async (chatId: string, text: string) => {
      const stream = await transport.sendMessages({
        trigger: "submit-message",
        chatId,
        messageId: undefined,
        messages: [
          { id: randomUUID(), role: "user", parts: [{ type: "text", text }] },
        ],
        abortSignal: undefined,
      });
      const reader = stream.getReader();
      void (async () => {
        for (;;) {
          // Each read depends on the one before.
          // eslint-disable-next-line no-await-in-loop
          const { done } = await reader.read().catch(() => ({ done: true }));
          if (done) return;
        }
      })();
      return { stop: () => reader.cancel().catch(() => {}) };
    },
    close: async () => {
      await server.close();
      await pool.end();
    },
  };
};

/** The wake a storage's row records. */
const recordedWake = async (chatId: string): Promise<Wake | undefined> => {
  const row = (
    await admin.query<{ wake_active: boolean; wake_at: string | null }>(
      `SELECT wake_active, wake_at FROM ${schema}.durable_storages WHERE storage_key = $1`,
      [chatId],
    )
  ).rows[0];
  if (row === undefined) return undefined;
  return row.wake_at === null
    ? { active: row.wake_active }
    : { active: row.wake_active, at: Number(row.wake_at) };
};

/** Tasks of a storage that a process would run now. */
const runnableTasks = async (chatId: string) =>
  Number(
    (
      await admin.query<{ count: string }>(
        `SELECT count(*) FROM ${schema}.tasks
          WHERE status IN ('pending', 'running')
            AND storage_id = (SELECT storage_id FROM ${schema}.durable_storages WHERE storage_key = $1)`,
        [chatId],
      )
    ).rows[0]?.count,
  );

/** Wait until `check` returns something other than `undefined`, or fail after `timeoutMs`. */
const eventually = async <T>(
  description: string,
  check: () => Promise<T | undefined>,
  timeoutMs = 15_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // Each check follows the one before.
    // eslint-disable-next-line no-await-in-loop
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline)
      throw new Error(`Timed out waiting until ${description}.`);
    // eslint-disable-next-line no-await-in-loop
    await sleep(25);
  }
};

const historyText = async (
  app: { request: (path: string) => Response | Promise<Response> },
  chatId: string,
) => {
  const history = (await (
    await app.request(`/chat/${chatId}/messages`)
  ).json()) as UIMessage[];
  return history
    .filter(({ role }) => role === "assistant")
    .flatMap(({ parts }) => parts)
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");
};

const deleteProcesses = (processIds: readonly string[]) =>
  admin.query(
    `DELETE FROM ${schema}.durable_processes WHERE process_id = ANY($1::text[])`,
    [processIds],
  );

test("the recorded wake follows the Harness's, and a sweep resumes a sleep that came due while nothing had it open", async () => {
  const keyPrefix = prefix();
  const chatId = `${keyPrefix}chat`;
  let time = Date.now();
  const now = () => time;
  const held = heldAnswer(
    fauxAssistantMessage(
      fauxToolCall(browserToolName, { title: "Dryer" }, { id: "call-1" }),
      { stopReason: "toolUse" },
    ),
  );
  const first = startInstance({ responses: [held.step], now });
  const second = startInstance({
    responses: [fauxAssistantMessage("The browser never answered.")],
    now,
  });
  const wakes = postgresConversationWakes(second.pool, {
    processId: second.processId,
    keyPrefix,
  });
  try {
    const turn = await first.send(chatId, "Rename the net.");
    await held.wasAsked;
    const open = await first.server.conversations.ifOwned(chatId);
    if (open === undefined) throw new Error("The conversation is not open.");
    const { harness } = open;

    // A turn waiting on the model: active, nothing sleeping.
    expect(harness.wake()).toEqual({ active: true });
    await eventually("the running turn is recorded", async () =>
      (await recordedWake(chatId))?.active === true ? true : undefined,
    );
    expect(await recordedWake(chatId)).toEqual(harness.wake());

    // The browser call parks until its expiry: inactive, with the expiry to wake at.
    held.release();
    const parked = await eventually("the call parks", async () => {
      const wake = harness.wake();
      return !wake.active && wake.at !== undefined ? wake : undefined;
    });
    expect(parked.at).toBe(time + callTtlMs);
    await eventually("the parked call is recorded", async () => {
      const recorded = await recordedWake(chatId);
      return recorded !== undefined &&
        !recorded.active &&
        recorded.at === parked.at
        ? true
        : undefined;
    });
    expect(await recordedWake(chatId)).toEqual(harness.wake());

    // Nothing has it open while the call expires.
    await turn.stop();
    await first.close();
    time = parked.at! + 1;

    const sweepErrors: unknown[] = [];
    const sweep = await startConversationSweep({
      wakes,
      conversations: second.server.conversations,
      now,
      onError: (error) => sweepErrors.push(error),
    });
    try {
      await sweep.sweep();
      expect(Object.fromEntries(second.opens)).toEqual({ [chatId]: 1 });
      // The expired call ends the tool; the model answers, and the turn ends idle.
      await eventually("the resumed turn ends", async () => {
        const recorded = await recordedWake(chatId);
        return second.modelRequests() === 1 &&
          recorded?.active === false &&
          recorded.at === undefined
          ? true
          : undefined;
      });
      expect(await runnableTasks(chatId)).toBe(0);
      expect(await historyText(second.server.app, chatId)).toBe(
        "The browser never answered.",
      );
      expect(second.reports).toEqual([]);
      expect(sweepErrors).toEqual([]);
    } finally {
      await sweep.close();
    }
  } finally {
    held.release();
    await Promise.allSettled([first.close(), second.close()]);
    await deleteProcesses([first.processId, second.processId]);
    await deleteStorage(admin, chatId);
  }
});

/** The process a storage's row names as its owner. */
const ownerProcess = async (chatId: string) =>
  (
    await admin.query<{ owner_process: string | null }>(
      `SELECT owner_process FROM ${schema}.durable_storages WHERE storage_key = $1`,
      [chatId],
    )
  ).rows[0]?.owner_process;

test("a sweep that found a conversation unowned leaves it to a live process that took it over before the sweep opened it", async () => {
  const keyPrefix = prefix();
  const chatId = `${keyPrefix}chat`;
  // The first owner keeps no heartbeat, so its conversation is due to any sweep as soon as its turn runs.
  const held = heldAnswer(fauxAssistantMessage("The first owner answered."));
  const first = startInstance({ responses: [held.step], now: Date.now });
  const owner = startInstance({
    responses: [fauxAssistantMessage("The new owner answered.")],
    now: Date.now,
  });
  const sweeper = startInstance({
    responses: [fauxAssistantMessage("The sweep answered.")],
    now: Date.now,
  });
  const wakes = postgresConversationWakes(sweeper.pool, {
    processId: sweeper.processId,
    keyPrefix,
  });
  // The sweep's pass stops between finding the conversation due and opening it, until `proceed`.
  const found = Promise.withResolvers<string[]>();
  const proceed = Promise.withResolvers<void>();
  const pausedWakes: ConversationWakes = {
    ...wakes,
    due: async (query) => {
      const due = await wakes.due(query);
      found.resolve(due);
      await proceed.promise;
      return due;
    },
  };
  const sweepErrors: unknown[] = [];
  try {
    await first.send(chatId, "Hello.");
    await held.wasAsked;
    await eventually("the running turn is recorded", async () =>
      (await recordedWake(chatId))?.active === true ? true : undefined,
    );

    const sweep = await startConversationSweep({
      wakes: pausedWakes,
      conversations: sweeper.server.conversations,
      now: Date.now,
      intervals: { sweepMs: 60_000 },
      onError: (error) => sweepErrors.push(error),
    });
    try {
      expect(await found.promise).toEqual([chatId]);

      // A live process takes the conversation over through a request, which takes ownership whatever its owner.
      await postgresConversationHeartbeat(
        owner.pool,
        owner.processId,
      ).heartbeat();
      expect(await owner.server.conversations.acquire(chatId)).toBeDefined();
      expect(await ownerProcess(chatId)).toBe(owner.processId);

      // The paused pass goes on: the conversation's owner is now alive, so the sweep opens nothing.
      proceed.resolve();
      await sweep.sweep();
      expect(await ownerProcess(chatId)).toBe(owner.processId);
      expect(sweeper.opens.size).toBe(0);
      expect(sweeper.server.conversations.openConversationIds()).toEqual([]);

      // The owner's commits still land: it finishes the turn it took over.
      await eventually("the owner's turn ends", async () => {
        const recorded = await recordedWake(chatId);
        return owner.modelRequests() === 1 &&
          recorded?.active === false &&
          (await runnableTasks(chatId)) === 0
          ? true
          : undefined;
      });
      expect(await historyText(owner.server.app, chatId)).toBe(
        "The new owner answered.",
      );
      expect(sweeper.modelRequests()).toBe(0);
      expect(owner.reports).toEqual([]);
      expect(sweepErrors).toEqual([]);
    } finally {
      proceed.resolve();
      await sweep.close();
    }
  } finally {
    held.release();
    await Promise.allSettled([first.close(), owner.close(), sweeper.close()]);
    await deleteProcesses([
      first.processId,
      owner.processId,
      sweeper.processId,
    ]);
    await deleteStorage(admin, chatId);
  }
});

test("a live process that runs no sweep keeps its conversations from another process's sweep, until it closes", async () => {
  const keyPrefix = prefix();
  const chatId = `${keyPrefix}chat`;
  // The owner's model is asked and never answers; closing the owner aborts the request.
  let asked: () => void = () => {};
  const wasAsked = new Promise<void>((resolve) => {
    asked = resolve;
  });
  const ownerModel = scriptedModel([
    (_context, options) => {
      asked();
      return new Promise<never>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () =>
          reject(new Error("The owner closed.")),
        );
      });
    },
  ]);
  const ownerPool = new Pool(poolConfig);
  const owner = await startDurableAgentsServer({
    port: 0,
    hostname: "127.0.0.1",
    hashEntry: null,
    sweep: null,
    pool: ownerPool,
    models: ownerModel.models,
    model: ownerModel.model,
  });
  const successorModel = scriptedModel([
    fauxAssistantMessage("The successor answered."),
  ]);
  const successorPool = new Pool(poolConfig);
  let successor:
    | Awaited<ReturnType<typeof startDurableAgentsServer>>
    | undefined;
  const sweepErrors: unknown[] = [];
  const browser = new AbortController();
  try {
    const transport = new DefaultChatTransport<UIMessage>({
      api: `http://127.0.0.1:${owner.port}/chat`,
      body: {
        binding: { conversationId: chatId, documentId: `net-${randomUUID()}` },
      },
    });
    // Followed in the background, as a browser would: with a model that sends nothing, the response's first byte is
    // its first SSE heartbeat.
    void transport
      .sendMessages({
        trigger: "submit-message",
        chatId,
        messageId: undefined,
        messages: [
          {
            id: randomUUID(),
            role: "user",
            parts: [{ type: "text", text: "Hello." }],
          },
        ],
        abortSignal: browser.signal,
      })
      .then(async (stream) => {
        const reader = stream.getReader();
        for (;;) {
          // Each read depends on the one before.
          // eslint-disable-next-line no-await-in-loop
          const { done } = await reader.read();
          if (done) return;
        }
      })
      .catch(() => {});
    await wasAsked;
    await eventually("the running turn is recorded", async () =>
      (await recordedWake(chatId))?.active === true ? true : undefined,
    );

    // A sweeping process whose staleness bound no live heartbeat can miss, starting with a pass of its own.
    successor = await startDurableAgentsServer({
      port: 0,
      hostname: "127.0.0.1",
      hashEntry: null,
      sweep: { keyPrefix, intervals: { staleMs: 60_000, sweepMs: 60_000 } },
      pool: successorPool,
      models: successorModel.models,
      model: successorModel.model,
      onSweepError: (error) => sweepErrors.push(error),
    });
    await successor.sweep();
    // The conversation needs running, but its owner is alive: the sweep leaves it.
    expect(await ownerProcess(chatId)).toBe(owner.processId);
    expect(successorModel.state.callCount).toBe(0);

    browser.abort();
    await owner.close();
    // Closing forgot the owner's heartbeat, so the next pass takes the conversation over and finishes its turn.
    await successor.sweep();
    expect(await ownerProcess(chatId)).toBe(successor.processId);
    await eventually("the resumed turn ends", async () => {
      const recorded = await recordedWake(chatId);
      return successorModel.state.callCount === 1 &&
        recorded?.active === false &&
        (await runnableTasks(chatId)) === 0
        ? true
        : undefined;
    });
    expect(sweepErrors).toEqual([]);
  } finally {
    browser.abort();
    await Promise.allSettled([owner.close(), successor?.close()]);
    await Promise.allSettled([ownerPool.end(), successorPool.end()]);
    await deleteProcesses(
      successor === undefined
        ? [owner.processId]
        : [owner.processId, successor.processId],
    );
    await deleteStorage(admin, chatId);
  }
});

test("a browser call's result, committed by a process that stops before recording its wake, is resumed by a sweep", async () => {
  const keyPrefix = prefix();
  const chatId = `${keyPrefix}chat`;
  const toolCallId = "call-1";
  const parker = startInstance({
    responses: [
      fauxAssistantMessage(
        fauxToolCall(browserToolName, { title: "Dryer" }, { id: toolCallId }),
        { stopReason: "toolUse" },
      ),
    ],
    now: Date.now,
  });
  const successor = startInstance({
    responses: [fauxAssistantMessage("The browser renamed the net.")],
    now: Date.now,
  });
  const successorWakes = postgresConversationWakes(successor.pool, {
    processId: successor.processId,
    keyPrefix,
  });
  // The process that delivers the result: it opens the storage, commits the result, and stops, recording no wake.
  const deliverer = new Pool(poolConfig);
  const delivererProcess = randomUUID();
  try {
    const turn = await parker.send(chatId, "Rename the net.");
    const parked = await eventually("the parked call is recorded", async () => {
      const recorded = await recordedWake(chatId);
      return recorded !== undefined &&
        !recorded.active &&
        recorded.at !== undefined
        ? recorded
        : undefined;
    });
    await turn.stop();
    await parker.close();

    const registry = createRegistry();
    registry.install(browserCallExtension);
    const harness = await Harness.open(
      await postgresConversationStorage(
        deliverer,
        undefined,
        delivererProcess,
      )(chatId),
      { models: scriptedModel([]).models, registry, now: Date.now },
      context,
    );
    try {
      const claim = await claimBrowserCall(
        harness,
        ROOT_CONVERSATION_ID,
        toolCallId,
        context,
        Date.now,
      );
      if (claim === undefined) throw new Error("The call was not claimable.");
      // Nothing that wakes the tool has been committed yet.
      expect(await recordedWake(chatId)).toEqual(parked);
      expect(
        await finishBrowserCall(
          harness,
          {
            conversationId: ROOT_CONVERSATION_ID,
            toolCallId,
            toolName: claim.toolName,
            capability: claim.capability,
            canonicalInput: claim.input,
            output: { ok: true, title: "Dryer" },
          },
          context,
          Date.now,
        ),
      ).toBe("settled");
    } finally {
      await harness.close(context);
    }
    // The result's commit signalled the parked tool, which now waits on nothing until the call's expiry.
    expect(await recordedWake(chatId)).toEqual({ active: true, at: parked.at });

    const sweepErrors: unknown[] = [];
    const sweep = await startConversationSweep({
      wakes: successorWakes,
      conversations: successor.server.conversations,
      now: Date.now,
      onError: (error) => sweepErrors.push(error),
    });
    try {
      await sweep.sweep();
      expect(Object.fromEntries(successor.opens)).toEqual({ [chatId]: 1 });
      await eventually("the resumed turn ends", async () => {
        const recorded = await recordedWake(chatId);
        return successor.modelRequests() === 1 &&
          recorded?.active === false &&
          recorded.at === undefined
          ? true
          : undefined;
      });
      expect(await historyText(successor.server.app, chatId)).toBe(
        "The browser renamed the net.",
      );
      expect(sweepErrors).toEqual([]);
    } finally {
      await sweep.close();
    }
  } finally {
    await Promise.allSettled([parker.close(), successor.close()]);
    await deliverer.end();
    await deleteProcesses([
      parker.processId,
      successor.processId,
      delivererProcess,
    ]);
    await deleteStorage(admin, chatId);
  }
});

const here = dirname(fileURLToPath(import.meta.url));
/** The app's directory, from which `--import tsx` resolves. */
const appDirectory = join(here, "../..");

/** Spawn `server-child.ts`, await its `parked` report, and SIGKILL it. */
const runChildServerToKill = async (chatId: string, keyPrefix: string) => {
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      join(here, "conversation-sweep/server-child.ts"),
      chatId,
      keyPrefix,
    ],
    { cwd: appDirectory, stdio: ["ignore", "pipe", "pipe"] },
  );
  const output: string[] = [];
  const exited = new Promise<string | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (_code, signal) => resolve(signal));
  });
  createInterface({ input: child.stderr }).on("line", (line) =>
    output.push(line),
  );
  const parked = new Promise<{ processId: string }>((resolve, reject) => {
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.startsWith("@@")) {
        output.push(line);
        return;
      }
      const { event, data } = JSON.parse(line.slice(2)) as {
        event: string;
        data: { processId: string };
      };
      if (event === "parked") resolve(data);
    });
    void exited.then((signal) =>
      reject(
        new Error(
          `The child exited (${signal ?? "no signal"}) before parking:\n${output.join("\n")}`,
        ),
      ),
    );
  });
  try {
    const report = await parked;
    child.kill("SIGKILL");
    return { ...report, signal: await exited };
  } finally {
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  }
};

test("after its server process is killed mid-turn, a new server process with no client connected finishes the turn", async () => {
  const keyPrefix = prefix();
  const chatId = `${keyPrefix}chat`;
  let childProcessId: string | undefined;
  const pool = new Pool(poolConfig);
  const { models, model, state } = scriptedModel([
    fauxAssistantMessage("Answered after the restart."),
  ]);
  try {
    const killed = await runChildServerToKill(chatId, keyPrefix);
    childProcessId = killed.processId;
    expect(killed.signal).toBe("SIGKILL");
    // The killed process left its turn running, and a heartbeat that is still fresh.
    expect(await runnableTasks(chatId)).toBeGreaterThan(0);
    expect((await recordedWake(chatId))?.active).toBe(true);

    const server = await startDurableAgentsServer({
      port: 0,
      hostname: "127.0.0.1",
      hashEntry: null,
      sweep: {
        keyPrefix,
        intervals: { heartbeatMs: 100, staleMs: 1_000, sweepMs: 100 },
      },
      pool,
      models,
      model,
    });
    try {
      // No client: the sweep finds the turn once the killed process's heartbeat is stale, and finishes it.
      await eventually("the interrupted turn ends", async () => {
        const recorded = await recordedWake(chatId);
        return state.callCount === 1 &&
          recorded?.active === false &&
          (await runnableTasks(chatId)) === 0
          ? true
          : undefined;
      });
      const history = (await (
        await fetch(`http://127.0.0.1:${server.port}/chat/${chatId}/messages`)
      ).json()) as UIMessage[];
      expect(
        history
          .filter(({ role }) => role === "assistant")
          .flatMap(({ parts }) => parts)
          .flatMap((part) => (part.type === "text" ? [part.text] : [])),
      ).toEqual(["Answered after the restart."]);
    } finally {
      await server.close();
    }
  } finally {
    await pool.end();
    if (childProcessId !== undefined) await deleteProcesses([childProcessId]);
    await deleteStorage(admin, chatId);
  }
});
