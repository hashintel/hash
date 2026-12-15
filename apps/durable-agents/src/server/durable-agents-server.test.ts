import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import {
  fauxProvider,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import {
  createRegistry,
  defineDoc,
  defineExtension,
  defineTool,
  type Extension,
  LiveDoc,
  MemoryStorage,
  type Report,
  section,
} from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import {
  type ChatTransport,
  DefaultChatTransport,
  readUIMessageStream,
  type UIMessage,
  type UIMessageChunk,
} from "ai";
import { Hono } from "hono";
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest";

import {
  brunchRoutes,
  petrinautContextualUserMessageBody,
  versionLoadSectionText,
} from "@hashintel/brunch-agent";
import { sseHeartbeatComment } from "@hashintel/brunch-agent/server";

import { revisionOf } from "../../test/document-revision";
import { holdTool, textOf } from "../../test/platform/support";
import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../../test/scripted-model";
import {
  versionLoadSectionExtension,
  versionLoadSectionKey,
} from "../agent/hash-agent/version-load-section";
import {
  browserCallExtension,
  BrowserCallsDoc,
  browserToolName,
  claimBrowserCall,
  claimLeaseMs,
  finishBrowserCall,
} from "../browser-call/browser-call";
import { createBrowserCallRouter } from "../browser-call/browser-call-router";
import { handEditWrite } from "../browser-call/hand-edit";
import { VersionLoadsDoc } from "../shared/version-loads-doc";
import {
  createDurableAgentsServer,
  type DurableAgentsServerLimits,
  type DurableAgentsServerOptions,
} from "./durable-agents-server";
import { chatRequestId } from "./durable-agents-server/shared/input-entry";
import { brunchUserInput } from "./durable-agents-server/user-input";
import { browserCallsPrefix } from "./start-durable-agents-server";
import { serveNode } from "./start-durable-agents-server/serve-node";

import type { OwnedStorage } from "./conversation-storage";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";

const context = BACKGROUND_CONTEXT;
const origin = "http://durable.test";
const chatId = "chat-1";
const toolCallId = "call-1";
const title = "Laundry line";
const browserOutput = { ok: true, title };
const answer = "I set the net's title to Laundry line, as you asked.";

const servers: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

/** Every conversation in memory: one process, which always owns what it opened. */
const memoryConversations = () => {
  const stores = new Map<string, OwnedStorage>();
  return {
    openStorage: async (
      conversationId: string,
      { readOnly = false }: { readonly readOnly?: boolean } = {},
    ): Promise<OwnedStorage> => {
      const storage =
        stores.get(conversationId) ??
        Object.assign(new MemoryStorage(), { isOwner: async () => true });
      stores.set(conversationId, storage);
      // A read-only open shares the store, and its Harness's close leaves it open.
      return readOnly
        ? Object.assign(Object.create(storage) as OwnedStorage, {
            isOwner: async () => false,
            close: async () => {},
          })
        : storage;
    },
    storageExists: async (conversationId: string) => stores.has(conversationId),
    stores,
  };
};

/** The model calls `setNetTitle`, then answers. */
const browserToolTurn = (): FauxResponseStep[] => [
  fauxAssistantMessage(
    fauxToolCall(browserToolName, { title }, { id: toolCallId }),
    { stopReason: "toolUse" },
  ),
  fauxAssistantMessage(answer),
];

type ChatOptions = {
  readonly responses?: FauxResponseStep[];
  readonly limits?: Partial<DurableAgentsServerLimits>;
  /** Installed beside the browser-call extension. */
  readonly extensions?: readonly Extension[];
  readonly onReport?: DurableAgentsServerOptions["onReport"];
  readonly admitNewConversation?: DurableAgentsServerOptions["admitNewConversation"];
  readonly admitChat?: DurableAgentsServerOptions["admitChat"];
  readonly admitConversation?: DurableAgentsServerOptions["admitConversation"];
  readonly sseHeartbeatMs?: number;
  readonly onRequestError?: DurableAgentsServerOptions["onRequestError"];
  readonly onStopError?: DurableAgentsServerOptions["onStopError"];
};

/**
 * A server whose model calls `setNetTitle`, then answers, streamed slowly
 * enough to show partials, and AI SDK's own client, calling it in-process.
 */
const openChat = ({
  responses = browserToolTurn(),
  limits,
  extensions = [],
  onReport,
  admitNewConversation,
  admitChat,
  admitConversation,
  sseHeartbeatMs,
  onRequestError,
  onStopError,
}: ChatOptions = {}) => {
  const faux = fauxProvider({
    tokensPerSecond: 300,
    tokenSize: { min: 3, max: 5 },
  });
  faux.setResponses(responses);
  const models = createModels();
  models.setProvider(faux.provider);
  const storage = memoryConversations();
  const server = createDurableAgentsServer({
    now: Date.now,
    openStorage: storage.openStorage,
    storageExists: storage.storageExists,
    createRegistry: () => {
      const registry = createRegistry();
      registry.install(browserCallExtension);
      for (const extension of extensions) registry.install(extension);
      return registry;
    },
    models,
    agent: {
      model: { provider: faux.provider.id, modelId: faux.getModel().id },
    },
    settings: { progress: { partialIntervalMs: 5, outputIntervalMs: 5 } },
    clientToolNames: new Set([browserToolName]),
    limits,
    onReport,
    admitNewConversation,
    admitChat,
    admitConversation,
    sseHeartbeatMs,
    onRequestError,
    onStopError,
    context,
  });
  servers.push(server);
  const transport = new DefaultChatTransport<UIMessage>({
    api: `${origin}/chat`,
    fetch: async (input, init) =>
      server.app.request(
        input instanceof Request ? input : String(input),
        init,
      ),
  });
  return { server, transport, faux, storage };
};

const userMessage: UIMessage = {
  id: "user-1",
  role: "user",
  parts: [{ type: "text", text: "Call the net Laundry line." }],
};

const send = (
  transport: ChatTransport<UIMessage>,
  { id = chatId, message = userMessage } = {},
) =>
  transport.sendMessages({
    trigger: "submit-message",
    chatId: id,
    messageId: undefined,
    messages: [message],
    abortSignal: undefined,
  });

/** Read a chunk stream, keeping every chunk read. */
const recorder = (stream: ReadableStream<UIMessageChunk>) => {
  const chunks: UIMessageChunk[] = [];
  const reader = stream.getReader();
  const until = async (predicate: (chunk: UIMessageChunk) => boolean) => {
    for (;;) {
      // Each read depends on the one before.
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) return undefined;
      chunks.push(value);
      if (predicate(value)) return value;
    }
  };
  return {
    chunks,
    until,
    drain: () => until(() => false),
    cancel: () => reader.cancel(),
  };
};

/** The conversation, which the test knows exists. */
const openConversation = async (
  server: ReturnType<typeof openChat>["server"],
  id = chatId,
) => {
  const conversation = await server.conversations.acquire(id);
  if (conversation === undefined) throw new Error(`No conversation ${id}.`);
  return conversation;
};

/**
 * Claim the call as the panel does after `onToolCall`, retrying until it is
 * issued. With `leaseLeftMs`, the claim is taken as if a lease ago, so its
 * lease ends that long from now: 0 for a tab that died at once.
 */
const claimAsBrowser = async (
  server: ReturnType<typeof openChat>["server"],
  {
    callId = toolCallId,
    leaseLeftMs,
  }: { callId?: string; leaseLeftMs?: number } = {},
) => {
  const claimedAt =
    leaseLeftMs === undefined
      ? Date.now
      : () => Date.now() - claimLeaseMs + leaseLeftMs;
  for (;;) {
    // The tool task issues the call after the assistant entry commits; Brunch's panel retries its 404 too.
    // eslint-disable-next-line no-await-in-loop
    const { harness, root } = await openConversation(server);
    // eslint-disable-next-line no-await-in-loop
    const claim = await claimBrowserCall(
      harness,
      root.id,
      callId,
      context,
      claimedAt,
    );
    if (claim !== undefined) return { harness, root, claim };
    // eslint-disable-next-line no-await-in-loop
    await sleep(5);
  }
};

/** What the panel's in-band browser call does after `onToolCall`, by direct host calls. */
const actAsBrowser = async (server: ReturnType<typeof openChat>["server"]) => {
  const { harness, root, claim } = await claimAsBrowser(server);
  return finishBrowserCall(
    harness,
    {
      conversationId: root.id,
      toolCallId,
      toolName: claim.toolName,
      capability: claim.capability,
      canonicalInput: claim.input,
      output: browserOutput,
    },
    context,
    Date.now,
  );
};

/** Consecutive text deltas folded, so the sequence does not depend on stream timing. */
const chunkTypes = (chunks: readonly UIMessageChunk[]) =>
  chunks
    .map(({ type }) => type)
    .filter(
      (type, index, types) =>
        type !== "text-delta" || types[index - 1] !== "text-delta",
    );

/**
 * `createFlueUiStream`'s chunks for the same logical turn: `message-started`
 * opens the message and a step; a client tool's `tool-input` is
 * `tool-input-available` without `providerExecuted`; `message-completed` ends
 * the step; the tool's `tool-output` is `tool-output-available` with
 * `providerExecuted: true`; the answer's `message-started` opens a step whose
 * `message-delta`s are one text part, ended with the step; `submission-settled`
 * `completed` is `finish` with `finishReason: "stop"`.
 */
const flueTurnChunkTypes = [
  "start",
  "start-step",
  "tool-input-available",
  "finish-step",
  "tool-output-available",
  "start-step",
  "text-start",
  "text-delta",
  "text-end",
  "finish-step",
  "finish",
];

/** The message AI SDK's own reducer builds from `chunks`, continuing `from` when given. */
const reduce = async (chunks: readonly UIMessageChunk[], from?: UIMessage) => {
  let message: UIMessage | undefined;
  const stream = new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  for await (const next of readUIMessageStream({
    message: from,
    stream,
    terminateOnError: true,
  })) {
    message = next;
  }
  return message;
};

const startMessageId = (chunks: readonly UIMessageChunk[]) => {
  const start = chunks.find(({ type }) => type === "start");
  return start?.type === "start" ? start.messageId : undefined;
};

const expectFlueTurn = async (chunks: readonly UIMessageChunk[]) => {
  expect(chunkTypes(chunks)).toEqual(flueTurnChunkTypes);
  expect(startMessageId(chunks)).toMatch(/^durable:\d+$/);
  expect(Object.keys(chunks[0] ?? {}).toSorted()).toEqual([
    "messageId",
    "type",
  ]);
  expect(chunks.find(({ type }) => type === "tool-input-available")).toEqual({
    type: "tool-input-available",
    toolCallId,
    toolName: browserToolName,
    input: { title },
  });
  expect(chunks.find(({ type }) => type === "tool-output-available")).toEqual({
    type: "tool-output-available",
    toolCallId,
    output: browserOutput,
    providerExecuted: true,
  });
  const text = chunks.flatMap((chunk) =>
    chunk.type === "text-delta" ? [chunk.delta] : [],
  );
  expect(text.join("")).toBe(answer);
  expect(chunks.at(-1)).toEqual({ type: "finish", finishReason: "stop" });

  // The parts the panel reads, as the AI SDK's own reducer builds them.
  const message = await reduce(chunks);
  expect(message?.id).toBe(startMessageId(chunks));
  expect(message?.parts).toEqual([
    { type: "step-start" },
    {
      type: `tool-${browserToolName}`,
      toolCallId,
      state: "output-available",
      input: { title },
      output: browserOutput,
      providerExecuted: true,
    },
    { type: "step-start" },
    { type: "text", text: answer, state: "done" },
  ]);
  return text;
};

test("the server speaks AI SDK's UI message stream protocol", async () => {
  const { server } = openChat();
  const response = await server.app.request(`${origin}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: chatId,
      messages: [userMessage],
      trigger: "submit-message",
    }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const reader: ReadableStreamDefaultReader<Uint8Array> =
    response.body!.getReader();
  const { value } = await reader.read();
  expect(new TextDecoder().decode(value)).toMatch(
    /^data: \{"type":"start","messageId":"durable:\d+"\}\n\n/,
  );
  await reader.cancel();

  // The turn waits on its browser call, so a reconnect follows it.
  const reconnect = await server.app.request(`${origin}/chat/${chatId}/stream`);
  expect(reconnect.status).toBe(200);
  expect(reconnect.headers.get("cache-control")).toBe("no-store");
  await reconnect.body?.cancel();

  const regenerate = await server.app.request(`${origin}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: chatId,
      messages: [userMessage],
      trigger: "regenerate-message",
      messageId: "assistant-1",
    }),
  });
  expect(regenerate.status).toBe(400);
});

test("a browser-tool turn yields Flue's chunks and parts", async () => {
  const { server, transport } = openChat();
  const stream = recorder(await send(transport));

  // The panel's `onToolCall` fires on this chunk.
  await stream.until(({ type }) => type === "tool-input-available");
  expect(await actAsBrowser(server)).toBe("settled");
  await stream.drain();

  const deltas = await expectFlueTurn(stream.chunks);
  // Streamed from `pi.live.generation`, not only the committed answer.
  expect(deltas.length).toBeGreaterThan(1);
});

test("a reconnect mid-call starts from the committed view and completes the turn", async () => {
  const { server, transport } = openChat();
  const first = recorder(await send(transport));
  await first.until(({ type }) => type === "tool-input-available");
  const heldAtReconnect = await reduce(first.chunks);

  const reattached = await transport.reconnectToStream({ chatId });
  expect(reattached).not.toBeNull();
  const second = recorder(reattached!);
  await second.until(({ type }) => type === "tool-input-available");
  // The committed view alone shows the pending call.
  expect(chunkTypes(second.chunks)).toEqual([
    "start",
    "start-step",
    "tool-input-available",
  ]);

  await actAsBrowser(server);
  await Promise.all([first.drain(), second.drain()]);

  // Same message, same parts, none twice.
  await expectFlueTurn(first.chunks);
  await expectFlueTurn(second.chunks);
  expect(startMessageId(second.chunks)).toBe(startMessageId(first.chunks));

  // Idle: nothing to reattach to.
  expect(await transport.reconnectToStream({ chatId })).toBeNull();

  // The reconnect replays the running answer from its start, so a client
  // resumes from history that ends at the running input. One that keeps the
  // partial assistant message it held, which the AI SDK continues, gets every
  // replayed part again.
  const continued = await reduce(second.chunks, heldAtReconnect);
  expect(continued?.parts.map(({ type }) => type)).toEqual([
    "step-start",
    `tool-${browserToolName}`,
    "step-start",
    `tool-${browserToolName}`,
    "step-start",
    "text",
  ]);
});

test("stop while a browser call is pending ends the stream with an abort", async () => {
  const { server, transport } = openChat();
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");

  const stopped = await server.app.request(`${origin}/chat/${chatId}/abort`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(stopped.status).toBe(204);
  await stream.drain();

  expect(chunkTypes(stream.chunks)).toEqual([
    "start",
    "start-step",
    "tool-input-available",
    "finish-step",
    "tool-output-error",
    "abort",
  ]);
  expect(stream.chunks.at(-1)).toEqual({
    type: "abort",
    reason: "The chat turn aborted.",
  });
  // The error text is the entry's diagnostics, not the model-facing block.
  expect(
    stream.chunks.find(({ type }) => type === "tool-output-error"),
  ).toEqual({
    type: "tool-output-error",
    toolCallId,
    errorText: "Tool setNetTitle was aborted",
    providerExecuted: true,
  });
  const message = await reduce(stream.chunks);
  expect(
    message?.parts.find((part) => part.type === `tool-${browserToolName}`),
  ).toMatchObject({ toolCallId, state: "output-error" });
});

describe("a stop answers once it is durable, not once the work unwinds", () => {
  /** A turn held in a tool that ignores its abort signal, and a message queued behind it. */
  const heldTurn = async (options: ChatOptions = {}) => {
    const hold = holdTool();
    // A failed assertion must not leave the tool holding the server's close.
    onTestFinished(() => hold.release());
    const chat = openChat({
      responses: [
        fauxAssistantMessage(
          fauxToolCall(hold.tool.name, {}, { id: "hold-1" }),
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("Answered after the stop."),
      ],
      extensions: [defineExtension({ name: "probe.hold", tools: [hold.tool] })],
      ...options,
    });
    const running = recorder(await send(chat.transport));
    await hold.started;
    const queued = recorder(
      await send(chat.transport, {
        message: {
          id: "user-2",
          role: "user",
          parts: [{ type: "text", text: "Queued behind it." }],
        },
      }),
    );
    /** The stop's status, or `"pending"` if it has not answered within a second. */
    const stop = async () => {
      const answered = (async () =>
        (
          await chat.server.app.request(`${origin}/chat/${chatId}/abort`, {
            method: "POST",
            headers: { "content-type": "application/json" },
          })
        ).status)();
      return Promise.race([
        answered,
        sleep(1000).then(() => "pending" as const),
      ]);
    };
    return { ...chat, hold, running, queued, stop };
  };

  const history = async (server: ReturnType<typeof openChat>["server"]) =>
    (await (
      await server.app.request(`${origin}/chat/${chatId}/messages`)
    ).json()) as UIMessage[];

  test("the stop answers while the tool still runs; the queued message is already withdrawn, and the turn shows stopped once it unwinds", async () => {
    const { server, transport, faux, hold, running, queued, stop } =
      await heldTurn();

    expect(await stop()).toBe(204);
    // Durable before the run unwinds: a reload already sees the queued message withdrawn by the stop.
    expect(
      (await history(server)).find(({ id }) => id === "user-2")?.metadata,
    ).toEqual({ withdrawn: "stopped" });

    hold.release();
    await Promise.all([running.drain(), queued.drain()]);
    expect(running.chunks.at(-1)?.type).toBe("abort");
    expect(
      (await server.app.request(`${origin}/chat/${chatId}/stream`)).status,
    ).toBe(204);
    expect(
      (await history(server))
        .filter(({ role }) => role === "assistant")
        .map(({ metadata }) => metadata),
    ).toEqual([{ stopped: true }]);

    // The next message runs as usual.
    const after = recorder(
      await send(transport, {
        message: {
          id: "user-3",
          role: "user",
          parts: [{ type: "text", text: "Go on." }],
        },
      }),
    );
    await after.drain();
    expect(after.chunks.at(-1)).toEqual({
      type: "finish",
      finishReason: "stop",
    });
    expect(faux.state.callCount).toBe(2);
  });

  test("the server closes cleanly while a stopped turn still unwinds", async () => {
    const stopErrors: unknown[] = [];
    const { server, hold, running, queued, stop } = await heldTurn({
      onStopError: (_conversationId, error) => stopErrors.push(error),
    });
    expect(await stop()).toBe(204);
    servers.splice(servers.indexOf(server), 1);
    const closed = server.close();
    // Close joins the run, which waits on the tool.
    await sleep(20);
    hold.release();
    await closed;
    await Promise.allSettled([running.drain(), queued.drain()]);
    expect(stopErrors).toEqual([]);
  });
});

test("re-sending a user message follows its first run instead of starting another", async () => {
  const { server, transport, faux } = openChat();
  const first = recorder(await send(transport));
  await first.until(({ type }) => type === "tool-input-available");
  // A retry of the same request while the first is running.
  const again = recorder(await send(transport));

  await actAsBrowser(server);
  await Promise.all([first.drain(), again.drain()]);
  await expectFlueTurn(first.chunks);
  await expectFlueTurn(again.chunks);
  expect(startMessageId(again.chunks)).toBe(startMessageId(first.chunks));

  // And once it has answered: the same answer again, no new run.
  const late = recorder(await send(transport));
  await late.drain();
  await expectFlueTurn(late.chunks);
  expect(startMessageId(late.chunks)).toBe(startMessageId(first.chunks));

  expect(faux.state.callCount).toBe(2);
  const { root } = await openConversation(server);
  const entries = await root.entries(
    { order: "ascending" },
    100,
    undefined,
    context,
  );
  expect(
    entries.items.filter((entry) => entry.model?.[0]?.role === "user"),
  ).toHaveLength(1);
  expect(
    entries.items.filter(({ kind }) => kind === "brunch.user"),
  ).toHaveLength(1);
});

/** The model's user messages, by what they read, in each request it was sent. */
const userTexts = (requests: readonly Message[][]) =>
  requests.map((messages) =>
    messages.flatMap((message) =>
      message.role !== "user"
        ? []
        : typeof message.content === "string"
          ? [message.content]
          : [
              message.content
                .flatMap((part) => (part.type === "text" ? [part.text] : []))
                .join(""),
            ],
    ),
  );

/** `count` answers, each recording the messages of the request it answers. */
const recordedAnswers = (count: number) => {
  const requests: Message[][] = [];
  const responses = Array.from(
    { length: count },
    (_, index): FauxResponseStep =>
      (requestContext) => {
        requests.push(structuredClone(requestContext.messages));
        return fauxAssistantMessage(`Answer ${index + 1}.`);
      },
  );
  return { requests, responses };
};

const userText = "Add a dryer.";
const diagnosticsContext = "Net check: 2 warnings.";
const submissionContext = { interviewBudget: { questions: 3 } };

/** What the panel sends today, by its envelope. */
const panelBodies = {
  ordinary: userText,
  "v1 diagnostics": petrinautContextualUserMessageBody({
    userText,
    diagnosticsContext,
  }),
  "v2 context": petrinautContextualUserMessageBody({
    userText,
    diagnosticsContext: "",
    submissionContext,
  }),
  "v2 context and diagnostics": petrinautContextualUserMessageBody({
    userText,
    diagnosticsContext,
    submissionContext,
  }),
  malformed: `petrinaut-contextual-user-message:v2\n{not json`,
};

/**
 * What the model reads of each body: the user's words without submission
 * context, as Brunch's model-only projection gave them, pinned as text.
 */
const modelReads: Record<keyof typeof panelBodies, string> = {
  ordinary: "Add a dryer.",
  "v1 diagnostics":
    'petrinaut-contextual-user-message:v1\n{"userText":"Add a dryer.","diagnosticsContext":"Net check: 2 warnings."}',
  "v2 context": "Add a dryer.",
  "v2 context and diagnostics":
    'petrinaut-contextual-user-message:v1\n{"userText":"Add a dryer.","diagnosticsContext":"Net check: 2 warnings."}',
  malformed: "petrinaut-contextual-user-message:v2\n{not json",
};

describe("POST /chat admits a brunch.user input", () => {
  test.each(Object.keys(panelBodies) as (keyof typeof panelBodies)[])(
    "%s: the model reads the user's words without submission context; the entry keeps the parse",
    async (kind) => {
      const body = panelBodies[kind];
      const { requests, responses } = recordedAnswers(1);
      const { server, transport } = openChat({ responses });
      const message: UIMessage = {
        id: "user-1",
        role: "user",
        // Split as a client may; the server joins text parts.
        parts: [
          { type: "text", text: body.slice(0, 7) },
          { type: "text", text: body.slice(7) },
        ],
      };
      const stream = recorder(await send(transport, { message }));
      await stream.drain();
      expect(stream.chunks.at(-1)).toEqual({
        type: "finish",
        finishReason: "stop",
      });

      const expected = modelReads[kind];
      expect(userTexts(requests)).toEqual([[expected]]);
      const { root } = await openConversation(server);
      const entries = await root.entries(
        { order: "ascending" },
        100,
        undefined,
        context,
      );
      const input = entries.items.find(
        ({ kind: entryKind }) => entryKind === "brunch.user",
      );
      expect(input).toMatchObject({
        kind: "brunch.user",
        data: brunchUserInput(body).entry.data,
        model: [{ role: "user", content: expected }],
      });
    },
  );

  test("a retry with the message id, even after a newer message, finds the first entry unchanged", async () => {
    const { requests, responses } = recordedAnswers(2);
    const { server, transport } = openChat({ responses });
    const first: UIMessage = {
      id: "user-1",
      role: "user",
      parts: [{ type: "text", text: panelBodies["v2 context"] }],
    };
    const firstStream = recorder(await send(transport, { message: first }));
    await firstStream.drain();
    await recorder(
      await send(transport, {
        message: {
          id: "user-2",
          role: "user",
          parts: [{ type: "text", text: "And a washer." }],
        },
      }),
    ).drain();
    // A late retry of the first message, its body since changed.
    const late = recorder(
      await send(transport, {
        message: {
          ...first,
          parts: [{ type: "text", text: "Something else." }],
        },
      }),
    );
    await late.drain();

    expect(startMessageId(late.chunks)).toBe(
      startMessageId(firstStream.chunks),
    );
    expect(requests).toHaveLength(2);
    const { harness, root } = await openConversation(server);
    // The client's message id is still `durable:<input entry ID>` of the first admission.
    const firstSubmission = await harness.commit(
      async (tx) => tx.submissionByRequest(root.id, chatRequestId("user-1")),
      context,
    );
    expect(startMessageId(late.chunks)).toBe(
      `durable:${firstSubmission?.entry}`,
    );
    const entries = await root.entries(
      { order: "ascending" },
      100,
      undefined,
      context,
    );
    expect(
      entries.items
        .filter(({ kind }) => kind === "brunch.user")
        .map(({ data }) => data),
    ).toEqual([
      { body: "contextual", userText, submissionContext, requestId: "user-1" },
      { body: "ordinary", userText: "And a washer.", requestId: "user-2" },
    ]);
  });

  test("a pi.user input carrying the panel's envelope is kept, and reaches the model as stored", async () => {
    const ask = async () => {
      const { requests, responses } = recordedAnswers(2);
      const { server, transport } = openChat({ responses });
      // An input admitted otherwise than by `POST /chat`, carrying the panel's body as plain text.
      const conversation = await server.conversations.create(chatId);
      const old = await conversation.root.submit(
        {
          type: "input",
          content: panelBodies["v2 context"],
          requestId: "user-old",
        },
        context,
      );
      await old.wait(context);
      await recorder(await send(transport)).drain();
      const { root } = await openConversation(server);
      const entries = await root.entries(
        { order: "ascending" },
        100,
        undefined,
        context,
      );
      return {
        texts: userTexts(requests).at(-1),
        kinds: entries.items
          .filter(({ kind }) => kind.endsWith(".user"))
          .map(({ kind }) => kind),
      };
    };
    const newText =
      userMessage.parts[0]?.type === "text" ? userMessage.parts[0].text : "";
    expect(await ask()).toEqual({
      texts: [panelBodies["v2 context"], newText],
      kinds: ["pi.user", "brunch.user"],
    });
  });
});

describe("POST /chat admits Ledger comments", () => {
  test("a body of comments is a brunch.ledger-comments input the model reads as Flue's signal", async () => {
    const { requests, responses } = recordedAnswers(1);
    const { server, transport } = openChat({ responses });
    const comments = [
      { id: "n1", records: ["e1"], text: "People, not a place." },
    ];
    const text = JSON.stringify({ comments });
    await recorder(
      await send(transport, {
        message: {
          id: "user-1",
          role: "user",
          parts: [{ type: "text", text }],
        },
      }),
    ).drain();

    const expected = brunchUserInput(text).content;
    expect(expected).toMatch(/^<brunch\.ledger-comments /);
    expect(userTexts(requests)).toEqual([[expected]]);
    const { root } = await openConversation(server);
    const entries = await root.entries(
      { order: "ascending" },
      100,
      undefined,
      context,
    );
    expect(
      entries.items.filter(({ model }) => model?.[0]?.role === "user"),
    ).toMatchObject([
      {
        kind: "brunch.ledger-comments",
        data: { comments },
        model: [{ role: "user", content: expected }],
      },
    ]);
  });
});

describe("POST /chat records a version load for the version_load section", () => {
  const load1 = { id: "version-1", decisionTime: "2026-11-12T09:30:00.000Z" };
  const load2 = { id: "version-2", decisionTime: "2026-11-12T10:45:00.000Z" };
  const loadMessage = (
    id: string,
    words: string,
    versionLoad: typeof load1,
  ): UIMessage => ({
    id,
    role: "user",
    parts: [
      {
        type: "text",
        text: petrinautContextualUserMessageBody({
          userText: words,
          diagnosticsContext: "",
          submissionContext: { versionLoad },
        }),
      },
    ],
  });

  const section = (load: typeof load1) =>
    `<${versionLoadSectionKey}>\n${versionLoadSectionText(load)}\n</${versionLoadSectionKey}>`;

  /** Each request's messages by shape, a `version_load` delta by the load it states. */
  const withLoads = (requests: readonly Message[][]) =>
    requests.map((messages) =>
      messages.flatMap((message) => {
        if (message.role === "user") return [`user:${textOf(message)}`];
        if (message.role !== "system") return [];
        const value = message.sections?.[versionLoadSectionKey];
        if (value === section(load1)) return ["version_load:1"];
        if (value === section(load2)) return ["version_load:2"];
        return value === undefined ? [] : [`version_load:${String(value)}`];
      }),
    );

  test("the first input with a load shows the section once, the next with it nothing, a new load one delta; the content stays the user's; a late retry writes nothing", async () => {
    const { requests, responses } = recordedAnswers(3);
    const { server, transport } = openChat({
      responses,
      extensions: [versionLoadSectionExtension],
    });
    const first = loadMessage("user-1", "Add a dryer.", load1);
    const firstStream = recorder(await send(transport, { message: first }));
    await firstStream.drain();
    await recorder(
      await send(transport, {
        message: loadMessage("user-2", "And a washer.", load1),
      }),
    ).drain();
    await recorder(
      await send(transport, {
        message: loadMessage("user-3", "Now a press.", load2),
      }),
    ).drain();

    // Pi moves the conversation's first system message to the front; a later delta follows its input. The second request adds none.
    expect(withLoads(requests)).toEqual([
      ["version_load:1", "user:Add a dryer."],
      ["version_load:1", "user:Add a dryer.", "user:And a washer."],
      [
        "version_load:1",
        "user:Add a dryer.",
        "user:And a washer.",
        "user:Now a press.",
        "version_load:2",
      ],
    ]);
    const { harness, root } = await openConversation(server);
    const submissions = await Promise.all(
      ["user-1", "user-3"].map((requestId) =>
        root.commit(
          (tx) => tx.submissionByRequest(root.id, chatRequestId(requestId)),
          context,
        ),
      ),
    );
    const recorded = [
      { ...load1, submission: submissions[0]?.id },
      { ...load2, submission: submissions[1]?.id },
    ];
    expect(await harness.snapshot(VersionLoadsDoc, root.id, context)).toEqual({
      loads: recorded,
    });

    // A late retry of the first message, after the newer load: its first submission, and no write.
    const late = recorder(await send(transport, { message: first }));
    await late.drain();
    expect(startMessageId(late.chunks)).toBe(
      startMessageId(firstStream.chunks),
    );
    expect(requests).toHaveLength(3);
    expect(await harness.snapshot(VersionLoadsDoc, root.id, context)).toEqual({
      loads: recorded,
    });
    const entries = await root.entries(
      { order: "ascending" },
      100,
      undefined,
      context,
    );
    const inputs = entries.items.filter(({ kind }) => kind === "brunch.user");
    expect(inputs.map(({ data }) => data)).toEqual([
      {
        body: "contextual",
        userText: "Add a dryer.",
        submissionContext: { versionLoad: load1 },
        requestId: "user-1",
      },
      {
        body: "contextual",
        userText: "And a washer.",
        submissionContext: { versionLoad: load1 },
        requestId: "user-2",
      },
      {
        body: "contextual",
        userText: "Now a press.",
        submissionContext: { versionLoad: load2 },
        requestId: "user-3",
      },
    ]);
  });

  test("a load whose id is longer than 256 characters is admitted as no load, and records nothing", async () => {
    const { server, transport } = openChat({
      responses: [fauxAssistantMessage("Answered.")],
    });
    await recorder(
      await send(transport, {
        message: loadMessage("user-1", "Add a dryer.", {
          ...load1,
          id: "l".repeat(257),
        }),
      }),
    ).drain();
    const { harness, root } = await openConversation(server);
    expect(
      (await harness.snapshot(VersionLoadsDoc, root.id, context))?.loads ?? [],
    ).toEqual([]);
    const entries = await root.entries(
      { order: "ascending" },
      100,
      undefined,
      context,
    );
    expect(
      entries.items
        .filter(({ kind }) => kind === "brunch.user")
        .map(({ data }) => data),
    ).toEqual([
      {
        body: "contextual",
        userText: "Add a dryer.",
        submissionContext: {},
        requestId: "user-1",
      },
    ]);
  });

  test("a load admitted while another run is busy shows in its own run, not in the busy run's next request", async () => {
    const hold = holdTool();
    const requests: Message[][] = [];
    const recorded =
      (message: AssistantMessage): FauxResponseStep =>
      (requestContext) => {
        requests.push(structuredClone(requestContext.messages));
        return message;
      };
    const { transport } = openChat({
      responses: [
        recorded(
          fauxAssistantMessage(
            fauxToolCall(hold.tool.name, {}, { id: "hold-1" }),
            { stopReason: "toolUse" },
          ),
        ),
        recorded(fauxAssistantMessage("Held.")),
        recorded(fauxAssistantMessage("Pressed.")),
      ],
      extensions: [
        versionLoadSectionExtension,
        defineExtension({ name: "probe.hold", tools: [hold.tool] }),
      ],
    });
    const busy = recorder(
      await send(transport, {
        message: loadMessage("user-1", "Add a dryer.", load1),
      }),
    );
    await hold.started;
    // Queued behind the held run: its load commits now, before that run's next request.
    const followUp = recorder(
      await send(transport, {
        message: loadMessage("user-2", "Now a press.", load2),
      }),
    );
    hold.release();
    await Promise.all([busy.drain(), followUp.drain()]);

    expect(withLoads(requests)).toEqual([
      ["version_load:1", "user:Add a dryer."],
      ["version_load:1", "user:Add a dryer."],
      [
        "version_load:1",
        "user:Add a dryer.",
        "user:Now a press.",
        "version_load:2",
      ],
    ]);
  });
});

describe("SSE heartbeats", () => {
  /**
   * A turn that waits on a held tool for `waitMs`: its chunks as AI SDK's
   * transport reads them, the raw text of its `POST /chat` stream, and the
   * raw text of a reconnect made while it waits.
   */
  const heldTurn = async (sseHeartbeatMs: number, waitMs: number) => {
    const hold = holdTool();
    const { server } = openChat({
      responses: [
        fauxAssistantMessage(
          fauxToolCall(hold.tool.name, {}, { id: "hold-1" }),
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage("Held."),
      ],
      extensions: [defineExtension({ name: "probe.hold", tools: [hold.tool] })],
      sseHeartbeatMs,
    });
    let posted: Promise<string> = Promise.resolve("");
    const transport = new DefaultChatTransport<UIMessage>({
      api: `${origin}/chat`,
      fetch: async (input, init) => {
        const response = await server.app.request(
          input instanceof Request ? input : String(input),
          init,
        );
        const [forTransport, forTest] = response.body!.tee();
        posted = new Response(forTest).text();
        return new Response(forTransport, {
          status: response.status,
          headers: response.headers,
        });
      },
    });
    const turn = recorder(await send(transport));
    await hold.started;
    const reconnect = (async () =>
      (await server.app.request(`${origin}/chat/${chatId}/stream`)).text())();
    await sleep(waitMs);
    hold.release();
    await turn.drain();
    return {
      chunks: turn.chunks,
      posted: await posted,
      reconnected: await reconnect,
    };
  };

  test("a waiting turn's streams carry comment heartbeats, which AI SDK's transport reads past", async () => {
    const quiet = await heldTurn(60_000, 60);
    const beating = await heldTurn(5, 60);
    for (const text of [quiet.posted, quiet.reconnected])
      expect(text).not.toContain(sseHeartbeatComment);
    for (const text of [beating.posted, beating.reconnected])
      expect(text).toContain(sseHeartbeatComment);
    expect(beating.chunks).toEqual(quiet.chunks);
    expect(beating.chunks.at(-1)).toEqual({
      type: "finish",
      finishReason: "stop",
    });
  });
});

describe("POST /chat reads only the last message's id, role and text parts", () => {
  const post = (
    server: ReturnType<typeof createDurableAgentsServer>,
    messages: readonly unknown[],
  ) =>
    server.app.request(`${origin}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: chatId, trigger: "submit-message", messages }),
    });

  test.each([
    ["without parts", { id: "user-1", role: "user" }],
    ["whose parts are not a list", { id: "user-1", role: "user", parts: "Hi" }],
    [
      "without a string id",
      { role: "user", parts: [{ type: "text", text: "Hi" }] },
    ],
  ])(
    "a last user message %s is a 400, before any storage lookup or model call",
    async (_, message) => {
      const { models, model, state } = scriptedModel([]);
      const storage = memoryConversations();
      const storageExists = vi.fn<typeof storage.storageExists>(
        storage.storageExists,
      );
      const openStorage = vi.fn<typeof storage.openStorage>(
        storage.openStorage,
      );
      const server = createDurableAgentsServer({
        now: Date.now,
        storageExists,
        openStorage,
        createRegistry,
        models,
        agent: { model },
        clientToolNames: new Set<string>(),
        context,
      });
      servers.push(server);

      const response = await post(server, [message]);
      expect(response.status).toBe(400);
      expect(storageExists).not.toHaveBeenCalled();
      expect(openStorage).not.toHaveBeenCalled();
      expect(state.callCount).toBe(0);
    },
  );

  test.each<[string, unknown, number]>([
    ...[
      ["an id longer than 256 characters", "u".repeat(257)],
      ["an empty id", ""],
      ["a NUL in its id", "user\u00001"],
      ["a C1 control (NEL) in its id", "user\u00851"],
      ["a lone surrogate in its id", "user-\uD83D"],
    ].map(([name = "", id]): [string, unknown, number] => [
      name,
      { id, role: "user", parts: [{ type: "text", text: "Hi" }] },
      400,
    ]),
    [
      "text longer than 100,000 characters across its parts",
      {
        id: "user-1",
        role: "user",
        parts: [
          { type: "text", text: "x".repeat(60_000) },
          { type: "text", text: "x".repeat(40_001) },
        ],
      },
      413,
    ],
  ])(
    "a last user message with %s is refused, before any storage lookup or model call",
    async (_, message, status) => {
      const { models, model, state } = scriptedModel([]);
      const storage = memoryConversations();
      const storageExists = vi.fn<typeof storage.storageExists>(
        storage.storageExists,
      );
      const server = createDurableAgentsServer({
        now: Date.now,
        storageExists,
        openStorage: storage.openStorage,
        createRegistry,
        models,
        agent: { model },
        clientToolNames: new Set<string>(),
        context,
      });
      servers.push(server);

      const response = await post(server, [message]);
      expect(response.status).toBe(status);
      expect(storageExists).not.toHaveBeenCalled();
      expect(state.callCount).toBe(0);
    },
  );

  test("a last user message at the limits is admitted", async () => {
    const { requests, responses } = recordedAnswers(1);
    const { server } = openChat({ responses });
    const text = "x".repeat(100_000);
    const response = await post(server, [
      // 254 code units and an astral character, two more: at the cap.
      {
        id: `${"u".repeat(254)}😀`,
        role: "user",
        parts: [{ type: "text", text }],
      },
    ]);
    expect(response.status).toBe(200);
    await response.text();
    expect(userTexts(requests)).toEqual([[text]]);
  });

  test("earlier messages and the last message's other parts are not read: its text parts are the input", async () => {
    const { requests, responses } = recordedAnswers(1);
    const { server } = openChat({ responses });
    const response = await post(server, [
      null,
      { role: "assistant" },
      {
        id: "user-1",
        role: "user",
        parts: [
          null,
          "Hi",
          { type: "text" },
          { type: "text", text: 5 },
          { type: "reasoning", text: "Hmm." },
          { type: "text", text: "Add a dryer." },
        ],
      },
    ]);
    expect(response.status).toBe(200);
    await response.text();
    expect(userTexts(requests)).toEqual([["Add a dryer."]]);
  });
});

/** A server with its storage watched, and the browser-call routes mounted as the production server mounts them. */
const openWatched = () => {
  const { models, model, state } = scriptedModel([]);
  const storage = memoryConversations();
  const storageExists = vi.fn<typeof storage.storageExists>(
    storage.storageExists,
  );
  const openStorage = vi.fn<typeof storage.openStorage>(storage.openStorage);
  const server = createDurableAgentsServer({
    now: Date.now,
    storageExists,
    openStorage,
    createRegistry,
    models,
    agent: { model },
    clientToolNames: new Set<string>(),
    // A new conversation is refused, so an accepted ID reaches storage and creates nothing.
    admitNewConversation: () => ({ status: 409, error: "Not here." }),
    context,
  });
  servers.push(server);
  server.app.route(
    browserCallsPrefix,
    createBrowserCallRouter({
      resolveHarness: async (conversationId) =>
        (await server.conversations.acquire(conversationId))?.harness,
      now: server.now,
    }),
  );
  const storageCalls = () =>
    storageExists.mock.calls.length + openStorage.mock.calls.length;
  return { app: server.app, storageCalls, state };
};

describe("a POST that is not JSON is refused with 415, before its body is read or any storage access", () => {
  test.each([
    ["no Content-Type", undefined],
    ["text/plain, as a cross-origin form may send", "text/plain"],
    ["a URL-encoded form", "application/x-www-form-urlencoded"],
    ["a multipart form", "multipart/form-data; boundary=b"],
    ["JSON's name as a parameter only", "text/plain; type=application/json"],
  ])("with %s, on each class of POST route", async (_, contentType) => {
    const { app, storageCalls } = openWatched();
    const routes = [
      "/chat",
      `/chat/${chatId}/abort`,
      `${browserCallsPrefix}/${chatId}/${brunchRoutes.browserCalls}/call-1`,
      `${browserCallsPrefix}/${chatId}/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
    ];
    for (const path of routes) {
      // One route after another.
      const request = new Request(`${origin}${path}`, {
        method: "POST",
        body: JSON.stringify({ id: chatId, messages: [userMessage] }),
      });
      // A string body sets text/plain unless the request names another type.
      if (contentType === undefined) request.headers.delete("content-type");
      else request.headers.set("content-type", contentType);
      // eslint-disable-next-line no-await-in-loop
      const response = await app.request(request);
      expect(response.status, path).toBe(415);
      expect(request.bodyUsed, path).toBe(false);
    }
    expect(storageCalls()).toBe(0);
  });

  test("a JSON POST with parameters, in any case, passes", async () => {
    const { app } = openWatched();
    const response = await app.request(`${origin}/chat/${chatId}/abort`, {
      method: "POST",
      headers: { "content-type": "Application/JSON; charset=utf-8" },
    });
    expect(response.status).toBe(404);
  });
});

describe("a conversation ID the storage would not keep as it is is refused with 400, before any storage access", () => {
  const chat = (app: Hono, id: unknown) =>
    app.request(`${origin}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id,
        trigger: "submit-message",
        messages: [userMessage],
      }),
    });

  test.each([
    ["257 characters", "c".repeat(257)],
    ["NUL", "chat\u00001"],
    ["DEL", "chat\u007F1"],
    ["a lone surrogate", "chat-\uD83D"],
  ])("POST /chat with a body id of %s", async (_, id) => {
    const { app, storageCalls, state } = openWatched();
    const response = await chat(app, id);
    expect(response.status).toBe(400);
    expect(await response.text()).toMatch(/conversation ID/);
    expect(storageCalls()).toBe(0);
    expect(state.callCount).toBe(0);
  });

  test("POST /chat with a body id of exactly 256 characters, or with a surrogate pair, reaches storage", async () => {
    const { app, storageCalls } = openWatched();
    for (const id of ["c".repeat(256), "chat-😀"]) {
      // One request after another, each reaching storage.
      // eslint-disable-next-line no-await-in-loop
      expect((await chat(app, id)).status, id).toBe(409);
    }
    expect(storageCalls()).toBeGreaterThan(0);
  });

  /** The refusal of a conversation ID, as the chat routes and the browser-call routes word it. */
  const idRefusal = /conversation ID|invalid-conversation-id/;

  /** Each `/chat/:id/…` route and each browser-call route, for the raw (percent-encoded) path segment `segment`. */
  const routesFor = (segment: string) => [
    { name: "stream", method: "GET", path: `/chat/${segment}/stream` },
    { name: "abort", method: "POST", path: `/chat/${segment}/abort` },
    { name: "messages", method: "GET", path: `/chat/${segment}/messages` },
    {
      name: "calls",
      method: "GET",
      path: `${browserCallsPrefix}/${segment}/${brunchRoutes.browserCalls}`,
    },
    {
      name: "hand-edits",
      method: "POST",
      path: `${browserCallsPrefix}/${segment}/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
    },
    {
      name: "claim",
      method: "POST",
      path: `${browserCallsPrefix}/${segment}/${brunchRoutes.browserCalls}/call-1`,
    },
  ];

  test.each([
    ["257 characters", "c".repeat(257)],
    ["NUL", "chat%001"],
    ["a control character", "chat%011"],
    ["DEL", "chat%7F1"],
  ])(
    "each /chat/:id route and browser-call route with an id of %s",
    async (_, segment) => {
      const { app, storageCalls } = openWatched();
      for (const route of routesFor(segment)) {
        // One route after another.
        // eslint-disable-next-line no-await-in-loop
        const response = await app.request(`${origin}${route.path}`, {
          method: route.method,
          headers: { "content-type": "application/json" },
          ...(route.method === "POST" ? { body: "{}" } : {}),
        });
        expect(response.status, route.name).toBe(400);
        // eslint-disable-next-line no-await-in-loop
        expect(await response.text(), route.name).toMatch(idRefusal);
      }
      expect(storageCalls()).toBe(0);
    },
  );

  test("each /chat/:id route and browser-call route with an id of exactly 256 characters reaches storage", async () => {
    const { app, storageCalls } = openWatched();
    for (const route of routesFor("c".repeat(256))) {
      // One route after another.
      // eslint-disable-next-line no-await-in-loop
      const response = await app.request(`${origin}${route.path}`, {
        method: route.method,
        headers: { "content-type": "application/json" },
        ...(route.method === "POST" ? { body: "{}" } : {}),
      });
      // A browser-call POST refuses the empty body itself, but not its conversation ID.
      // eslint-disable-next-line no-await-in-loop
      expect(await response.text(), route.name).not.toMatch(idRefusal);
    }
    expect(storageCalls()).toBeGreaterThan(0);
  });
});

/** Poll `probe` until it returns a value other than `undefined`, or fail after `timeoutMs`. */
const eventually = async <T>(
  probe: () => Promise<T | undefined>,
  timeoutMs = 5_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    // Each probe depends on time passing since the one before.
    // eslint-disable-next-line no-await-in-loop
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("Timed out waiting.");
    // eslint-disable-next-line no-await-in-loop
    await sleep(10);
  }
};

const liveOf = async (
  server: ReturnType<typeof openChat>["server"],
  id = chatId,
) => {
  const { harness, root } = await openConversation(server, id);
  return harness.snapshot(LiveDoc, root.id, context);
};

test("routes other than POST /chat find an unknown conversation absent and create nothing", async () => {
  const { server, storage } = openChat();
  const unknown = "never-posted";
  const stream = await server.app.request(`${origin}/chat/${unknown}/stream`);
  expect(stream.status).toBe(404);
  const abort = await server.app.request(`${origin}/chat/${unknown}/abort`, {
    method: "POST",
    headers: { "content-type": "application/json" },
  });
  expect(abort.status).toBe(404);
  expect(await server.conversations.acquire(unknown)).toBeUndefined();
  expect(storage.stores.has(unknown)).toBe(false);
});

test("only a conversation that was opened gets an abandonment check", async () => {
  // Distinct from every other timer the server sets, and never due.
  const sweepMs = 987_654;
  const set = vi.spyOn(globalThis, "setTimeout");
  const cleared = vi.spyOn(globalThis, "clearTimeout");
  /** The abandonment checks scheduled and not cleared. */
  const pendingChecks = () => {
    const clearedTimers = new Set(cleared.mock.calls.map(([timer]) => timer));
    return set.mock.calls.filter(
      ([, delay], index) =>
        delay === sweepMs &&
        !clearedTimers.has(set.mock.results[index]?.value as NodeJS.Timeout),
    ).length;
  };
  const refusals: Record<string, 400 | 404 | 409> = {
    "refused-400": 400,
    "refused-404": 404,
    "refused-409": 409,
  };
  const { server, transport } = openChat({
    responses: [fauxAssistantMessage("Answered.")],
    limits: { abandonedTurnMs: sweepMs },
    admitNewConversation: ({ id }) => {
      const status = typeof id === "string" ? refusals[id] : undefined;
      return status === undefined ? undefined : { status, error: "Refused." };
    },
    admitChat: async (_conversation, body) =>
      body.refuse === true ? { status: 409, error: "Refused." } : undefined,
  });
  const postChat = (body: Record<string, unknown>) =>
    server.app.request(`${origin}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [userMessage],
        trigger: "submit-message",
        ...body,
      }),
    });
  try {
    const stream = await server.app.request(
      `${origin}/chat/never-posted/stream`,
    );
    expect(stream.status).toBe(404);
    const refused = await Promise.all(
      Object.keys(refusals).map(async (id) => postChat({ id })),
    );
    expect(refused.map(({ status }) => status)).toEqual([400, 404, 409]);
    expect(pendingChecks()).toBe(0);

    // A followed turn's stream ending schedules its conversation's check.
    await recorder(await send(transport)).drain();
    await vi.waitFor(() => expect(pendingChecks()).toBe(1));

    // A chat refused by its admission leaves that check as it was: neither cleared nor scheduled again.
    const scheduled = () =>
      set.mock.calls.filter(([, delay]) => delay === sweepMs).length;
    const before = scheduled();
    const refusedChat = await postChat({ id: chatId, refuse: true });
    expect(refusedChat.status).toBe(409);
    expect(scheduled()).toBe(before);
    expect(pendingChecks()).toBe(1);
  } finally {
    set.mockRestore();
    cleared.mockRestore();
  }
});

/** Who a test conversation belongs to, as its creating request named it. */
const OwnerDoc = defineDoc<{ owner: string | null }>({
  kind: "test.owner",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ owner: null }),
  checkpointWhen: () => false,
});

test("a new conversation's seed records in its creating commit, and every route that names a conversation admits the request", async () => {
  const seen: (string | null | undefined)[] = [];
  const { server, faux } = openChat({
    responses: [fauxAssistantMessage("Answered.")],
    admitNewConversation: (_body, request) => ({
      record: async (tx, conversationId) => {
        const doc = await tx.doc(OwnerDoc, conversationId);
        doc.owner = request.req.header("x-owner") ?? null;
      },
    }),
    admitConversation: async ({ harness, root }, request) => {
      const owner = (await harness.snapshot(OwnerDoc, root.id, context))?.owner;
      seen.push(owner);
      return owner === request.req.header("x-owner")
        ? undefined
        : request.json({ error: "forbidden" }, 403);
    },
  });
  const as = (owner: string) => ({ headers: { "x-owner": owner } });
  const chatAs = (owner: string) =>
    server.app.request(`${origin}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-owner": owner },
      body: JSON.stringify({
        id: chatId,
        messages: [userMessage],
        trigger: "submit-message",
      }),
    });

  const created = await chatAs("alice");
  expect(created.status).toBe(200);
  await created.text();
  // The first admission already reads what the creating commit recorded.
  expect(seen).toEqual(["alice"]);

  const refused = await Promise.all([
    chatAs("bob"),
    server.app.request(`${origin}/chat/${chatId}/stream`, as("bob")),
    server.app.request(`${origin}/chat/${chatId}/messages`, as("bob")),
    server.app.request(`${origin}/chat/${chatId}/abort`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-owner": "bob" },
    }),
  ]);
  expect(refused.map(({ status }) => status)).toEqual([403, 403, 403, 403]);
  // The refused chat submitted nothing.
  expect(faux.state.callCount).toBe(1);

  const history = await server.app.request(
    `${origin}/chat/${chatId}/messages`,
    as("alice"),
  );
  expect(history.status).toBe(200);
  expect(
    ((await history.json()) as UIMessage[]).map(({ role }) => role),
  ).toEqual(["user", "assistant"]);
  expect(
    (await server.app.request(`${origin}/chat/${chatId}/stream`, as("alice")))
      .status,
  ).toBe(204);
});

test("a section that throws is reported once, with the conversation whose Harness ran it", async () => {
  const reports: (readonly [string, Report])[] = [];
  const { transport } = openChat({
    responses: [fauxAssistantMessage("Answered.")],
    extensions: [
      defineExtension({
        name: "probe.broken-section",
        sections: [
          section("broken", () => {
            throw new Error("The section failed.");
          }),
        ],
      }),
    ],
    onReport: (conversationId, report) => {
      reports.push([conversationId, report]);
    },
  });
  const stream = recorder(await send(transport));
  await stream.drain();

  expect(stream.chunks.at(-1)).toEqual({
    type: "finish",
    finishReason: "stop",
  });
  expect(
    reports.map(([conversationId, { kind, error }]) => [
      conversationId,
      kind,
      error instanceof Error ? error.message : error,
    ]),
  ).toEqual([[chatId, "extension_error", "The section failed."]]);
});

/** A server tool that answers at once: what a model calls round after round. */
const pingTool = defineTool({
  name: "ping",
  description: "Answers pong.",
  parameters: obj({}),
  execute: async () => ({ output: [{ type: "text", text: "pong" }] }),
});

test("a run that keeps calling tools fails visibly at the 100-round default", async () => {
  const rounds = 100;
  const { server, transport, faux } = openChat({
    responses: Array.from({ length: rounds + 5 }, (_, round) =>
      fauxAssistantMessage(fauxToolCall("ping", {}, { id: `ping-${round}` }), {
        stopReason: "toolUse",
      }),
    ),
    extensions: [defineExtension({ name: "ping", tools: [pingTool] })],
  });
  const stream = recorder(await send(transport));
  await stream.drain();

  expect(faux.state.callCount).toBe(rounds);
  const last = stream.chunks.at(-1);
  expect(last?.type).toBe("error");
  expect(last?.type === "error" ? last.errorText : undefined).toContain(
    `${rounds} turns`,
  );
  expect(
    stream.chunks.filter(({ type }) => type === "tool-output-available"),
  ).toHaveLength(rounds);
  const live = await liveOf(server);
  expect(live?.run).toBeUndefined();
  expect(live?.runFailure?.reason).toBe("turn_limit");
});

test("model requests beyond the slot limit wait for a slot, then all complete", async () => {
  const limit = 2;
  const conversations = 5;
  let active = 0;
  let peak = 0;
  /** A response the provider takes a while over, counting requests in flight at the provider. */
  const slowAnswer: FauxResponseStep = async () => {
    active += 1;
    peak = Math.max(peak, active);
    await sleep(40);
    active -= 1;
    return fauxAssistantMessage("Answered.");
  };
  const { server, transport, faux } = openChat({
    responses: Array.from({ length: conversations }, () => slowAnswer),
    limits: { maxConcurrentRequests: limit },
  });

  const streams = await Promise.all(
    Array.from({ length: conversations }, async (_, index) =>
      recorder(
        await send(transport, {
          id: `chat-slots-${index}`,
          message: { ...userMessage, id: `user-slots-${index}` },
        }),
      ),
    ),
  );
  // Submitted, not refused: the requests past the limit wait.
  await eventually(async () =>
    server.requestSlots.state().waiting === conversations - limit
      ? true
      : undefined,
  );
  await Promise.all(streams.map((stream) => stream.drain()));

  for (const stream of streams)
    expect(stream.chunks.at(-1)).toEqual({
      type: "finish",
      finishReason: "stop",
    });
  expect(faux.state.callCount).toBe(conversations);
  expect(peak).toBe(limit);
  expect(server.requestSlots.state()).toEqual({ inFlight: 0, waiting: 0 });
});

const abandonedTurnMs = 150;

test.each([true, false])(
  "a POST disconnected before response detaches its accepted turn (held claim: %s)",
  // Each case checks a different terminal outcome after the same disconnect.
  /* eslint-disable vitest/no-conditional-expect */
  async (held) => {
    const { server, faux } = openChat({ limits: { abandonedTurnMs } });
    const accepted = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const detached = Promise.withResolvers<void>();
    const listener = await serveNode(
      async (request) => {
        const response = await server.app.fetch(request);
        if (request.method === "POST") {
          request.signal.addEventListener("abort", () => detached.resolve(), {
            once: true,
          });
          accepted.resolve();
          await release.promise;
        }
        return response;
      },
      { port: 0, hostname: "127.0.0.1" },
    );
    const client = new AbortController();
    const post = fetch(`http://127.0.0.1:${listener.port}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: chatId,
        trigger: "submit-message",
        messages: [userMessage],
      }),
      signal: client.signal,
    }).catch(() => undefined);
    try {
      await accepted.promise;
      // Unheld: the tab claimed the call and died, so its lease has lapsed.
      if (!held) await claimAsBrowser(server, { leaseLeftMs: 0 });
      client.abort();
      await detached.promise;
      release.resolve();
      if (!held) {
        const { harness, root } = await openConversation(server);
        expect((await harness.inspect(context)).submissions).toEqual([
          expect.objectContaining({ requestId: chatRequestId(userMessage.id) }),
        ]);
        expect((await liveOf(server))?.run).toBeDefined();
        await eventually(async () => {
          const live = await liveOf(server);
          return live?.runFailure?.reason === "aborted" ? true : undefined;
        });
        expect(await root.waitForIdle(context)).toBeUndefined();
        return;
      }
      const { harness, root, claim } = await claimAsBrowser(server);
      // The response detach must not stop the accepted turn or revoke the browser's claim.
      await sleep(abandonedTurnMs * 2);
      expect((await liveOf(server))?.run).toBeDefined();
      const transport = new DefaultChatTransport<UIMessage>({
        api: `http://127.0.0.1:${listener.port}/chat`,
      });
      const stream = recorder((await transport.reconnectToStream({ chatId }))!);
      await finishBrowserCall(
        harness,
        {
          conversationId: root.id,
          toolCallId,
          toolName: claim.toolName,
          capability: claim.capability,
          canonicalInput: claim.input,
          output: browserOutput,
        },
        context,
        Date.now,
      );
      await stream.drain();
      await expectFlueTurn(stream.chunks);
      expect(faux.state.callCount).toBe(2);
    } finally {
      client.abort();
      release.resolve();
      await Promise.all([post, listener.close()]);
    }
  },
  /* eslint-enable vitest/no-conditional-expect */
);

test("settling a held claim lets the sweep reconsider a later call whose claim lapsed", async () => {
  const nextCall = "call-2";
  const { server, transport } = openChat({
    responses: [
      browserToolTurn()[0]!,
      fauxAssistantMessage(
        fauxToolCall(browserToolName, { title }, { id: nextCall }),
        { stopReason: "toolUse" },
      ),
    ],
    limits: { abandonedTurnMs },
  });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  // The sweep finds this claim held, and looks again when its lease ends, after it settles.
  const { harness, root, claim } = await claimAsBrowser(server, {
    leaseLeftMs: abandonedTurnMs * 6,
  });
  await stream.cancel();
  await sleep(abandonedTurnMs * 2);
  await finishBrowserCall(
    harness,
    {
      conversationId: root.id,
      toolCallId,
      toolName: claim.toolName,
      capability: claim.capability,
      canonicalInput: claim.input,
      output: browserOutput,
    },
    context,
    Date.now,
  );
  await claimAsBrowser(server, { callId: nextCall, leaseLeftMs: 0 });
  await eventually(async () => {
    const call = (await harness.snapshot(BrowserCallsDoc, root.id, context))
      ?.calls[nextCall];
    return call?.status === "stopped" ? true : undefined;
  }, 3_000);
  expect((await liveOf(server))?.runFailure?.reason).toBe("aborted");
});

test("closing a live Harness interrupts its response rather than ending the submission", async () => {
  const { server, transport } = openChat();
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  await server.close();
  await expect(stream.drain()).rejects.toThrow(
    "chat stream ended before the turn settled",
  );
  expect(
    stream.chunks.some(
      ({ type }) => type === "finish" || type === "abort" || type === "error",
    ),
  ).toBe(false);
});

test("an unwatched turn whose call nobody claimed is held past the timeout", async () => {
  const { server, transport } = openChat({ limits: { abandonedTurnMs } });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  await stream.cancel();

  await sleep(abandonedTurnMs * 4);
  expect((await liveOf(server))?.run).toBeDefined();
});

test("an unwatched turn whose call's claim lapsed is aborted after the timeout", async () => {
  const { server, transport } = openChat({ limits: { abandonedTurnMs } });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  await claimAsBrowser(server, { leaseLeftMs: 0 });
  await stream.cancel();

  const live = await eventually(async () => {
    const current = await liveOf(server);
    return current?.run === undefined ? current : undefined;
  });
  expect(live.runFailure?.reason).toBe("aborted");
  const { harness, root } = await openConversation(server);
  const calls = await harness.snapshot(BrowserCallsDoc, root.id, context);
  expect(calls?.calls[toolCallId]?.status).toBe("stopped");
});

test("a refused reconnect does not watch the turn, so it holds off no abandonment", async () => {
  const timeoutMs = 400;
  const { server, transport, faux } = openChat({
    limits: { abandonedTurnMs: timeoutMs },
    admitConversation: async (_conversation, request) =>
      request.req.header("x-owner") === "bob"
        ? request.json({ error: "forbidden" }, 403)
        : undefined,
  });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  await claimAsBrowser(server, { leaseLeftMs: 0 });
  await stream.cancel();

  // A watcher's detach would restart the clock on every one of these.
  for (let i = 0; i < 12; i++) {
    // Each refusal must land before the next, spread over three timeouts.
    // eslint-disable-next-line no-await-in-loop
    const refused = await server.app.request(
      `${origin}/chat/${chatId}/stream`,
      { headers: { "x-owner": "bob" } },
    );
    expect(refused.status).toBe(403);
    // eslint-disable-next-line no-await-in-loop
    await sleep(timeoutMs / 4);
  }
  const live = await liveOf(server);
  expect(live?.run).toBeUndefined();
  expect(live?.runFailure?.reason).toBe("aborted");
  expect(faux.state.callCount).toBe(1);
});

test("a claimed browser call keeps an unwatched turn alive", async () => {
  const { server, transport } = openChat({ limits: { abandonedTurnMs } });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  const { harness, root, claim } = await claimAsBrowser(server);
  await stream.cancel();

  await sleep(abandonedTurnMs * 4);
  expect((await liveOf(server))?.run).toBeDefined();

  // The browser answers long after the timeout; the turn completes.
  const reattached = recorder((await transport.reconnectToStream({ chatId }))!);
  await finishBrowserCall(
    harness,
    {
      conversationId: root.id,
      toolCallId,
      toolName: claim.toolName,
      capability: claim.capability,
      canonicalInput: claim.input,
      output: browserOutput,
    },
    context,
    Date.now,
  );
  await reattached.drain();
  expect(reattached.chunks.at(-1)).toEqual({
    type: "finish",
    finishReason: "stop",
  });
});

test("a reconnect stops a sweep already in flight before its own acquire returns", async () => {
  const { server, transport, storage } = openChat({
    limits: { abandonedTurnMs },
  });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");
  const { harness, root } = await openConversation(server);
  // Each ownership read waits until the test releases it.
  const ownershipReads: PromiseWithResolvers<void>[] = [];
  const store = storage.stores.get(chatId)!;
  const isOwner = store.isOwner.bind(store);
  Object.assign(store, {
    isOwner: async () => {
      const read = Promise.withResolvers<void>();
      ownershipReads.push(read);
      await read.promise;
      return isOwner();
    },
  });
  try {
    await stream.cancel();

    // The sweep's ownership read, then the reconnect's, both pending.
    await vi.waitFor(() => expect(ownershipReads).toHaveLength(1), {
      timeout: abandonedTurnMs * 10,
    });
    const reconnect = server.app.request(`${origin}/chat/${chatId}/stream`);
    await vi.waitFor(() => expect(ownershipReads).toHaveLength(2));

    // The sweep resumes while the reconnect's acquire is still pending.
    ownershipReads[0]!.resolve();
    await sleep(abandonedTurnMs);
    expect(
      (await harness.snapshot(LiveDoc, root.id, context))?.run,
    ).toBeDefined();

    ownershipReads[1]!.resolve();
    const response = await reconnect;
    expect(response.status).toBe(200);
    await response.body?.cancel();
  } finally {
    Object.assign(store, { isOwner });
    for (const read of ownershipReads) read.resolve();
  }
});

test("a HEAD request is refused before any route runs, so it follows no turn", async () => {
  const { server, transport } = openChat({ limits: { abandonedTurnMs } });
  // Mounted as the production server mounts them: after the chat routes, under an outer app.
  server.app.route(
    browserCallsPrefix,
    createBrowserCallRouter({
      resolveHarness: async (conversationId) =>
        (await server.conversations.acquire(conversationId))?.harness,
      now: server.now,
    }),
  );
  const app = new Hono();
  app.route("/", server.app);
  const listener = await serveNode(app.fetch, {
    port: 0,
    hostname: "127.0.0.1",
  });
  try {
    const stream = recorder(await send(transport));
    await stream.until(({ type }) => type === "tool-input-available");
    // A tab claimed the call and died, so the call holds nothing.
    await claimAsBrowser(server, { leaseLeftMs: 0 });
    await stream.cancel();

    const base = `http://127.0.0.1:${listener.port}`;
    const heads = await Promise.all(
      [
        `${base}/chat/${chatId}/stream`,
        `${base}${browserCallsPrefix}/${chatId}/browser-calls`,
      ].map((url) => fetch(url, { method: "HEAD" })),
    );
    expect(heads.map(({ status }) => status)).toEqual([405, 405]);

    // Nothing watches the turn, so the sweep aborts it after the timeout.
    const live = await eventually(async () => {
      const current = await liveOf(server);
      return current?.run === undefined ? current : undefined;
    }, abandonedTurnMs * 10);
    expect(live.runFailure?.reason).toBe("aborted");
  } finally {
    await listener.close();
  }
});

test("an unexpected route error is answered 500 without its detail and reported to `onRequestError`", async () => {
  const failure = new Error("secret database detail");
  const reported: unknown[] = [];
  const { server } = openChat({
    admitConversation: () => Promise.reject(failure),
    onRequestError: (error) => reported.push(error),
  });
  const response = await server.app.request(`${origin}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      id: chatId,
      trigger: "submit-message",
      messages: [
        { id: "m-1", role: "user", parts: [{ type: "text", text: "Hi" }] },
      ],
    }),
  });
  expect(response.status).toBe(500);
  expect(await response.text()).toBe("Internal Server Error");
  expect(reported).toEqual([failure]);
});

test("a watched turn outlives the timeout", async () => {
  const { server, transport } = openChat({ limits: { abandonedTurnMs } });
  const stream = recorder(await send(transport));
  await stream.until(({ type }) => type === "tool-input-available");

  await sleep(abandonedTurnMs * 4);
  expect((await liveOf(server))?.run).toBeDefined();
  await actAsBrowser(server);
  await stream.drain();
  await expectFlueTurn(stream.chunks);
});

describe("chat messages and hand-edit reports have their own request IDs", () => {
  const history = async (server: ReturnType<typeof openChat>["server"]) =>
    (await (
      await server.app.request(`${origin}/chat/${chatId}/messages`)
    ).json()) as UIMessage[];

  const reportHandEditNote = async (
    server: ReturnType<typeof openChat>["server"],
    seq: number,
  ) => {
    const { harness, root } = await openConversation(server);
    return harness.commit(
      async (tx) =>
        root.admit(
          tx,
          handEditWrite(
            {
              binding: "binding-1",
              episode: "episode-1",
              seq,
              revision: revisionOf("r"),
            },
            Date.now(),
          ),
        ),
      context,
    );
  };

  test("a chat message whose id is a hand-edit report's ID is stored and replayed beside the note; one in the server's ID prefix is refused with 400", async () => {
    const { responses } = recordedAnswers(1);
    const { server, transport } = openChat({ responses });
    // The report ID of episode-1's first report, as the panel sends it.
    const sameRaw = "episode-1:0";
    await recorder(
      await send(transport, {
        message: {
          id: sameRaw,
          role: "user",
          parts: [{ type: "text", text: sameRaw }],
        },
      }),
    ).drain();
    // The request ID the second report's note is admitted under: reserved for the server's own IDs.
    const sameStored = "brunch.hand-edit:episode-1:1";
    const refused = await server.app.request(`${origin}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        id: chatId,
        trigger: "submit-message",
        messages: [
          {
            id: sameStored,
            role: "user",
            parts: [{ type: "text", text: sameStored }],
          },
        ],
      }),
    });
    expect(refused.status).toBe(400);
    expect(await refused.text()).toMatch(/must not start with "brunch\."/);
    const notes = [
      await reportHandEditNote(server, 0),
      await reportHandEditNote(server, 1),
    ];

    const { harness, root } = await openConversation(server);
    const [chats, reports] = await harness.commit(
      async (tx) =>
        Promise.all([
          Promise.all(
            [sameRaw, sameStored].map((id) =>
              tx.submissionByRequest(root.id, chatRequestId(id)),
            ),
          ),
          Promise.all(
            ["episode-1:0", "episode-1:1"].map((reportId) =>
              tx.submissionByRequest(root.id, `brunch.hand-edit:${reportId}`),
            ),
          ),
        ]),
      context,
    );
    expect(chats.map((submission) => submission?.type)).toEqual([
      "input",
      undefined,
    ]);
    expect(reports.map((submission) => submission?.id)).toEqual(notes);
    expect(
      (await history(server))
        .filter(({ role }) => role === "user")
        .map(({ id }) => id),
    ).toEqual([
      sameRaw,
      "brunch.hand-edit:episode-1:0",
      "brunch.hand-edit:episode-1:1",
    ]);
  });

  test("a chat message whose id is a reply's ID is refused with 400, so the replay names each message once", async () => {
    const { responses } = recordedAnswers(1);
    const { server, transport } = openChat({ responses });
    const first = recorder(await send(transport));
    await first.drain();
    const replyId = startMessageId(first.chunks) ?? "";
    expect(replyId).toMatch(/^durable:/);

    const refusals = await Promise.all(
      [replyId, `durable:user:${replyId.slice("durable:".length)}`].map(
        async (id) => {
          const refused = await server.app.request(`${origin}/chat`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              id: chatId,
              trigger: "submit-message",
              messages: [
                { id, role: "user", parts: [{ type: "text", text: id }] },
              ],
            }),
          });
          return { status: refused.status, text: await refused.text() };
        },
      ),
    );
    for (const refused of refusals) {
      expect(refused.status).toBe(400);
      expect(refused.text).toMatch(/must not start with .*"durable:"/);
    }

    const ids = (await history(server)).map(({ id }) => id);
    expect(ids).toEqual([userMessage.id, replyId]);
  });
});
