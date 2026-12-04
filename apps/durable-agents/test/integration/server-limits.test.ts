/**
 * The server's limits across restarts, on the compose Postgres: model
 * request slots, whose waiting requests survive a restart and a crash, and
 * Pi Durable's restart limit, which ends work a crash keeps cutting off: a
 * run as an error the client tells from a user's stop, a tool call as an
 * error result the model reads. A tool call waiting on a browser is parked,
 * runs no code, and so is never cut off.
 *
 * A "crash" here is a second instance taking a conversation over while the
 * first still runs it: open counts every task the first was running as cut
 * off, as after a process kill.
 */
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseStep,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createRegistry,
  defineExtension,
  defineTool,
  GenerationTask,
  Harness,
  hook,
  LiveDoc,
  type Report,
  ROOT_CONVERSATION_ID,
  type TaskInspection,
} from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import {
  AbstractChat,
  type ChatState,
  DefaultChatTransport,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { Pool } from "pg";
import { afterAll, expect, test, vi } from "vitest";

import {
  browserCallExtension,
  type BrowserCallResult,
  BrowserCallsDoc,
  browserToolName,
  claimBrowserCall,
  failBrowserCall,
  finishBrowserCall,
  setNetTitleTool,
} from "../../src/browser-call/browser-call";
import {
  conversationSchema,
  postgresConversationExists,
  postgresConversationStorage,
} from "../../src/server/conversation-storage";
import {
  createDurableAgentsServer,
  type DurableAgentsServerLimits,
} from "../../src/server/durable-agents-server";
import { crashEndingErrorText } from "../../src/server/durable-agents-server/shared/crash-ending";
import { postgresConfigFromEnvironment } from "../../src/storage/postgres/postgres-config";

const context = BACKGROUND_CONTEXT;
const poolConfig = postgresConfigFromEnvironment();
const admin = new Pool({ ...poolConfig, max: 1 });
const origin = "http://durable.test";
afterAll(() => admin.end());

/** A server tool that runs until it is aborted: a task a crash cuts off on every restart. */
const hangTool = defineTool({
  name: "hang",
  description: "Never answers.",
  parameters: obj({}),
  replay: "safe",
  execute: (_args, _api, toolContext) =>
    new Promise((_resolve, reject) => {
      toolContext.abortSignal?.addEventListener("abort", () =>
        reject(new Error("aborted")),
      );
    }),
});
const hangExtension = defineExtension({ name: "hang", tools: [hangTool] });

/** A tool that answers at once. */
const noteTool = defineTool({
  name: "note",
  description: "Takes a note.",
  parameters: obj({}),
  execute: async () => ({ output: [{ type: "text", text: "Noted." }] }),
});
const noteExtension = defineExtension({ name: "note", tools: [noteTool] });

/**
 * The waiting browser tool, held running where it would park: its call is
 * issued and open to the browser, and a crash cuts the tool off.
 */
const unparkedBrowserExtension = defineExtension({
  name: "unparked-browser-call",
  tools: [
    defineTool({
      ...setNetTitleTool,
      execute: async (args, api, toolContext) => {
        const result = await setNetTitleTool.execute(args, api, toolContext);
        if (result.kind === undefined) return result;
        return new Promise<never>((_resolve, reject) => {
          toolContext.abortSignal?.addEventListener("abort", () =>
            reject(new Error("aborted")),
          );
        });
      },
    }),
  ],
});

/**
 * A generation hook that lets the run's first model request through and
 * holds every later one until its Harness closes: a generation a crash cuts
 * off on every open, between its requests. `onHold` runs once a request is
 * held: its generation is then stored as running in its request phase, which
 * a takeover counts as a restart. Before that, the generation may run in
 * memory while storage still holds it as waiting, and a takeover counts
 * nothing.
 */
const holdLaterRequests = (onHold: () => void) => {
  let requests = 0;
  return defineExtension({
    name: "hold-later-requests",
    hooks: [
      hook(GenerationTask, {
        beforeRequest: async (_request, _api, hookContext) => {
          requests += 1;
          if (requests === 1) return undefined;
          onHold();
          return new Promise<never>((_resolve, reject) => {
            hookContext.abortSignal?.addEventListener("abort", () =>
              reject(new Error("closed")),
            );
          });
        },
      }),
    ],
  });
};

/** A report of a task crashes ended: Pi Durable's restart limit, or a request the host kept dying during. */
const crashEndingOf = (report: Report) =>
  report.kind === "task_interrupted" ||
  (report.kind === "task_faulted" && report.reason === "restart_limit")
    ? {
        kind: report.kind,
        reason: report.reason,
        taskKind: report.task.kind,
        restarts:
          report.kind === "task_interrupted" ? report.restarts : undefined,
      }
    : undefined;

/** A model response that waits until its request is aborted: one that holds its slot. */
const neverAnswers: FauxResponseStep = (_context, options) =>
  new Promise((_resolve, reject) => {
    options?.signal?.addEventListener("abort", () =>
      reject(new Error("aborted")),
    );
  });

/** One server process: its own pool and model, the given limits, and the crash endings its Harnesses reported. */
const startInstance = (
  responses: FauxResponseStep[],
  limits: Partial<DurableAgentsServerLimits>,
  // A crash while a request waits is a failed attempt; retry it promptly.
  retry: { readonly maxRetries?: number } = {},
  {
    holdsLaterRequests = false,
    browserExtension = browserCallExtension,
  }: {
    readonly holdsLaterRequests?: boolean;
    /** The extension that defines the browser tool. */
    readonly browserExtension?: typeof browserCallExtension;
  } = {},
) => {
  const pool = new Pool(poolConfig);
  const faux = fauxProvider();
  faux.setResponses(responses);
  const models = createModels();
  models.setProvider(faux.provider);
  const crashEndings: ({ conversationId: string } & NonNullable<
    ReturnType<typeof crashEndingOf>
  >)[] = [];
  const heldRequest = Promise.withResolvers<void>();
  const server = createDurableAgentsServer({
    now: Date.now,
    openStorage: postgresConversationStorage(pool),
    storageExists: postgresConversationExists(pool),
    createRegistry: () => {
      const registry = createRegistry();
      registry.install(browserExtension);
      registry.install(hangExtension);
      registry.install(noteExtension);
      if (holdsLaterRequests)
        registry.install(holdLaterRequests(() => heldRequest.resolve()));
      return registry;
    },
    models,
    agent: {
      model: { provider: faux.provider.id, modelId: faux.getModel().id },
    },
    settings: { retry: { baseDelayMs: 10, ...retry } },
    clientToolNames: new Set([browserToolName]),
    limits,
    onReport: (conversationId, report) => {
      const ending = crashEndingOf(report);
      if (ending !== undefined)
        crashEndings.push({ conversationId, ...ending });
    },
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
    server,
    transport,
    crashEndings,
    /** With `holdsLaterRequests`: settles once a model request is held. */
    heldRequest: heldRequest.promise,
    modelRequests: () => faux.state.callCount,
    close: async () => {
      await server.close();
      await pool.end();
    },
  };
};

type Instance = ReturnType<typeof startInstance>;

const send = (instance: Instance, chatId: string, messageId = "user-1") =>
  instance.transport.sendMessages({
    trigger: "submit-message",
    chatId,
    messageId: undefined,
    messages: [
      { id: messageId, role: "user", parts: [{ type: "text", text: "Go." }] },
    ],
    abortSignal: undefined,
  });

/** Read a chunk stream to its end, keeping every chunk. */
const drain = async (stream: ReadableStream<UIMessageChunk>) => {
  const chunks: UIMessageChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
};

const textOf = (chunks: readonly UIMessageChunk[]) =>
  chunks
    .flatMap((chunk) => (chunk.type === "text-delta" ? [chunk.delta] : []))
    .join("");

const eventually = async <T>(
  probe: () => Promise<T | undefined>,
  timeoutMs = 10_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // Each probe depends on time passing since the one before.
    // eslint-disable-next-line no-await-in-loop
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("Timed out waiting.");
    // eslint-disable-next-line no-await-in-loop
    await sleep(20);
  }
};

/** The browser call's tool once parked: a sleeping `pi.tool` task, which no takeover cuts off. */
const parkedTool = (tasks: readonly TaskInspection[]) =>
  tasks.find(
    ({ record, state }) =>
      record.kind === "pi.tool" && state.kind === "sleeping",
  );

/**
 * Whether a takeover now cuts off exactly `tools` running `pi.tool` tasks
 * and nothing else, with the browser call's tool parked.
 */
const onlyToolsRun = (tasks: readonly TaskInspection[], tools: number) => {
  const running = tasks.filter(({ state }) => state.kind === "running");
  return (
    running.length === tools &&
    running.every(({ record }) => record.kind === "pi.tool") &&
    parkedTool(tasks) !== undefined
  );
};

const openConversation = async (instance: Instance, chatId: string) => {
  const conversation = await instance.server.conversations.acquire(chatId);
  if (conversation === undefined) throw new Error(`No conversation ${chatId}.`);
  return conversation;
};

const dropSchemas = (chatIds: readonly string[]) =>
  Promise.all(
    chatIds.map((chatId) =>
      admin.query(
        `DROP SCHEMA IF EXISTS "${conversationSchema(chatId)}" CASCADE`,
      ),
    ),
  );

/**
 * Three conversations on an instance with one request slot: the first
 * request takes it and never answers, the other two wait. Then `restart`
 * hands the conversations to a second instance, also with one slot, whose
 * model counts requests in flight. Every waiting request completes there,
 * one at a time.
 */
const waitingRequestsSurvive = async (
  restart: (first: Instance) => Promise<void>,
) => {
  const chatIds = Array.from(
    { length: 3 },
    (_, index) => `slots-${index}-${randomUUID()}`,
  );
  let active = 0;
  let peak = 0;
  const countedAnswer: FauxResponseStep = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await sleep(30);
    active -= 1;
    return fauxAssistantMessage("Answered after the restart.");
  };
  const first = startInstance([neverAnswers, neverAnswers, neverAnswers], {
    maxConcurrentRequests: 1,
  });
  const second = startInstance([countedAnswer, countedAnswer, countedAnswer], {
    maxConcurrentRequests: 1,
  });
  try {
    for (const chatId of chatIds) {
      // One at a time, so the first conversation is the one holding the slot.
      // eslint-disable-next-line no-await-in-loop
      void drain(await send(first, chatId)).catch(() => {});
      // eslint-disable-next-line no-await-in-loop
      await eventually(async () =>
        first.server.requestSlots.state().inFlight +
          first.server.requestSlots.state().waiting ===
        chatIds.indexOf(chatId) + 1
          ? true
          : undefined,
      );
    }
    expect(first.server.requestSlots.state()).toEqual({
      inFlight: 1,
      waiting: 2,
    });
    expect(first.modelRequests()).toBe(1);

    await restart(first);

    // The client reconnects each conversation; reopening resumes its run.
    const answers = await Promise.all(
      chatIds.map(async (chatId) => {
        const stream = await second.transport.reconnectToStream({ chatId });
        if (stream === null) throw new Error(`${chatId} is idle.`);
        return drain(stream);
      }),
    );
    for (const chunks of answers) {
      expect(textOf(chunks)).toBe("Answered after the restart.");
      expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
    }
    expect(second.modelRequests()).toBe(3);
    expect(peak).toBe(1);
    expect(first.modelRequests()).toBe(1);
    expect(second.crashEndings).toEqual([]);
  } finally {
    await Promise.allSettled([first.close(), second.close()]);
    await dropSchemas(chatIds);
  }
};

test("requests waiting for a slot complete after a restart", async () => {
  await expect(
    waitingRequestsSurvive((first) => first.close()),
  ).resolves.toBeUndefined();
});

test("requests waiting for a slot complete after a crash", async () => {
  // The first instance keeps running; the second takes its conversations over.
  await expect(waitingRequestsSurvive(async () => {})).resolves.toBeUndefined();
});

test("a crash while a request waits for a slot charges its run a failed attempt", async () => {
  const chatIds = [`charged-0-${randomUUID()}`, `charged-1-${randomUUID()}`];
  const first = startInstance([neverAnswers, neverAnswers], {
    maxConcurrentRequests: 1,
  });
  // No retries: a charged attempt ends the run.
  const second = startInstance(
    [fauxAssistantMessage("Unreachable.")],
    { maxConcurrentRequests: 1 },
    { maxRetries: 0 },
  );
  try {
    for (const [index, chatId] of chatIds.entries()) {
      // eslint-disable-next-line no-await-in-loop
      void drain(await send(first, chatId)).catch(() => {});
      // eslint-disable-next-line no-await-in-loop
      await eventually(async () =>
        first.server.requestSlots.state().inFlight +
          first.server.requestSlots.state().waiting ===
        index + 1
          ? true
          : undefined,
      );
    }
    // The second conversation's request never reached the model: it waited for the slot.
    expect(first.server.requestSlots.state()).toEqual({
      inFlight: 1,
      waiting: 1,
    });
    expect(first.modelRequests()).toBe(1);

    const waited = await second.transport.reconnectToStream({
      chatId: chatIds[1]!,
    });
    const chunks = await drain(waited!);
    expect(chunks.at(-1)).toMatchObject({ type: "error" });
    const { harness, root } = await openConversation(second, chatIds[1]!);
    const live = await harness.snapshot(LiveDoc, root.id, context);
    expect(live?.runFailure?.reason).toBe("interrupted");
    expect(second.modelRequests()).toBe(0);
  } finally {
    await Promise.allSettled([first.close(), second.close()]);
    await dropSchemas(chatIds);
  }
});

test("a run a crash cut off at the restart limit ends visibly: an error, not a stop, replayed on reconnect", async () => {
  const chatId = `restart-limit-run-${randomUUID()}`;
  const first = startInstance(
    [
      fauxAssistantMessage(
        [
          { type: "text", text: "Taking a note." },
          fauxToolCall("note", {}, { id: "note-1" }),
        ],
        { stopReason: "toolUse" },
      ),
    ],
    { restartLimit: 1 },
    {},
    // Its second request is held: the generation is running when the next owner takes over.
    { holdsLaterRequests: true },
  );
  const second = startInstance([], { restartLimit: 1 });
  const reopened = startInstance([fauxAssistantMessage("A newer answer.")], {
    restartLimit: 1,
  });
  try {
    void drain(await send(first, chatId)).catch(() => {});
    // The note's round is done and the generation holds its next request: only it runs.
    // `inspect` calls a task running from its reservation, before storage
    // does, so wait for the held request rather than the running state.
    await first.heldRequest;
    {
      const { harness } = await openConversation(first, chatId);
      const { tasks } = await harness.inspect(context);
      expect(
        tasks
          .filter(({ state }) => state.kind === "running")
          .map(({ record }) => record.kind),
      ).toEqual(["pi.generation"]);
      expect(first.modelRequests()).toBe(1);
    }

    // The second instance's open counts the cut-off; at the limit, Pi Durable ends the run.
    const followed = await second.transport.reconnectToStream({ chatId });
    expect(followed).not.toBeNull();
    const ended = await drain(followed!);
    expect(textOf(ended)).toBe("Taking a note.");
    expect(ended).toContainEqual(
      expect.objectContaining({
        type: "tool-output-available",
        toolCallId: "note-1",
      }),
    );
    expect(ended.at(-1)).toEqual({
      type: "error",
      errorText: crashEndingErrorText,
    });
    expect(ended.some(({ type }) => type === "abort")).toBe(false);
    expect(second.crashEndings).toEqual([
      {
        conversationId: chatId,
        kind: "task_interrupted",
        reason: "restart_limit",
        taskKind: "pi.generation",
        restarts: 1,
      },
    ]);
    {
      const { harness, root } = await openConversation(second, chatId);
      const live = await harness.snapshot(LiveDoc, root.id, context);
      expect(live?.run).toBeUndefined();
      expect(live?.runFailure?.reason).toBe("restart_limit");
    }
    // Another reconnect to the same owner replays the ended response.
    const replayed = await second.transport.reconnectToStream({ chatId });
    expect(replayed).not.toBeNull();
    expect(await drain(replayed!)).toEqual(ended);
    const originalStart = ended.find((chunk) => chunk.type === "start");
    const messageId =
      originalStart?.type === "start" ? originalStart.messageId : undefined;
    expect(messageId).toBeDefined();

    // Reopening persisted state also replays it; drive the same reducer used by useChat.
    await second.close();
    const state: ChatState<UIMessage> = {
      messages: [
        { id: "user-1", role: "user", parts: [{ type: "text", text: "Go." }] },
      ],
      status: "ready",
      error: undefined,
      pushMessage: (message) => {
        state.messages.push(message);
      },
      popMessage: () => {
        state.messages.pop();
      },
      replaceMessage: (index, message) => {
        state.messages[index] = message;
      },
      snapshot: (value) => structuredClone(value),
    };
    const errors: string[] = [];
    const chat = new (class extends AbstractChat<UIMessage> {})({
      id: chatId,
      state,
      transport: reopened.transport,
      onError: (error) => errors.push(error.message),
    });
    await chat.resumeStream();
    await chat.resumeStream();
    expect(errors).toEqual([crashEndingErrorText, crashEndingErrorText]);
    expect(state.messages.map(({ id }) => id)).toEqual(["user-1", messageId]);
    expect(reopened.crashEndings).toEqual([]);

    // The follower of the settled submission projects the same response and ending.
    const retried = await drain(await send(reopened, chatId));
    expect(retried).toEqual(ended);
    expect(reopened.modelRequests()).toBe(0);
    const newer = await drain(await send(reopened, chatId, "user-2"));
    expect(textOf(newer)).toBe("A newer answer.");
    expect(await reopened.transport.reconnectToStream({ chatId })).toBeNull();
    expect(reopened.modelRequests()).toBe(1);
    // History reads the ended response as failed, not stopped.
    const history = await reopened.server.app.request(
      `${origin}/chat/${chatId}/messages`,
    );
    const reread = (await history.json()) as UIMessage[];
    expect(reread.map(({ role, metadata }) => ({ role, metadata }))).toEqual([
      { role: "user", metadata: undefined },
      { role: "assistant", metadata: { failed: true } },
      { role: "user", metadata: undefined },
      { role: "assistant", metadata: undefined },
    ]);
    expect(reread.slice(0, 3).map(({ id }) => id)).toEqual([
      "user-1",
      messageId,
      "user-2",
    ]);
  } finally {
    await Promise.allSettled([first.close(), second.close(), reopened.close()]);
    await dropSchemas([chatId]);
  }
});

test("a tool call a crash cut off at the restart limit ends with a restart_limit error result the model reads, beside a parked browser call", async () => {
  const chatId = `restart-limit-tool-${randomUUID()}`;
  const first = startInstance(
    [
      fauxAssistantMessage(
        [
          fauxToolCall("hang", {}, { id: "hang-1" }),
          fauxToolCall(
            browserToolName,
            { title: "Dryer" },
            { id: "browser-1" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    ],
    { restartLimit: 1 },
  );
  /** The tool results the model read in its next request. */
  let readResults: unknown[] = [];
  const second = startInstance(
    [
      (modelContext) => {
        readResults = modelContext.messages.filter(
          (message) => message.role === "toolResult",
        );
        return fauxAssistantMessage("Carried on.");
      },
    ],
    { restartLimit: 1 },
  );
  try {
    void drain(await send(first, chatId)).catch(() => {});
    // The hanging tool runs, the browser tool is parked, and nothing else runs.
    await eventually(async () => {
      const { harness, root } = await openConversation(first, chatId);
      const call = (await harness.snapshot(BrowserCallsDoc, root.id, context))
        ?.calls["browser-1"];
      const { tasks } = await harness.inspect(context);
      return call?.status === "pending" && onlyToolsRun(tasks, 1)
        ? true
        : undefined;
    });

    const followed = await second.transport.reconnectToStream({ chatId });
    expect(followed).not.toBeNull();
    const { harness, root } = await openConversation(second, chatId);
    // The hanging tool's call ended at the limit; the parked browser tool was not charged and still waits.
    await eventually(async () => {
      const results = await root.entries({}, 50, undefined, context);
      return results.items.some((entry) =>
        entry.model?.some(
          (message) =>
            message.role === "toolResult" && message.toolCallId === "hang-1",
        ),
      )
        ? true
        : undefined;
    });
    expect(second.crashEndings).toEqual([
      {
        conversationId: chatId,
        kind: "task_interrupted",
        reason: "restart_limit",
        taskKind: "pi.tool",
        restarts: 1,
      },
    ]);
    const tool = parkedTool((await harness.inspect(context)).tasks);
    expect(tool?.record.restarts ?? 0).toBe(0);

    // The browser call still delivers; the model then reads both results.
    const claim = await claimBrowserCall(
      harness,
      root.id,
      "browser-1",
      context,
      Date.now,
    );
    expect(claim).toBeDefined();
    await finishBrowserCall(
      harness,
      {
        conversationId: root.id,
        toolCallId: "browser-1",
        toolName: claim!.toolName,
        capability: claim!.capability,
        canonicalInput: claim!.input,
        output: { ok: true, title: "Dryer" },
      },
      context,
      Date.now,
    );
    const chunks = await drain(followed!);
    expect(textOf(chunks)).toBe("Carried on.");
    expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
    expect(chunks).toContainEqual(
      expect.objectContaining({
        type: "tool-output-error",
        toolCallId: "hang-1",
      }),
    );
    expect(readResults).toEqual([
      expect.objectContaining({ toolCallId: "hang-1", isError: true }),
      expect.objectContaining({ toolCallId: "browser-1", isError: false }),
    ]);
    const { items } = await root.entries({}, 50, undefined, context);
    const hangResult = items.find((entry) =>
      entry.model?.some(
        (message) =>
          message.role === "toolResult" && message.toolCallId === "hang-1",
      ),
    );
    expect(JSON.stringify(hangResult)).toContain("restart_limit");
  } finally {
    await Promise.allSettled([first.close(), second.close()]);
    await dropSchemas([chatId]);
  }
});

test.each(["claimed", "finished"] as const)(
  "a %s browser call whose tool the restart limit ended does not hold its unwatched turn",
  async (status) => {
    const chatId = `restart-limit-held-${randomUUID()}`;
    const callId = "browser-1";
    const first = startInstance(
      [
        fauxAssistantMessage(
          fauxToolCall(browserToolName, { title: "Dryer" }, { id: callId }),
          { stopReason: "toolUse" },
        ),
      ],
      { restartLimit: 1 },
      {},
      { browserExtension: unparkedBrowserExtension },
    );
    // After the cut-off call's error result the model never answers, so the turn runs until something aborts it.
    const second = startInstance(
      [neverAnswers],
      { restartLimit: 1, abandonedTurnMs: 50 },
      {},
      { browserExtension: unparkedBrowserExtension },
    );
    try {
      void drain(await send(first, chatId)).catch(() => {});
      const { harness, root } = await openConversation(first, chatId);
      // The call is issued and its tool runs, not parked.
      await eventually(async () => {
        const call = (await harness.snapshot(BrowserCallsDoc, root.id, context))
          ?.calls[callId];
        const { tasks } = await harness.inspect(context);
        return call?.status === "pending" &&
          tasks.some(
            ({ record, state }) =>
              record.kind === "pi.tool" && state.kind === "running",
          )
          ? true
          : undefined;
      });
      const claim = await claimBrowserCall(
        harness,
        root.id,
        callId,
        context,
        Date.now,
      );
      expect(claim).toBeDefined();
      if (status === "finished")
        await finishBrowserCall(
          harness,
          {
            conversationId: root.id,
            toolCallId: callId,
            toolName: claim!.toolName,
            capability: claim!.capability,
            canonicalInput: claim!.input,
            output: { applied: true, title: "Dryer" },
          },
          context,
          Date.now,
        );
      expect(
        (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
          callId
        ]?.status,
      ).toBe(status);

      // The takeover ends the tool at the limit without its `cancel`, so the
      // call keeps its status; no stream follows the turn, which waits on a
      // model that never answers, and the sweep aborts it.
      const opened = await openConversation(second, chatId);
      const live = await eventually(async () => {
        const snapshot = await opened.harness.snapshot(
          LiveDoc,
          opened.root.id,
          context,
        );
        return snapshot?.run === undefined ? snapshot : undefined;
      });
      expect(live.runFailure?.reason).toBe("aborted");
      expect(second.crashEndings).toEqual([
        {
          conversationId: chatId,
          kind: "task_interrupted",
          reason: "restart_limit",
          taskKind: "pi.tool",
          restarts: 1,
        },
      ]);
    } finally {
      await Promise.allSettled([first.close(), second.close()]);
      await dropSchemas([chatId]);
    }
  },
);

test("a takeover counts no restart against a tool call parked on a browser, so the restart limit ends nothing", async () => {
  const chatId = `restart-limit-browser-${randomUUID()}`;
  const toolCallId = "call-1";
  const first = startInstance(
    [
      fauxAssistantMessage(
        fauxToolCall(browserToolName, { title: "Dryer" }, { id: toolCallId }),
        { stopReason: "toolUse" },
      ),
    ],
    { restartLimit: 1 },
  );
  const second = startInstance([fauxAssistantMessage("Renamed.")], {
    restartLimit: 1,
  });
  try {
    void drain(await send(first, chatId)).catch(() => {});
    await eventually(async () => {
      const { harness } = await openConversation(first, chatId);
      const { tasks } = await harness.inspect(context);
      return onlyToolsRun(tasks, 0) ? true : undefined;
    });

    const reattached = await second.transport.reconnectToStream({ chatId });
    expect(reattached).not.toBeNull();
    expect(second.crashEndings).toEqual([]);
    const { harness, root } = await openConversation(second, chatId);
    const { tasks } = await harness.inspect(context);
    expect(parkedTool(tasks)?.record.restarts ?? 0).toBe(0);

    const claim = await claimBrowserCall(
      harness,
      root.id,
      toolCallId,
      context,
      Date.now,
    );
    expect(claim).toBeDefined();
    await finishBrowserCall(
      harness,
      {
        conversationId: root.id,
        toolCallId,
        toolName: claim!.toolName,
        capability: claim!.capability,
        canonicalInput: claim!.input,
        output: { ok: true, title: "Dryer" },
      },
      context,
      Date.now,
    );
    const chunks = await drain(reattached!);
    expect(textOf(chunks)).toBe("Renamed.");
    expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
  } finally {
    await Promise.allSettled([first.close(), second.close()]);
    await dropSchemas([chatId]);
  }
});

type Opened = Pick<
  Awaited<ReturnType<typeof openConversation>>,
  "harness" | "root"
>;

/** The browser-answer tests' restart limit, which their takeovers outnumber. */
const takeoverLimit = 1;

/** The one browser call each browser-answer test issues. */
const answeredCallId = "call-1";

/** What the claim's holder sends with an outcome. */
type ClaimProof = Omit<BrowserCallResult, "output" | "metadata">;

/** A browser call's outcomes as the browser commits them: the call's status after it, and what a retry returns. */
const browserOutcomes = {
  finish: {
    status: "finished",
    retried: "settled",
    commit: (harness: Harness, proof: ClaimProof) =>
      finishBrowserCall(
        harness,
        { ...proof, output: { ok: true, title: "Dryer" } },
        context,
        Date.now,
      ),
  },
  fail: {
    status: "failed",
    retried: "failed",
    commit: (harness: Harness, proof: ClaimProof) =>
      failBrowserCall(
        harness,
        { ...proof, disposition: "failed" },
        context,
        Date.now,
      ),
  },
} as const;

type BrowserOutcome = keyof typeof browserOutcomes;

const answeredCall = async ({ harness, root }: Opened) =>
  (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
    answeredCallId
  ];

const answeredToolResults = async ({ root }: Opened) => {
  const { items } = await root.entries(
    { order: "ascending" },
    100,
    undefined,
    context,
  );
  return items.filter((entry) =>
    entry.model?.some(
      (message) =>
        message.role === "toolResult" && message.toolCallId === answeredCallId,
    ),
  );
};

/** Instances that take one conversation over in turn, each with the restart limit at `takeoverLimit`. */
const takeovers = () => {
  const instances: Instance[] = [];
  return {
    start: (responses: FauxResponseStep[] = []) => {
      const instance = startInstance(responses, {
        restartLimit: takeoverLimit,
      });
      instances.push(instance);
      return instance;
    },
    close: () =>
      Promise.allSettled(instances.map((instance) => instance.close())),
  };
};

/**
 * Issue the browser call, take the conversation over `takeoversWhileParked`
 * times while it is parked, then commit the browser's `outcome` from an
 * owner that dies right after: a Harness opened on the conversation's
 * storage, which runs no task, closed once the outcome is committed. The
 * call stays answered and its tool call open until the next owner opens it.
 */
const answerAfterWaiting = async (
  start: ReturnType<typeof takeovers>["start"],
  chatId: string,
  takeoversWhileParked: number,
  outcome: BrowserOutcome,
  beforeDeath: (harness: Harness) => Promise<void> = async () => {},
) => {
  // Each takeover finds the tool call parked on an unanswered browser, with no restart counted.
  const parkedOnBrowser = (instance: Instance) =>
    eventually(async () => {
      const opened = await openConversation(instance, chatId);
      const tool = parkedTool((await opened.harness.inspect(context)).tasks);
      if (tool === undefined) return undefined;
      expect(tool.record.restarts ?? 0).toBe(0);
      expect((await answeredCall(opened))?.status).toBe("pending");
      expect(instance.crashEndings).toEqual([]);
      return tool.record.id;
    });
  const first = start([
    fauxAssistantMessage(
      fauxToolCall(browserToolName, { title: "Dryer" }, { id: answeredCallId }),
      { stopReason: "toolUse" },
    ),
  ]);
  void drain(await send(first, chatId)).catch(() => {});
  let tool = await parkedOnBrowser(first);
  for (let takeover = 0; takeover < takeoversWhileParked; takeover++) {
    // Each takeover waits for the one before.
    // eslint-disable-next-line no-await-in-loop
    tool = await parkedOnBrowser(start());
  }

  const pool = new Pool({ ...poolConfig, max: 1 });
  const registry = createRegistry();
  registry.install(browserCallExtension);
  registry.install(hangExtension);
  const harness = await Harness.open(
    await postgresConversationStorage(pool)(chatId),
    { models: createModels(), registry },
    context,
  );
  try {
    const opened = {
      harness,
      root: (await harness.conversation(ROOT_CONVERSATION_ID, context))!,
    };
    const claim = await claimBrowserCall(
      harness,
      opened.root.id,
      answeredCallId,
      context,
      Date.now,
    );
    if (claim === undefined) throw new Error("The call was not claimable.");
    const proof: ClaimProof = {
      conversationId: opened.root.id,
      toolCallId: answeredCallId,
      toolName: claim.toolName,
      capability: claim.capability,
      canonicalInput: claim.input,
    };
    expect(await browserOutcomes[outcome].commit(harness, proof)).toBe(
      browserOutcomes[outcome].retried,
    );
    const call = await answeredCall(opened);
    expect(call?.status).toBe(browserOutcomes[outcome].status);
    expect(call?.task).toBe(tool);
    expect(await answeredToolResults(opened)).toEqual([]);
    await beforeDeath(harness);
  } finally {
    await harness.close(context);
    await pool.end();
  }
};

test.each([
  ["finish", 0],
  ["finish", 3],
  ["fail", 0],
  ["fail", 3],
] as const)(
  "a browser %s after %i takeovers while parked is delivered on reopen, not ended by the restart limit",
  async (outcome, takeoversWhileParked) => {
    const chatId = `restart-limit-answered-${randomUUID()}`;
    const { start, close } = takeovers();
    try {
      await answerAfterWaiting(start, chatId, takeoversWhileParked, outcome);

      // The next owner takes over after the answer: the woken tool has no restart counted.
      const newerStarted = Promise.withResolvers<void>();
      const answerNewer = Promise.withResolvers<void>();
      const replacement = start([
        fauxAssistantMessage("Renamed."),
        async () => {
          newerStarted.resolve();
          await answerNewer.promise;
          return fauxAssistantMessage("A newer answer.");
        },
      ]);
      const conversations = replacement.server.conversations;
      const acquire = conversations.acquire;
      const settled = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      // Hold only the opening reconnect after ownership/recovery, until the real
      // resumed run has committed its answer. No timing assumptions about the stub.
      vi.spyOn(conversations, "acquire").mockImplementationOnce(
        async (...args) => {
          try {
            const conversation = await acquire(...args);
            if (conversation !== undefined && "root" in conversation)
              await conversation.root.waitForIdle(context);
            settled.resolve();
            await release.promise;
            return conversation;
          } catch (error) {
            settled.reject(error);
            throw error;
          }
        },
      );
      const reconnect = replacement.transport.reconnectToStream({ chatId });
      await settled.promise;
      try {
        // Another reconnect to the now-idle owner gets no replay, even while
        // the original request is still in flight.
        expect(
          await replacement.transport.reconnectToStream({ chatId }),
        ).toBeNull();
        const newer = await send(replacement, chatId, "user-2");
        await newerStarted.promise;
        const followedNewer = await replacement.transport.reconnectToStream({
          chatId,
        });
        answerNewer.resolve();
        expect(textOf(await drain(followedNewer!))).toBe("A newer answer.");
        await drain(newer);
      } finally {
        answerNewer.resolve();
        release.resolve();
      }
      const stream = await reconnect;
      expect(stream).not.toBeNull();
      expect(replacement.crashEndings).toEqual([]);
      // No browser retry and no recovery pass: reopening delivers the committed answer.
      const recovered = await openConversation(replacement, chatId);
      const chunks = await drain(stream!);
      expect(textOf(chunks)).toBe("Renamed.");
      expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });
      expect(await answeredToolResults(recovered)).toHaveLength(1);
    } finally {
      await close();
      await dropSchemas([chatId]);
    }
  },
);
