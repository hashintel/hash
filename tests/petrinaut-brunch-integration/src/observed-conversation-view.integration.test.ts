/**
 * The conversation view derived from what a page observes of the built Brunch
 * server: Flue's `observe({ live: "sse" })` record plus Brunch's live
 * tool-input channel, through `observeConversation`, `selectConversationView`
 * and `toThreadMessages`. No `client.wait`, no chunk stream, no `useChat`, no
 * React. The scripted model is paced so each turn arrives in many small
 * deltas; that pacing is process-wide, so it lives in a file of its own.
 */
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import {
  agentOwnershipHeaders,
  flueConversationIdWeb,
} from "@hashintel/brunch-agent";
import {
  canonicalPetrinautClientToolNames,
  createInBandBrowserCalls,
} from "@hashintel/brunch-agent/client";
import {
  observeConversation,
  selectConversationView,
  toThreadMessages,
} from "@hashintel/brunch-agent/testing/conversation-layers";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import type { ConversationView } from "@hashintel/brunch-agent/client";
import type { ObservedLiveConversation } from "@hashintel/brunch-agent/testing/conversation-layers";

process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
process.env.BRUNCH_CHAT_THINKING = "low";
process.env.BRUNCH_DEV_DB_PATH = ":memory:";
// Scripted turns here end without a commit; the commit check has its own test.
process.env.BRUNCH_COMMIT_CHECK = "false";
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";

// Four characters a delta, one delta every 20 ms.
const faux = fauxProvider({
  provider: "openai",
  models: [{ id: "faux-model", reasoning: true }],
  tokensPerSecond: 50,
  tokenSize: { min: 1, max: 1 },
});
installFauxProvider(faux.provider);

type Application = Awaited<ReturnType<typeof loadBuiltBrunchApplication>>;
type ThreadMessage = ReturnType<typeof toThreadMessages>[number];
type ThreadPart = Exclude<ThreadMessage["content"], string>[number];

/** One moment of the observation, and what the panel's runtime would be given. */
type Frame = {
  readonly at: number;
  readonly observed: ObservedLiveConversation;
  readonly view: ConversationView;
  readonly thread: readonly ThreadMessage[];
};

const now = () => performance.now();

const originalFetch = globalThis.fetch;
let application: Application;
const opened: (() => void)[] = [];

beforeAll(async () => {
  globalThis.fetch = () =>
    Promise.reject(new Error("External fetch is forbidden in this test."));
  application = await loadBuiltBrunchApplication();
});

afterAll(async () => {
  for (const close of opened) {
    close();
  }
  await application.stop();
  globalThis.fetch = originalFetch;
});

const openConversation = async (label: string) => {
  const identity = {
    conversationId: `observed-view-${label}-${crypto.randomUUID()}`,
    actorKey: "observed-view-owner",
  };
  const headers = agentOwnershipHeaders(identity);
  const instanceId = await flueConversationIdWeb(identity);
  const fetchApplication: typeof fetch = async (input, init) =>
    application.fetch(
      input instanceof Request ? input : new Request(input, init),
    );
  const client = createFlueClient({
    fetch: fetchApplication,
    headers,
    url: `http://brunch.test/agents/petrinaut/${instanceId}`,
  });
  const liveErrors: unknown[] = [];
  const observation = observeConversation({
    client,
    liveToolStream: {
      headers,
      fetch: fetchApplication,
      onError: (error) => liveErrors.push(error),
    },
    tools: { clientToolNames: canonicalPetrinautClientToolNames },
  });
  const frames: Frame[] = [];
  const record = () => {
    const observed = observation.getSnapshot();
    const view = selectConversationView(observed);
    frames.push({ at: now(), observed, view, thread: toThreadMessages(view) });
  };
  record();
  const unsubscribe = observation.subscribe(record);
  const close = () => {
    unsubscribe();
    observation.close();
  };
  opened.push(close);
  const binding = {
    conversationId: identity.conversationId,
    documentId: `document-${label}`,
  };
  return {
    identity,
    client,
    binding,
    fetch: fetchApplication,
    observation,
    frames,
    liveErrors,
    latest: () => frames.at(-1),
    send: async (body: string) => {
      const admission = await client.send({
        message: { kind: "user", body },
        initialData: { binding },
      });
      // The observation opened before the conversation existed sees it only
      // after one refresh.
      observation.refresh();
      return admission;
    },
  };
};

type Conversation = Awaited<ReturnType<typeof openConversation>>;

const settlementOf = (frame: Frame | undefined, submissionId: string) =>
  frame?.observed.record?.settlements.find(
    (settlement) => settlement.submissionId === submissionId,
  );

const settled = async (conversation: Conversation, submissionId: string) =>
  vi.waitFor(
    () => {
      const settlement = settlementOf(conversation.latest(), submissionId);
      if (settlement === undefined) {
        throw new Error(`Submission ${submissionId} has not settled.`);
      }
      return settlement;
    },
    { timeout: 20_000, interval: 10 },
  );

const frameWhere = async (
  conversation: Conversation,
  predicate: (frame: Frame) => boolean,
  description: string,
) =>
  vi.waitFor(
    () => {
      const frame = conversation.frames.find(predicate);
      if (frame === undefined) {
        throw new Error(`No frame yet where ${description}.`);
      }
      return frame;
    },
    { timeout: 20_000, interval: 10 },
  );

const lastAssistant = (frame: Frame) =>
  frame.thread.findLast((message) => message.role === "assistant");

const partsOf = (message: ThreadMessage | undefined): readonly ThreadPart[] =>
  message === undefined || typeof message.content === "string"
    ? []
    : message.content;

const toolCallOf = (frame: Frame, toolCallId: string) =>
  frame.thread
    .flatMap(partsOf)
    .find(
      (part): part is Extract<ThreadPart, { type: "tool-call" }> =>
        part.type === "tool-call" && part.toolCallId === toolCallId,
    );

/** The call's part as the record holds it, or `streaming` while only the live channel has it. */
const recordedToolState = (frame: Frame, toolCallId: string) => {
  for (const message of frame.observed.record?.messages ?? []) {
    for (const part of message.parts) {
      if ("toolCallId" in part && part.toolCallId === toolCallId) {
        return part.state;
      }
    }
  }
  return undefined;
};

const textOf = (part: ThreadPart | undefined) =>
  part !== undefined && (part.type === "text" || part.type === "reasoning")
    ? part.text
    : undefined;

/** Distinct values in order, without repeats. */
const distinct = <Value>(values: readonly Value[]) =>
  values.filter((value, index) => index === 0 || values[index - 1] !== value);

const reasoning =
  "The user greets me. I should answer briefly and say what I can do with the net.";
const reply =
  "Hello. I can read your net, explain what it does and change it with you, one step at a time.";

test("text and reasoning grow while the message runs, then end complete", async () => {
  const conversation = await openConversation("streaming-text");
  faux.setResponses([
    fauxAssistantMessage([fauxThinking(reasoning), fauxText(reply)]),
  ]);
  const admission = await conversation.send("Hello.");
  expect((await settled(conversation, admission.submissionId)).outcome).toBe(
    "completed",
  );

  const assistantFrames = conversation.frames.flatMap((frame) => {
    const message = lastAssistant(frame);
    return message === undefined ? [] : [{ frame, message }];
  });
  const reasoningWhileRunning = assistantFrames.flatMap(({ message }) => {
    const parts = partsOf(message);
    const last = parts.at(-1);
    return message.status?.type === "running" &&
      last?.type === "reasoning" &&
      last.status?.type === "running"
      ? [last.text.length]
      : [];
  });
  const textWhileRunning = assistantFrames.flatMap(({ message }) => {
    const parts = partsOf(message);
    const last = parts.at(-1);
    return message.status?.type === "running" &&
      last?.type === "text" &&
      last.status?.type === "running"
      ? [
          {
            text: last.text.length,
            reasoning: textOf(parts.find((part) => part.type === "reasoning")),
            reasoningStatus: parts.find((part) => part.type === "reasoning")
              ?.status,
          },
        ]
      : [];
  });

  // Reasoning grows across several views, running, before any text.
  const reasoningLengths = distinct(reasoningWhileRunning);
  expect(reasoningLengths.length).toBeGreaterThanOrEqual(3);
  expect(reasoningLengths).toEqual(
    reasoningLengths.toSorted((left, right) => left - right),
  );
  // Then text grows across several views, running, after the whole reasoning.
  const textLengths = distinct(textWhileRunning.map(({ text }) => text));
  expect(textLengths.length).toBeGreaterThanOrEqual(3);
  expect(textLengths).toEqual(
    textLengths.toSorted((left, right) => left - right),
  );
  expect(textWhileRunning[0]?.reasoning).toBe(reasoning);
  expect(textWhileRunning[0]?.reasoningStatus).toEqual({ type: "complete" });
  // The record itself kept the text streaming meanwhile.
  expect(
    conversation.frames.some((frame) =>
      frame.observed.record?.messages.some((message) =>
        message.parts.some(
          (part) => part.type === "text" && part.state === "streaming",
        ),
      ),
    ),
  ).toBe(true);

  const final = conversation.latest();
  const finalMessage = final === undefined ? undefined : lastAssistant(final);
  expect(final?.view.isRunning).toBe(false);
  expect(finalMessage?.status).toEqual({ type: "complete", reason: "stop" });
  expect(
    partsOf(finalMessage).map((part) => [
      part.type,
      textOf(part),
      part.type === "text" || part.type === "reasoning"
        ? part.status
        : undefined,
    ]),
  ).toEqual([
    ["reasoning", reasoning, { type: "complete" }],
    ["text", reply, { type: "complete" }],
  ]);
}, 30_000);

const titleCallId = "view-title";
const title =
  "Queue with arrivals, a single server and departures for the morning shift";

test("a call's input grows from the live channel before the record holds it, and the reply's text before it reads complete while the message runs", async () => {
  const conversation = await openConversation("live-input");
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxText("I'll name the net after what it models."),
        fauxToolCall("setNetTitle", { title }, { id: titleCallId }),
      ],
      { stopReason: "toolUse" },
    ),
    // The server refuses the change, since no view of the net was read first;
    // the model then answers.
    fauxAssistantMessage([fauxText("I need to read the net first.")]),
  ]);
  const admission = await conversation.send("Name the net.");

  const recorded = await frameWhere(
    conversation,
    (frame) =>
      ["input-available", "output-available", "output-error"].includes(
        recordedToolState(frame, titleCallId) ?? "",
      ),
    "the record holds the call",
  );
  const streamingFrames = conversation.frames.filter(
    (frame) =>
      frame.at <= recorded.at &&
      recordedToolState(frame, titleCallId) === "input-streaming",
  );
  const firstStreaming = streamingFrames[0];
  expect(
    firstStreaming,
    "The call's input appears in a view before the record holds the call.",
  ).toBeDefined();
  if (firstStreaming === undefined) return;
  expect(firstStreaming.at).toBeLessThan(recorded.at);

  // Each such view takes its input from the live channel, not the record.
  for (const frame of streamingFrames) {
    expect(
      frame.observed.liveToolInputs.map((input) => input.toolCallId),
    ).toContain(titleCallId);
  }
  const inputTexts = distinct(
    streamingFrames.map(
      (frame) =>
        frame.observed.liveToolInputs.find(
          (input) => input.toolCallId === titleCallId,
        )?.inputText ?? "",
    ),
  );
  expect(inputTexts.length).toBeGreaterThanOrEqual(3);
  inputTexts.forEach((text, index) => {
    expect(text.startsWith(inputTexts[index - 1] ?? "")).toBe(true);
  });
  // `toThreadMessages` shows the partial input as the call's `args`, growing.
  const argsSeen = distinct(
    streamingFrames.map((frame) =>
      JSON.stringify(toolCallOf(frame, titleCallId)?.args),
    ),
  );
  expect(argsSeen.length).toBeGreaterThanOrEqual(3);
  const titles = streamingFrames.flatMap((frame) => {
    const args = toolCallOf(frame, titleCallId)?.args;
    return typeof args?.title === "string" ? [args.title] : [];
  });
  expect(distinct(titles).length).toBeGreaterThanOrEqual(3);
  expect(title.startsWith(titles.at(-1) ?? "-")).toBe(true);

  // While the input streams after the reply's text, that text reads complete
  // and its message still runs.
  const tail = streamingFrames.at(-1);
  const tailMessage = tail === undefined ? undefined : lastAssistant(tail);
  expect(tailMessage?.status).toEqual({ type: "running" });
  expect(
    partsOf(tailMessage).map((part) => [
      part.type,
      part.type === "text" ? part.status : undefined,
    ]),
  ).toEqual([
    ["text", { type: "complete" }],
    ["tool-call", undefined],
  ]);
  expect(
    tail?.observed.record?.messages
      .flatMap((message) => message.parts)
      .find((part) => part.type === "text"),
  ).toMatchObject({ state: "done" });

  expect((await settled(conversation, admission.submissionId)).outcome).toBe(
    "completed",
  );
  expect(faux.getPendingResponseCount()).toBe(0);
  expect(conversation.liveErrors).toEqual([]);
}, 30_000);

test("a browser call waits without a result while the turn runs, then shows its answer", async () => {
  const conversation = await openConversation("browser-call");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "view-outline" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net is empty.")]),
  ]);
  // Answered as the page's lane would, from the observed record; the slice
  // under test only reads.
  const answer = Promise.withResolvers<void>();
  const calls = createInBandBrowserCalls({
    client: Promise.resolve(conversation.client),
    actorKey: conversation.identity.actorKey,
    fetch: conversation.fetch,
    binding: conversation.binding,
    metadataFor: () => undefined,
    prepareInput: () => {},
    admit: async () => ({ admitted: true as const }),
    acceptsRevision: () => true,
  });
  let run: Promise<void> | undefined;
  const stopDriving = conversation.observation.subscribe(() => {
    if (run !== undefined) return;
    const waiting = conversation
      .latest()
      ?.observed.record?.messages.flatMap((message) => message.parts)
      .find(
        (part) =>
          "toolCallId" in part &&
          part.toolCallId === "view-outline" &&
          part.state === "input-available",
      );
    if (waiting === undefined) return;
    run = calls.run(
      {
        toolCallId: "view-outline",
        toolName: "readNetOutline",
        input: {},
        signal: new AbortController().signal,
      },
      async () => {
        await answer.promise;
        return {
          output: {
            title: "Queue",
            definition: { places: [], transitions: [] },
            extensions: {},
          },
        };
      },
    );
  });

  const admission = await conversation.send("Read the net.");
  const waitingFrame = await frameWhere(
    conversation,
    (frame) => recordedToolState(frame, "view-outline") === "input-available",
    "the call waits",
  );
  // Let it wait a while before answering.
  await new Promise((resolve) => {
    setTimeout(resolve, 300);
  });
  const stillWaiting = conversation.latest();
  for (const frame of [waitingFrame, stillWaiting]) {
    const call =
      frame === undefined ? undefined : toolCallOf(frame, "view-outline");
    expect(call).toBeDefined();
    expect(call?.result).toBeUndefined();
    expect(frame?.view.isRunning).toBe(true);
    expect(
      frame === undefined ? undefined : lastAssistant(frame)?.status,
    ).toEqual({
      type: "running",
    });
  }
  answer.resolve();
  await run;
  stopDriving();

  expect((await settled(conversation, admission.submissionId)).outcome).toBe(
    "completed",
  );
  const answered = await frameWhere(
    conversation,
    (frame) => toolCallOf(frame, "view-outline")?.result !== undefined,
    "the call shows its answer",
  );
  expect(answered.at).toBeGreaterThan(stillWaiting?.at ?? 0);
  expect(toolCallOf(answered, "view-outline")?.result).toMatchObject({
    title: "Queue",
  });
  expect(toolCallOf(answered, "view-outline")?.isError).toBeUndefined();
  const final = conversation.latest();
  expect(final?.view.isRunning).toBe(false);
  // Flue keeps one response message for the submission's two model turns.
  const response = final?.thread.filter(
    (message) => message.role === "assistant",
  );
  expect(response?.map((message) => message.status)).toEqual([
    { type: "complete", reason: "stop" },
  ]);
  expect(
    partsOf(response?.[0]).map((part) => [part.type, textOf(part)]),
  ).toEqual([
    ["tool-call", undefined],
    ["text", "The net is empty."],
  ]);
}, 30_000);

const longReply = Array.from(
  { length: 12 },
  (_, index) => `Sentence ${index + 1} of a long answer about the net.`,
).join(" ");

test("a stop mid-turn ends the reply incomplete, cancelled", async () => {
  const conversation = await openConversation("stopped");
  faux.setResponses([fauxAssistantMessage([fauxText(longReply)])]);
  const admission = await conversation.send("Explain the net.");
  await frameWhere(
    conversation,
    (frame) => {
      const message = lastAssistant(frame);
      return (
        message?.status?.type === "running" &&
        (textOf(partsOf(message).at(-1))?.length ?? 0) > 40
      );
    },
    "the reply has started",
  );
  expect(await conversation.client.abort()).toEqual({ aborted: true });
  expect((await settled(conversation, admission.submissionId)).outcome).toBe(
    "aborted",
  );
  faux.setResponses([]);

  const final = conversation.latest();
  const message = final === undefined ? undefined : lastAssistant(final);
  expect(final?.view.isRunning).toBe(false);
  expect(final?.view.messages.at(-1)).toMatchObject({
    role: "assistant",
    status: { type: "incomplete", reason: "cancelled" },
  });
  expect(message?.status).toEqual({ type: "incomplete", reason: "cancelled" });
  const text = textOf(partsOf(message).at(-1)) ?? "";
  expect(text.length).toBeGreaterThan(0);
  expect(text.length).toBeLessThan(longReply.length);
}, 30_000);

test("a failed model response ends the reply incomplete, in error", async () => {
  const conversation = await openConversation("failed");
  // A non-transient provider error, so Flue settles the response `failed`.
  faux.setResponses([
    fauxAssistantMessage([fauxText("I started to answer")], {
      stopReason: "error",
      errorMessage: "400 Bad Request: invalid input",
    }),
  ]);
  const admission = await conversation.send("Explain the net.");
  expect((await settled(conversation, admission.submissionId)).outcome).toBe(
    "failed",
  );

  const final = conversation.latest();
  const message = final === undefined ? undefined : lastAssistant(final);
  expect(final?.view.isRunning).toBe(false);
  expect(final?.view.messages.at(-1)).toMatchObject({
    role: "assistant",
    status: { type: "incomplete", reason: "error" },
  });
  expect(message?.status).toEqual({ type: "incomplete", reason: "error" });
}, 30_000);
