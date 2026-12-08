/**
 * An observe-only client against the built Brunch server: a Flue client per
 * conversation, an `observe({ live: "sse" })` record, and a driver that starts
 * `createInBandBrowserCalls(...).run` for each browser call the observed record
 * shows `input-available`, one call at a time like the panel's document lane.
 * No `client.wait`, no `useChat`, no React. The conversation model rests on
 * this path, so a Flue or Brunch server change that breaks it fails here.
 */
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { createFlueClient, FlueApiError } from "@flue/sdk";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import {
  agentOwnershipHeaders,
  brunchRoutes,
  flueConversationIdWeb,
  netReaderToolNames,
} from "@hashintel/brunch-agent";
import { createInBandBrowserCalls } from "@hashintel/brunch-agent/client";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import type {
  AgentConversationObservationSnapshot,
  FlueConversationMessage,
  FlueConversationPart,
} from "@flue/sdk";
import type { BrowserContext } from "@hashintel/brunch-agent";

process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
process.env.BRUNCH_CHAT_THINKING = "low";
process.env.BRUNCH_DEV_DB_PATH = ":memory:";
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";

const faux = fauxProvider({
  provider: "openai",
  models: [{ id: "faux-model", reasoning: true }],
});
installFauxProvider(faux.provider);

type Application = Awaited<ReturnType<typeof loadBuiltBrunchApplication>>;

type WireEvent = {
  readonly startedAt: number;
  readonly method: string;
  /** The path after the browser-calls segment: the encoded tool call id. */
  readonly path: string;
  /** Absent until the response arrives, and for a request that rejects. */
  status?: number;
};

const browserCallsSegment = `/${brunchRoutes.browserCalls}/`;

const now = () => performance.now();
const sleep = (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const toolParts = (messages: readonly FlueConversationMessage[] | undefined) =>
  (messages ?? []).flatMap((message) =>
    message.parts.flatMap((part) =>
      part.type === "dynamic-tool" ? [part] : [],
    ),
  );

const openConversation = async (application: Application, label: string) => {
  const identity = {
    conversationId: `observe-only-${label}-${crypto.randomUUID()}`,
    actorKey: "observe-only-owner",
  };
  const headers = agentOwnershipHeaders(identity);
  const instanceId = await flueConversationIdWeb(identity);
  const wire: WireEvent[] = [];
  const fetchApplication: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const { pathname } = new URL(request.url);
    const browserCallsAt = pathname.indexOf(browserCallsSegment);
    if (browserCallsAt === -1) {
      return application.fetch(request);
    }
    const event: WireEvent = {
      startedAt: now(),
      method: request.method,
      path: pathname.slice(browserCallsAt + browserCallsSegment.length),
    };
    wire.push(event);
    const response = await application.fetch(request);
    event.status = response.status;
    return response;
  };
  const client = createFlueClient({
    fetch: fetchApplication,
    headers,
    url: `http://brunch.test${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${instanceId}`,
  });
  const initialData = {
    binding: {
      conversationId: identity.conversationId,
      documentId: `document-${label}`,
    },
  } satisfies BrowserContext;

  const observation = client.observe({ live: "sse" });
  const snapshots: AgentConversationObservationSnapshot[] = [];
  const listeners = new Set<() => void>();
  const unsubscribe = observation.subscribe(() => {
    snapshots.push(structuredClone(observation.getSnapshot()));
    for (const listener of listeners) {
      listener();
    }
  });
  return {
    identity,
    client,
    initialData,
    wire,
    fetch: fetchApplication,
    observation,
    snapshots,
    latest: () => observation.getSnapshot(),
    onChange: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close: () => {
      unsubscribe();
      observation.close();
    },
  };
};

type Conversation = Awaited<ReturnType<typeof openConversation>>;

type RunRecord = {
  readonly toolCallId: string;
  runStartedAt?: number;
  settledAt?: number;
  outcome?: "resolved" | { readonly error: string };
  readonly controller: AbortController;
};

type BrowserCallsOptions = Parameters<typeof createInBandBrowserCalls>[0];
type IssuedCall = Parameters<
  ReturnType<typeof createInBandBrowserCalls>["run"]
>[0];

/**
 * Starts `run` for each browser call the observed record shows
 * `input-available`, serially (the next starts when the previous settles),
 * like the panel's lane.
 */
const startDriver = (
  conversation: Conversation,
  options: {
    readonly execute: (call: IssuedCall) => Promise<unknown>;
    readonly admit?: BrowserCallsOptions["admit"];
    /** Holds a call in the lane, not yet started, until this resolves. */
    readonly beforeRun?: () => Promise<void>;
    /** Aborts a call's signal when its part leaves the observed record. */
    readonly abortWhenPartVanishes?: boolean;
  },
) => {
  const calls = createInBandBrowserCalls({
    client: Promise.resolve(conversation.client),
    actorKey: conversation.identity.actorKey,
    fetch: conversation.fetch,
    binding: conversation.initialData.binding,
    metadataFor: () => undefined,
    prepareInput: () => {},
    admit: options.admit ?? (async () => ({ admitted: true })),
    acceptsRevision: () => true,
  });
  const runs = new Map<string, RunRecord>();
  let lane: Promise<unknown> = Promise.resolve();
  const scan = () => {
    const parts = toolParts(conversation.latest().conversation?.messages);
    if (options.abortWhenPartVanishes) {
      const present = new Set(parts.map((part) => part.toolCallId));
      for (const record of runs.values()) {
        if (
          !present.has(record.toolCallId) &&
          record.settledAt === undefined &&
          !record.controller.signal.aborted
        ) {
          record.controller.abort(
            new Error("The call's part left the observed record."),
          );
        }
      }
    }
    for (const part of parts) {
      if (
        part.state !== "input-available" ||
        runs.has(part.toolCallId) ||
        !calls.has(part.toolName)
      ) {
        continue;
      }
      const record: RunRecord = {
        toolCallId: part.toolCallId,
        controller: new AbortController(),
      };
      runs.set(part.toolCallId, record);
      lane = lane.then(async () => {
        await options.beforeRun?.();
        record.runStartedAt = now();
        try {
          const call: IssuedCall = {
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            signal: record.controller.signal,
          };
          await calls.run(call, async () => options.execute(call));
          record.outcome = "resolved";
        } catch (error) {
          record.outcome = {
            error:
              error instanceof Error
                ? `${error.name}: ${error.message}`
                : String(error),
          };
        } finally {
          record.settledAt = now();
        }
      });
    }
  };
  const stop = conversation.onChange(scan);
  scan();
  return { runs, lane: () => lane, stop };
};

const originalFetch = globalThis.fetch;
let application: Application;
const opened: Conversation[] = [];

beforeAll(async () => {
  globalThis.fetch = () =>
    Promise.reject(new Error("External fetch is forbidden in this test."));
  application = await loadBuiltBrunchApplication();
});

afterAll(async () => {
  for (const conversation of opened) {
    conversation.close();
  }
  await application.stop();
  globalThis.fetch = originalFetch;
});

const conversationFor = async (label: string) => {
  const conversation = await openConversation(application, label);
  opened.push(conversation);
  return conversation;
};

const settlementOf = (conversation: Conversation, submissionId: string) =>
  conversation
    .latest()
    .conversation?.settlements.find(
      (entry) => entry.submissionId === submissionId,
    );

const settled = async (
  conversation: Conversation,
  submissionId: string,
  timeout = 20_000,
) =>
  vi.waitFor(
    () => {
      const settlement = settlementOf(conversation, submissionId);
      if (settlement === undefined) {
        throw new Error(`Submission ${submissionId} has not settled.`);
      }
      return settlement;
    },
    { timeout, interval: 10 },
  );

const user = (body: string) => ({ kind: "user" as const, body });

const finalText = (conversation: Conversation) =>
  conversation
    .latest()
    .conversation?.messages.findLast((message) => message.role === "assistant")
    ?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("");

const partOf = (conversation: Conversation, toolCallId: string) =>
  toolParts(conversation.latest().conversation?.messages).find(
    (part) => part.toolCallId === toolCallId,
  );

type ToolState =
  | Extract<FlueConversationPart, { type: "dynamic-tool" }>["state"]
  | "absent";

/** Every state a tool part was observed in, in order, without repeats. */
const stateHistory = (conversation: Conversation, toolCallId: string) => {
  const states: ToolState[] = [];
  for (const snapshot of conversation.snapshots) {
    const state =
      toolParts(snapshot.conversation?.messages).find(
        (part) => part.toolCallId === toolCallId,
      )?.state ?? "absent";
    if (states.at(-1) !== state) {
      states.push(state);
    }
  }
  return states;
};

const wireFor = (conversation: Conversation, toolCallId: string) =>
  conversation.wire.filter(
    (event) => event.path === encodeURIComponent(toolCallId),
  );

const runOf = (driver: ReturnType<typeof startDriver>, toolCallId: string) => {
  const record = driver.runs.get(toolCallId);
  if (record === undefined) {
    throw new Error(`The driver never started a run for ${toolCallId}.`);
  }
  return record;
};

const outline = {
  title: "Queue",
  definition: { places: [] },
  extensions: {},
};

test("a first send into a new conversation settles for an observation opened before it after one refresh()", async () => {
  const conversation = await conversationFor("first-send");
  await sleep(300);
  const before = conversation.latest();
  expect(before.phase).toBe("absent");
  expect(before.conversation).toBeUndefined();

  faux.setResponses([
    fauxAssistantMessage([fauxText("Hello from the faux model.")]),
  ]);
  const admission = await conversation.client.send({
    message: user("Hello."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  const settlement = await settled(conversation, admission.submissionId);
  expect(settlement.outcome).toBe("completed");
  expect(finalText(conversation)).toBe("Hello from the faux model.");

  const control = await conversationFor("first-send-no-refresh");
  await sleep(300);
  const controlBefore = control.latest();
  expect(controlBefore.phase).toBe("absent");
  expect(controlBefore.conversation).toBeUndefined();

  faux.setResponses([fauxAssistantMessage([fauxText("Hello again.")])]);
  const controlAdmission = await control.client.send({
    message: user("Hello."),
    initialData: control.initialData,
  });
  const controlReply = await control.client.read(controlAdmission);
  expect(
    controlReply.text,
    "The server completes the control's turn, read without the observation",
  ).toBe("Hello again.");
  expect(
    control.snapshots.filter((snapshot) => snapshot.conversation !== undefined),
    "Without refresh(), an observation opened before a first send into an absent conversation shows none of it, from opening until the server's completed turn has been read",
  ).toEqual([]);
  expect(control.latest().conversation).toBeUndefined();

  control.observation.refresh();
  const controlSettlement = await settled(
    control,
    controlAdmission.submissionId,
  );
  expect(controlSettlement.outcome).toBe("completed");
  expect(finalText(control)).toBe("Hello again.");
}, 30_000);

test("a browser call run from the observed record settles the turn", async () => {
  const conversation = await conversationFor("one-call");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall(netReaderToolNames.outline, {}, { id: "o2-outline" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net is empty.")]),
  ]);
  const driver = startDriver(conversation, {
    execute: async () => ({
      title: "Queue",
      definition: { places: [], transitions: [] },
      extensions: {},
    }),
  });
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  const settlement = await settled(conversation, admission.submissionId);
  await driver.lane();

  expect(runOf(driver, "o2-outline").outcome).toBe("resolved");
  expect(stateHistory(conversation, "o2-outline")).toEqual([
    "absent",
    "input-available",
    "output-available",
  ]);
  expect(settlement.outcome).toBe("completed");
  expect(finalText(conversation)).toBe("The net is empty.");
  expect(faux.getPendingResponseCount()).toBe(0);
}, 30_000);

test("two calls in one step run one after the other", async () => {
  const conversation = await conversationFor("two-calls");
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall(netReaderToolNames.outline, {}, { id: "o3-first" }),
        fauxToolCall(netReaderToolNames.structure, {}, { id: "o3-second" }),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Read both.")]),
  ]);
  const driver = startDriver(conversation, {
    execute: async (call) => {
      if (call.toolCallId === "o3-first") {
        await sleep(1_500);
      }
      return outline;
    },
  });
  const admission = await conversation.client.send({
    message: user("Read twice."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  const settlement = await settled(conversation, admission.submissionId);
  await driver.lane();

  const first = runOf(driver, "o3-first");
  const second = runOf(driver, "o3-second");
  expect(first.outcome).toBe("resolved");
  expect(second.outcome).toBe("resolved");
  // This pins the driver's serial lane, as the panel runs it; what the server
  // must allow is that the second call is still claimable after waiting
  // behind the first, which the parts and the settlement below show.
  expect(first.settledAt).toBeDefined();
  expect(second.runStartedAt).toBeGreaterThanOrEqual(first.settledAt ?? 0);
  expect(partOf(conversation, "o3-first")?.state).toBe("output-available");
  expect(partOf(conversation, "o3-second")?.state).toBe("output-available");
  expect(settlement.outcome).toBe("completed");
}, 30_000);

test("a refused call is accepted as the call's result and the turn continues", async () => {
  const conversation = await conversationFor("refused");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall(netReaderToolNames.outline, {}, { id: "o4-refused" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("You declined the read.")]),
  ]);
  let executed = false;
  const driver = startDriver(conversation, {
    admit: async () => ({
      admitted: false,
      output: { refused: true, reason: "The user declined this call." },
    }),
    execute: async () => {
      executed = true;
      return {};
    },
  });
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  const settlement = await settled(conversation, admission.submissionId);
  await driver.lane();

  expect(executed).toBe(false);
  const part = partOf(conversation, "o4-refused");
  expect(part?.state).toBe("output-available");
  expect(part?.output).toMatchObject({
    brunchBrowserResult: true,
    output: { refused: true },
  });
  expect(settlement.outcome).toBe("completed");
  expect(finalText(conversation)).toBe("You declined the read.");
}, 30_000);

test("stop while a call runs", async () => {
  const conversation = await conversationFor("stop-running");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall(netReaderToolNames.outline, {}, { id: "o5-running" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Should not be reached.")]),
  ]);
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const driver = startDriver(conversation, {
    execute: async () => {
      entered.resolve();
      await gate.promise;
      return { title: "late" };
    },
  });
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  await entered.promise;
  const record = runOf(driver, "o5-running");
  const abortedAt = now();
  record.controller.abort();
  const abortResult = await conversation.client.abort();
  const settlement = await settled(conversation, admission.submissionId);
  gate.resolve();
  await driver.lane();
  await sleep(500);
  faux.setResponses([]);

  expect(abortResult).toEqual({ aborted: true });
  expect(partOf(conversation, "o5-running")?.state).toBe("output-error");
  expect(settlement.outcome).toBe("aborted");
  expect(
    conversation.wire.filter(
      (event) => event.startedAt >= abortedAt && event.method === "POST",
    ),
  ).toEqual([]);
}, 30_000);

test("stop while a call waits in the lane, not yet claimed", async () => {
  const conversation = await conversationFor("stop-waiting");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall(netReaderToolNames.outline, {}, { id: "o5-waiting" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Should not be reached.")]),
  ]);
  const hold = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  let executed = false;
  const driver = startDriver(conversation, {
    beforeRun: async () => {
      held.resolve();
      await hold.promise;
    },
    execute: async () => {
      executed = true;
      return {};
    },
  });
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  await held.promise;
  const record = runOf(driver, "o5-waiting");
  const abortedAt = now();
  record.controller.abort();
  const abortResult = await conversation.client.abort();
  const settlement = await settled(conversation, admission.submissionId);
  hold.resolve();
  await driver.lane();
  await sleep(300);
  faux.setResponses([]);

  expect(abortResult).toEqual({ aborted: true });
  expect(executed).toBe(false);
  expect(
    conversation.wire.filter((event) => event.startedAt >= abortedAt),
  ).toEqual([]);
  expect(partOf(conversation, "o5-waiting")?.state).toBe("output-error");
  expect(settlement.outcome).toBe("aborted");
}, 30_000);

test("a resend with the same delivery key is deduplicated, and a different payload under it conflicts", async () => {
  const conversation = await conversationFor("message-id");
  faux.setResponses([fauxAssistantMessage([fauxText("Noted.")])]);
  const pageId = `page-message-${crypto.randomUUID()}`;
  const message = user("Add a queue place.");
  // The AI SDK transport's delivery key format for a user message.
  const idempotencyKey = `ai-sdk:user:${pageId}`;
  const sendOnce = () =>
    conversation.client.send({
      idempotencyKey,
      message,
      initialData: conversation.initialData,
    });
  const admission = await sendOnce();
  conversation.observation.refresh();
  const settlement = await settled(conversation, admission.submissionId);
  expect(settlement.outcome).toBe("completed");

  const userMessage = conversation
    .latest()
    .conversation?.messages.find((entry) => entry.purpose === "user");
  expect(userMessage).toBeDefined();
  expect(userMessage?.id).not.toBe(pageId);
  expect(userMessage?.id).not.toBe(idempotencyKey);
  expect(userMessage?.submissionId).toBe(admission.submissionId);

  const again = await sendOnce();
  expect(again.submissionId).toBe(admission.submissionId);
  expect(again.deduplicated).toBe(true);

  const conflict = await conversation.client
    .send({
      idempotencyKey,
      message: user("A different payload."),
      initialData: conversation.initialData,
    })
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  expect(conflict).toBeInstanceOf(FlueApiError);
  expect(conflict).toMatchObject({
    status: 409,
    body: {
      error: {
        type: "submission_conflict",
        meta: { submissionId: admission.submissionId },
      },
    },
  });

  await sleep(300);
  expect(
    conversation
      .latest()
      .conversation?.messages.filter((entry) => entry.purpose === "user"),
  ).toHaveLength(1);
}, 30_000);

const retriedResponses = (prefix: string) => [
  fauxAssistantMessage(
    [fauxToolCall(netReaderToolNames.outline, {}, { id: `${prefix}-outline` })],
    { stopReason: "toolUse" },
  ),
  fauxAssistantMessage(
    [
      fauxToolCall(
        netReaderToolNames.structure,
        {},
        { id: `${prefix}-superseded` },
      ),
    ],
    { stopReason: "error", errorMessage: "503 Service Unavailable" },
  ),
  fauxAssistantMessage(
    [
      fauxToolCall(
        netReaderToolNames.structure,
        {},
        { id: `${prefix}-replacement` },
      ),
    ],
    { stopReason: "toolUse" },
  ),
  fauxAssistantMessage([fauxText("Read after the retry.")]),
];

const expectNeverClaimed = (conversation: Conversation, toolCallId: string) =>
  expect(
    wireFor(conversation, toolCallId).filter(
      (event) => event.method === "POST" || event.status === 200,
    ),
  ).toEqual([]);

test("a retried model attempt after a tool call was written, with run not aborted", async () => {
  const conversation = await conversationFor("retried");
  faux.setResponses(retriedResponses("o7"));
  const driver = startDriver(conversation, { execute: async () => outline });
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  const settlement = await settled(
    conversation,
    admission.submissionId,
    40_000,
  );
  await driver.lane();

  expect(runOf(driver, "o7-outline").outcome).toBe("resolved");
  expect(runOf(driver, "o7-replacement").outcome).toBe("resolved");
  expect(stateHistory(conversation, "o7-superseded")).toEqual([
    "absent",
    "input-available",
    "absent",
  ]);
  expectNeverClaimed(conversation, "o7-superseded");
  const superseded = runOf(driver, "o7-superseded").outcome;
  expect(superseded).not.toBe("resolved");
  expect(typeof superseded === "object" ? superseded.error : undefined).toMatch(
    /^TimeoutError: /u,
  );
  expect(settlement.outcome).toBe("completed");
  expect(finalText(conversation)).toBe("Read after the retry.");
  expect(faux.getPendingResponseCount()).toBe(0);
}, 60_000);

test("a retried model attempt, aborting a call whose part leaves the observed record", async () => {
  const conversation = await conversationFor("retried-vanish");
  faux.setResponses(retriedResponses("o7b"));
  const driver = startDriver(conversation, {
    execute: async () => outline,
    abortWhenPartVanishes: true,
  });
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  const settlement = await settled(
    conversation,
    admission.submissionId,
    40_000,
  );
  await driver.lane();

  expect(runOf(driver, "o7b-outline").outcome).toBe("resolved");
  expect(runOf(driver, "o7b-replacement").outcome).toBe("resolved");
  expect(stateHistory(conversation, "o7b-superseded")).toEqual([
    "absent",
    "input-available",
    "absent",
  ]);
  expectNeverClaimed(conversation, "o7b-superseded");
  expect(runOf(driver, "o7b-superseded").outcome).toEqual({
    error: "Error: The call's part left the observed record.",
  });
  expect(settlement.outcome).toBe("completed");
  expect(finalText(conversation)).toBe("Read after the retry.");
}, 60_000);
