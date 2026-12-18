/**
 * Drives the built Brunch server as an observe-only client: Flue's `send` and
 * `observe({ live: "sse" })`, with the public browser-call runner claiming and
 * settling each call the observed record shows `input-available`.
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
  browserToolFacts,
  brunchRoutes,
  brunchTools,
  flueConversationIdWeb,
  netReaderToolNames,
} from "@hashintel/brunch-agent";
import {
  canonicalPetrinautClientToolNames,
  createConversationSession,
  createInBandBrowserCalls,
} from "@hashintel/brunch-agent/client";
import {
  createConversationSource,
  createConversationStore,
  createFlueConversationBackend,
  initialConversationState,
  selectConversationStateView,
  toThreadMessages,
} from "@hashintel/brunch-agent/testing/conversation-layers";
import {
  approvalOptionsFor,
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
} from "@hashintel/brunch-agent/ui";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import type {
  AgentConversationObservationSnapshot,
  FlueClient,
  FlueConversationMessage,
  FlueConversationPart,
} from "@flue/sdk";
import type { BrowserContext } from "@hashintel/brunch-agent";
import type { ConversationView } from "@hashintel/brunch-agent/client";
import type {
  ConversationApprovals,
  ConversationCommand,
  ConversationEvent,
  ConversationState,
  ConversationStoreOptions,
  ConversationTools,
  FlueConversationBackendOptions,
} from "@hashintel/brunch-agent/testing/conversation-layers";

process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
process.env.BRUNCH_CHAT_THINKING = "low";
process.env.BRUNCH_DEV_DB_PATH = ":memory:";
// Scripted turns here end without a commit; the commit check has its own test.
process.env.BRUNCH_COMMIT_CHECK = "false";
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
  /** The path after the browser-calls segment: the encoded tool call id, then `/lease` or `/fail` on those requests. */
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
  const unsubscribe = observation.subscribe(() => {
    snapshots.push(structuredClone(observation.getSnapshot()));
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
    close: () => {
      unsubscribe();
      observation.close();
    },
  };
};

type Conversation = Awaited<ReturnType<typeof openConversation>>;

type RunRecord = {
  readonly toolCallId: string;
  settledAt?: number;
  outcome?: "resolved" | { readonly error: string };
  readonly controller: AbortController;
};

type BrowserCallsOptions = Parameters<typeof createInBandBrowserCalls>[0];
type IssuedCall = Parameters<
  ReturnType<typeof createInBandBrowserCalls>["run"]
>[0];

/** Runs the observed browser calls one at a time, as the panel does: each starts when the previous settles. */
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
        try {
          const call: IssuedCall = {
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: part.input,
            signal: record.controller.signal,
          };
          await calls.run(call, async () => ({
            output: await options.execute(call),
          }));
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
  conversation.observation.subscribe(scan);
  scan();
  return { runs, lane: () => lane };
};

const originalFetch = globalThis.fetch;
let application: Application;
const opened: Conversation[] = [];

beforeAll(async () => {
  globalThis.fetch = (input) => {
    const url = input instanceof Request ? input.url : String(input);
    return Promise.reject(
      new Error(
        `Unexpected fetch to ${url}: every request in this test should go to the built application in-process.`,
      ),
    );
  };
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
      (settlement) => settlement.submissionId === submissionId,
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

/** Every state a tool part was observed in, in order, with consecutive repeats collapsed. */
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

/** Every browser-call request for `toolCallId`: its claim and result, and its `/fail` and `/lease` posts. */
const wireUnder = (conversation: Conversation, toolCallId: string) => {
  const path = encodeURIComponent(toolCallId);
  return conversation.wire.filter(
    (event) => event.path === path || event.path.startsWith(`${path}/`),
  );
};

const runOf = (driver: ReturnType<typeof startDriver>, toolCallId: string) => {
  const record = driver.runs.get(toolCallId);
  if (record === undefined) {
    throw new Error(`The driver never queued browser call ${toolCallId}.`);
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

test("two calls in one step both resolve and publish their output, and the turn completes", async () => {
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
    .conversation?.messages.find((message) => message.purpose === "user");
  expect(userMessage).toBeDefined();
  expect(userMessage?.id).not.toBe(pageId);
  expect(userMessage?.id).not.toBe(idempotencyKey);
  expect(userMessage?.submissionId).toBe(admission.submissionId);

  const repeatAdmission = await sendOnce();
  expect(repeatAdmission.submissionId).toBe(admission.submissionId);
  expect(repeatAdmission.deduplicated).toBe(true);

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
      .conversation?.messages.filter((message) => message.purpose === "user"),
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

test("the conversation store carries one send and one browser call to a settled turn", async () => {
  const conversation = await conversationFor("store");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "o8-outline" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net is empty.")]),
  ]);
  const sendSpy = vi.spyOn(conversation.client, "send");
  const waitSpy = vi.spyOn(conversation.client, "wait");
  const readSpy = vi.spyOn(conversation.client, "read");
  const backend = createFlueConversationBackend({
    client: conversation.client,
    liveToolStream: {
      headers: agentOwnershipHeaders(conversation.identity),
      fetch: conversation.fetch,
    },
    tools: { clientToolNames: canonicalPetrinautClientToolNames },
    actorKey: conversation.identity.actorKey,
    fetch: conversation.fetch,
    binding: conversation.initialData.binding,
    browserCalls: {
      // Builds the result's metadata from the fields its call handed it.
      metadataFor: (_toolCallId, _output, fields) =>
        fields === undefined
          ? undefined
          : { documentRevision: { before: "revision-1" }, ...fields },
      prepareInput: () => {},
      admit: async () => ({ admitted: true }),
      acceptsRevision: () => true,
    },
  });
  // What the editor hands its call's result, apart from the output.
  const handed = { runOmitted: "no-record" } as const;
  const steps: {
    readonly at: number;
    readonly event: ConversationEvent;
    readonly commands: readonly ConversationCommand[];
  }[] = [];
  const executed: string[] = [];
  const reported: unknown[] = [];
  const store = createConversationStore({
    backend,
    tools: {
      runsInBrowser: (toolName) => browserToolFacts(toolName).automatic,
    },
    execute: async (call) => {
      executed.push(call.toolCallId);
      return { output: outline, metadata: handed };
    },
    restoreDraft: (text) => reported.push(new Error(`Restored: ${text}`)),
    report: (error) => reported.push(error),
    onStep: (event, commands) => steps.push({ at: now(), event, commands }),
  });
  try {
    await vi.waitFor(
      () => expect(store.getState().observation.phase).toBe("absent"),
      { timeout: 5_000, interval: 10 },
    );
    const messageId = `page-message-${crypto.randomUUID()}`;
    store.dispatch({ type: "sendRequested", messageId, text: "Read the net." });
    const settlement = await vi.waitFor(
      () => {
        const entry = store
          .getState()
          .observation.record?.settlements.find(({ submissionId }) =>
            store.getState().submissionsStartedHere.has(submissionId),
          );
        if (entry === undefined) {
          throw new Error("The store's submission has not settled.");
        }
        return entry;
      },
      { timeout: 20_000, interval: 10 },
    );

    const commandsOf = (type: ConversationCommand["type"]) =>
      steps.flatMap((step) =>
        step.commands
          .filter((command) => command.type === type)
          .map((command) => ({ event: step.event.type, command })),
      );
    expect(sendSpy).toHaveBeenCalledOnce();
    expect(waitSpy).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(commandsOf("submit")).toHaveLength(1);
    const admitted = steps.find((step) => step.event.type === "sendAdmitted");
    expect(admitted?.event).toEqual({
      type: "sendAdmitted",
      messageId,
      submissionId: settlement.submissionId,
    });

    // Started once, by the record showing the call waiting.
    expect(commandsOf("startCall")).toEqual([
      {
        event: "observed",
        command: {
          type: "startCall",
          call: {
            toolCallId: "o8-outline",
            toolName: "readNetOutline",
            submissionId: settlement.submissionId,
            input: {},
          },
        },
      },
    ]);
    // Claimed (after any polls the server answered before it issued the
    // call), run, and its result posted, once each.
    expect(
      wireFor(conversation, "o8-outline")
        .filter(({ method, status }) => method !== "GET" || status !== 404)
        .map(({ method, status }) => [method, status]),
    ).toEqual([
      ["GET", 200],
      ["POST", 200],
    ]);
    expect(executed).toEqual(["o8-outline"]);
    expect(reported).toEqual([]);
    expect(settlement.outcome).toBe("completed");
    expect(faux.getPendingResponseCount()).toBe(0);

    const state = store.getState();
    expect(state.sends).toEqual([]);
    // The record ties its message to the page's send by the admitted submission.
    expect(
      state.observation.record?.messages
        .filter((message) => message.purpose === "user")
        .map((message) => message.submissionId),
    ).toEqual([settlement.submissionId]);
    // The server records the output as the editor gave it, and beside it
    // the metadata built from the fields the editor handed it.
    expect(
      state.observation.record?.messages
        .flatMap((message) => message.parts)
        .find(
          (part) => "toolCallId" in part && part.toolCallId === "o8-outline",
        ),
    ).toMatchObject({
      state: "output-available",
      output: {
        brunchBrowserResult: true,
        output: outline,
        metadata: {
          documentRevision: { before: "revision-1" },
          runOmitted: "no-record",
        },
      },
    });
    const view = selectConversationStateView(state);
    expect(view.isRunning).toBe(false);
    expect(view.calls).toEqual({ "o8-outline": { status: "done" } });
    const userMessages = view.messages.filter(
      (message) => message.role === "user",
    );
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0]?.parts).toMatchObject([
      { type: "text", text: "Read the net." },
    ]);
    const reply = view.messages.at(-1);
    expect(reply).toMatchObject({
      role: "assistant",
      status: { type: "complete" },
    });
    expect(reply?.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          toolCallId: "o8-outline",
          state: "output-available",
        }),
        expect.objectContaining({ type: "text", text: "The net is empty." }),
      ]),
    );
  } finally {
    store.close();
    backend.close();
  }
}, 30_000);

/** The browser tools the page runs on its own, as the store's tools name them. */
const browserTools: ConversationTools = {
  runsInBrowser: (toolName) => browserToolFacts(toolName).automatic,
};

/** A second Flue client for `conversation` whose requests go through `fetch`. */
const clientThrough = (
  conversation: Conversation,
  fetch: typeof globalThis.fetch,
) =>
  createFlueClient({
    fetch,
    headers: agentOwnershipHeaders(conversation.identity),
    url: conversation.client.url,
  });

/**
 * A conversation store over the Flue backend, through `client`, recording
 * what it does; with `gate`, its browser calls pass that admission and the
 * store shows and answers that approval gate.
 */
const storeFor = (
  conversation: Conversation,
  client: FlueClient = conversation.client,
  execute: ConversationStoreOptions<unknown>["execute"] = async () => ({
    output: outline,
  }),
  gate?: {
    readonly admit: ReturnType<typeof createBrunchMutationAdmission>;
    readonly approvals: ConversationApprovals;
    readonly metadataFor: FlueConversationBackendOptions["browserCalls"]["metadataFor"];
  },
) => {
  const backend = createFlueConversationBackend({
    client,
    liveToolStream: {
      headers: agentOwnershipHeaders(conversation.identity),
      fetch: conversation.fetch,
    },
    tools: { clientToolNames: canonicalPetrinautClientToolNames },
    actorKey: conversation.identity.actorKey,
    fetch: conversation.fetch,
    binding: conversation.initialData.binding,
    browserCalls: {
      metadataFor: gate?.metadataFor ?? (() => undefined),
      prepareInput: () => {},
      admit: gate?.admit ?? (async () => ({ admitted: true })),
      acceptsRevision: () => true,
    },
  });
  const steps: {
    readonly event: ConversationEvent;
    readonly commands: readonly ConversationCommand[];
  }[] = [];
  const restored: string[] = [];
  const reported: unknown[] = [];
  const store = createConversationStore({
    backend,
    tools: {
      runsInBrowser: (toolName) => browserToolFacts(toolName).automatic,
    },
    execute,
    restoreDraft: (text) => restored.push(text),
    report: (error) => reported.push(error),
    onStep: (event, commands) => steps.push({ event, commands }),
    ...(gate === undefined ? {} : { approvals: gate.approvals }),
  });
  const settledHere = () =>
    vi.waitFor(
      () => {
        const entry = store
          .getState()
          .observation.record?.settlements.find(({ submissionId }) =>
            store.getState().submissionsStartedHere.has(submissionId),
          );
        if (entry === undefined) {
          throw new Error("The store's submission has not settled.");
        }
        return entry;
      },
      { timeout: 20_000, interval: 10 },
    );
  const recordedUserSubmissions = () =>
    store
      .getState()
      .observation.record?.messages.filter(
        (message) => message.purpose === "user",
      )
      .map((message) => message.submissionId);
  return {
    store,
    steps,
    restored,
    reported,
    settledHere,
    recordedUserSubmissions,
    close: () => {
      store.close();
      backend.close();
    },
  };
};

test("the store sees a first send made while its first read of the conversation is still in flight", async () => {
  const conversation = await conversationFor("store-first-read");
  faux.setResponses([fauxAssistantMessage([fauxText("Seen.")])]);
  const firstRead = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  let reads = 0;
  // The observation's first read gets its answer before the send, that the
  // conversation does not exist, but lands only after the send's admission.
  const client = clientThrough(conversation, async (input, init) => {
    const request = new Request(input, init);
    const response = await conversation.fetch(request);
    if (new URL(request.url).searchParams.get("view") === "history") {
      reads += 1;
      if (reads === 1) {
        firstRead.resolve(response.status);
        await release.promise;
      }
    }
    return response;
  });
  const { store, steps, restored, reported, settledHere, close } = storeFor(
    conversation,
    client,
  );
  try {
    expect(await firstRead.promise).toBe(404);
    expect(store.getState().observation.phase).toBe("loading");
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Hello.",
    });
    await vi.waitFor(
      () =>
        expect(steps.map(({ event }) => event.type)).toContain("sendAdmitted"),
      { timeout: 5_000, interval: 10 },
    );
    release.resolve();

    const settlement = await settledHere();
    expect(settlement.outcome).toBe("completed");
    expect(reads).toBeGreaterThanOrEqual(2);
    const view = selectConversationStateView(store.getState());
    expect(view.messages.filter(({ role }) => role === "user")).toHaveLength(1);
    expect(view.messages.at(-1)).toMatchObject({
      role: "assistant",
      parts: [expect.objectContaining({ type: "text", text: "Seen." })],
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    release.resolve();
    close();
  }
}, 30_000);

test("a send whose answer is lost is repeated once under the same delivery key and admitted with its original submission", async () => {
  const conversation = await conversationFor("store-unconfirmed");
  faux.setResponses([fauxAssistantMessage([fauxText("Sent once.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const answered: number[] = [];
  // The first send reaches the server and is answered, and the answer is lost.
  const client = clientThrough(conversation, async (input, init) => {
    const request = new Request(input, init);
    const response = await conversation.fetch(request);
    if (
      request.method === "POST" &&
      new URL(request.url).pathname === sendPath
    ) {
      answered.push(response.status);
      if (answered.length === 1) {
        await response.body?.cancel();
        throw new TypeError(
          "The network connection was lost after the server answered.",
        );
      }
    }
    return response;
  });
  const sendSpy = vi.spyOn(client, "send");
  const {
    store,
    steps,
    restored,
    reported,
    settledHere,
    recordedUserSubmissions,
    close,
  } = storeFor(conversation, client);
  try {
    const messageId = `page-message-${crypto.randomUUID()}`;
    store.dispatch({ type: "sendRequested", messageId, text: "Add a place." });
    const settlement = await settledHere();

    expect(answered).toHaveLength(2);
    expect(answered.every((status) => status >= 200 && status < 300)).toBe(
      true,
    );
    expect(sendSpy).toHaveBeenCalledTimes(2);
    const [first, repeat] = sendSpy.mock.calls.map(([options]) => options);
    expect(first?.idempotencyKey).toBe(`ai-sdk:user:${messageId}`);
    expect(repeat).toEqual(first);
    expect(sendSpy.mock.settledResults[1]?.value).toMatchObject({
      submissionId: settlement.submissionId,
      deduplicated: true,
    });

    expect(
      steps
        .filter(({ event }) => event.type.startsWith("send"))
        .map(({ event }) => event),
    ).toEqual([
      { type: "sendRequested", messageId, text: "Add a place." },
      expect.objectContaining({
        type: "sendRefused",
        messageId,
        reason: "unconfirmed",
      }),
      {
        type: "sendAdmitted",
        messageId,
        submissionId: settlement.submissionId,
      },
    ]);
    const submits = steps.flatMap(({ commands }) =>
      commands.flatMap((command) =>
        command.type === "submit" ? [command.send] : [],
      ),
    );
    expect(submits.map(({ messageId: id, state }) => [id, state])).toEqual([
      [messageId, "sending"],
      [messageId, "confirming"],
    ]);

    expect(settlement.outcome).toBe("completed");
    expect(recordedUserSubmissions()).toEqual([settlement.submissionId]);
    const state = store.getState();
    expect(state.sends).toEqual([]);
    const view = selectConversationStateView(state);
    expect(view.isRunning).toBe(false);
    expect(view.notice).toBeUndefined();
    expect(view.messages.filter(({ role }) => role === "user")).toEqual([
      expect.objectContaining({
        parts: [expect.objectContaining({ text: "Add a place." })],
      }),
    ]);
    expect(view.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "complete" },
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    close();
  }
}, 30_000);

/** The store's view, each time it changes, with when it did; with `approvals`, as that gate shows its calls. */
const viewsOf = (
  store: ReturnType<typeof storeFor>["store"],
  approvals?: ConversationApprovals,
) => {
  const views: {
    readonly at: number;
    readonly view: ReturnType<typeof selectConversationStateView>;
  }[] = [];
  const unsubscribe = store.subscribe(() =>
    views.push({
      at: now(),
      view: selectConversationStateView(store.getState(), approvals),
    }),
  );
  return { views, unsubscribe };
};

test("the store stops its reply while its browser call runs, and shows it stopped once the record settles it", async () => {
  const conversation = await conversationFor("store-stop-running");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "o9-running" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Should not be reached.")]),
  ]);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let callSignal: AbortSignal | undefined;
  const { store, steps, restored, reported, settledHere, close } = storeFor(
    conversation,
    conversation.client,
    async ({ signal }) => {
      callSignal = signal;
      entered.resolve();
      // The editor finishes its work after the Stop: `run` must post nothing.
      await release.promise;
      return { output: outline };
    },
  );
  const { views, unsubscribe } = viewsOf(store);
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Read the net.",
    });
    await entered.promise;
    await vi.waitFor(
      () =>
        expect(selectConversationStateView(store.getState())).toMatchObject({
          isRunning: true,
          mayStop: true,
          calls: { "o9-running": { status: "running" } },
        }),
      { timeout: 5_000, interval: 10 },
    );

    const stoppedAt = now();
    store.dispatch({ type: "stopRequested" });
    const pending = selectConversationStateView(store.getState());
    expect(callSignal?.aborted).toBe(true);
    expect(pending).toMatchObject({
      isRunning: true,
      mayStop: false,
      stopPending: true,
      calls: { "o9-running": { status: "ended" } },
    });
    expect(pending.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "running" },
    });

    const settlement = await settledHere();
    const settledAt = now();
    release.resolve();
    await sleep(500);
    faux.setResponses([]);

    expect(settlement.outcome).toBe("aborted");
    const stopCommands = steps.flatMap(({ event, commands }) =>
      commands
        .filter(({ type }) => type === "abortCall" || type === "stop")
        .map((command) => ({ event: event.type, command })),
    );
    expect(stopCommands).toEqual([
      {
        event: "stopRequested",
        command: { type: "abortCall", toolCallId: "o9-running" },
      },
      {
        event: "stopRequested",
        command: {
          type: "stop",
          stopId: 1,
          submissionId: settlement.submissionId,
          reason: "user",
        },
      },
    ]);
    expect(
      steps.find(({ event }) => event.type === "stopAnswered")?.event,
    ).toEqual({
      type: "stopAnswered",
      stopId: 1,
      result: "stop-requested",
    });
    // Pending from the click until the record settled the submission.
    const clearedAt = views.find(
      ({ at, view }) => at >= stoppedAt && !view.stopPending,
    )?.at;
    expect(clearedAt).toBeDefined();
    expect(clearedAt).toBeLessThanOrEqual(settledAt);
    expect(
      views
        .filter(({ at }) => at >= stoppedAt && at < (clearedAt ?? 0))
        .every(({ view }) => view.stopPending),
    ).toBe(true);

    expect(
      store
        .getState()
        .observation.record?.messages.flatMap(({ parts }) => parts)
        .find(
          (part) => "toolCallId" in part && part.toolCallId === "o9-running",
        ),
    ).toMatchObject({ state: "output-error" });
    expect(
      conversation.wire.filter(
        (event) => event.startedAt >= stoppedAt && event.method === "POST",
      ),
    ).toEqual([]);
    const view = selectConversationStateView(store.getState());
    expect(view).toMatchObject({
      isRunning: false,
      mayStop: false,
      stopPending: false,
      calls: { "o9-running": { status: "ended" } },
    });
    expect(view.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    release.resolve();
    unsubscribe();
    close();
  }
}, 30_000);

test("the store stops a reply another page started", async () => {
  const conversation = await conversationFor("store-stop-other");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "o10-elsewhere" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Should not be reached.")]),
  ]);
  // The other page: a plain client, which sends and claims nothing, so its
  // reply waits on the browser call.
  const admission = await conversation.client.send({
    message: user("Read the net."),
    initialData: conversation.initialData,
  });
  conversation.observation.refresh();
  await vi.waitFor(
    () =>
      expect(partOf(conversation, "o10-elsewhere")?.state).toBe(
        "input-available",
      ),
    { timeout: 10_000, interval: 10 },
  );

  // This page, on its own client.
  const { store, steps, restored, reported, close } = storeFor(
    conversation,
    clientThrough(conversation, conversation.fetch),
  );
  const { views, unsubscribe } = viewsOf(store);
  try {
    await vi.waitFor(
      () =>
        expect(selectConversationStateView(store.getState())).toMatchObject({
          isRunning: true,
          mayStop: true,
          stopPending: false,
        }),
      { timeout: 5_000, interval: 10 },
    );
    expect(store.getState().submissionsStartedHere.size).toBe(0);
    expect(store.getState().calls.size).toBe(0);
    // The other page's issued call shows here as held elsewhere.
    expect(
      createConversationSource(store, { tools: browserTools }).getView().calls,
    ).toEqual({ "o10-elsewhere": { status: "held-elsewhere" } });

    const stoppedAt = now();
    store.dispatch({ type: "stopRequested" });
    expect(selectConversationStateView(store.getState())).toMatchObject({
      mayStop: false,
      stopPending: true,
    });

    const settlement = await vi.waitFor(
      () => {
        const entry = store
          .getState()
          .observation.record?.settlements.find(
            ({ submissionId }) => submissionId === admission.submissionId,
          );
        if (entry === undefined) {
          throw new Error("The other page's submission has not settled.");
        }
        return entry;
      },
      { timeout: 20_000, interval: 10 },
    );
    const settledAt = now();
    await sleep(200);
    faux.setResponses([]);

    expect(settlement.outcome).toBe("aborted");
    expect(
      steps.flatMap(({ commands }) =>
        commands.filter(({ type }) => type === "stop"),
      ),
    ).toEqual([
      {
        type: "stop",
        stopId: 1,
        submissionId: admission.submissionId,
        reason: "user",
      },
    ]);
    expect(
      steps.find(({ event }) => event.type === "stopAnswered")?.event,
    ).toMatchObject({ result: "stop-requested" });
    const clearedAt = views.find(
      ({ at, view }) => at >= stoppedAt && !view.stopPending,
    )?.at;
    expect(clearedAt).toBeLessThanOrEqual(settledAt);
    // No call of the other page's was claimed from here.
    expect(
      wireFor(conversation, "o10-elsewhere").filter(
        ({ method }) => method === "POST",
      ),
    ).toEqual([]);
    const view = selectConversationStateView(store.getState());
    expect(view).toMatchObject({
      isRunning: false,
      mayStop: false,
      stopPending: false,
    });
    expect(view.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    unsubscribe();
    close();
  }
}, 30_000);

/**
 * Brunch's approval gate and admission, wired as the page wires them, with no
 * document open; every answer the gate is given is recorded with whether it
 * took it.
 */
const approvalGateFor = () => {
  const coordinator = createBrunchMutationApprovalCoordinator();
  const answers: {
    readonly kind: Parameters<ConversationApprovals["resolve"]>[1];
    readonly took: boolean;
  }[] = [];
  const approvals: ConversationApprovals = {
    ...coordinator,
    optionsFor: approvalOptionsFor,
    resolve: (toolCallId, kind) => {
      const took = coordinator.resolve(toolCallId, kind);
      answers.push({ kind, took });
      return took;
    },
  };
  return {
    coordinator,
    approvals,
    answers,
    admit: createBrunchMutationAdmission({
      approval: coordinator,
      readDefinition: () => undefined,
      netIsAsModelBuiltIt: () => false,
      forgetModelChange: () => {},
    }),
    // A read carries the revision it saw, which the server issues a change against.
    metadataFor: () => ({ documentRevision: { before: "revision-1" } }),
  };
};

/** The model reads the net, removes a place, and answers. */
const removalScript = (prefix: string) => [
  fauxAssistantMessage(
    [fauxToolCall("readNetOutline", {}, { id: `${prefix}-read` })],
    { stopReason: "toolUse" },
  ),
  fauxAssistantMessage(
    [
      fauxToolCall(
        "removePlace",
        { placeId: "place-1" },
        { id: `${prefix}-remove` },
      ),
    ],
    { stopReason: "toolUse" },
  ),
  fauxAssistantMessage([fauxText("Removed.")]),
];

const awaitingRemoval = {
  status: "awaiting-consent",
  approval: { options: ["allow-once", "allow-always", "reject-once"] },
};

test("a save awaiting consent never offers always allow under Brunch's approval gate", () => {
  const { coordinator, approvals } = approvalGateFor();
  const controller = new AbortController();
  for (const [toolCallId, toolName] of [
    ["save-1", brunchTools.appSaveNet],
    ["remove-1", "removePlace"],
  ] as const) {
    void coordinator.request({
      toolCallId,
      toolName,
      signal: controller.signal,
    });
  }
  const state: ConversationState = {
    ...initialConversationState,
    calls: new Map(
      [
        ["save-1", brunchTools.appSaveNet],
        ["remove-1", "removePlace"],
      ].map(([toolCallId = "", toolName = ""]) => [
        toolCallId,
        {
          toolCallId,
          toolName,
          submissionId: "submission-1",
          status: "running",
        },
      ]),
    ),
  };
  expect(selectConversationStateView(state, approvals).calls).toEqual({
    "save-1": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "reject-once"] },
    },
    "remove-1": awaitingRemoval,
  });

  controller.abort();
  expect(selectConversationStateView(state, approvals).calls).toEqual({
    "save-1": { status: "ended" },
    "remove-1": { status: "ended" },
  });
});

test("the store shows a removal awaiting consent, and runs it once the person allows it", async () => {
  const conversation = await conversationFor("store-approval-allowed");
  faux.setResponses(removalScript("o11"));
  const gate = approvalGateFor();
  const executed: string[] = [];
  const { store, restored, reported, settledHere, close } = storeFor(
    conversation,
    conversation.client,
    async ({ toolName }) => {
      executed.push(toolName);
      return {
        output: toolName === "removePlace" ? { applied: true } : outline,
      };
    },
    gate,
  );
  const { views, unsubscribe } = viewsOf(store, gate.approvals);
  const view = () =>
    selectConversationStateView(store.getState(), gate.approvals);
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Remove the place.",
    });
    await vi.waitFor(
      () => expect(view().calls["o11-remove"]).toEqual(awaitingRemoval),
      { timeout: 10_000, interval: 10 },
    );
    expect(view()).toMatchObject({ isRunning: true, mayStop: true });
    expect(executed).toEqual(["readNetOutline"]);

    store.respondToApproval({ toolCallId: "o11-remove", kind: "allow-once" });
    expect(gate.answers).toEqual([{ kind: "allow-once", took: true }]);
    const settlement = await settledHere();

    expect(settlement.outcome).toBe("completed");
    expect(executed).toEqual(["readNetOutline", "removePlace"]);
    // The view followed the gate: running while claimed, awaiting consent
    // while the gate held it, then running once allowed.
    const statuses = views.flatMap(({ view: { calls } }) => {
      const status = calls["o11-remove"]?.status;
      return status === undefined ? [] : [status];
    });
    expect(
      statuses.filter((status, index) => statuses[index - 1] !== status),
    ).toEqual(["waiting", "running", "awaiting-consent", "running", "done"]);
    const finalView = view();
    expect(finalView).toMatchObject({
      isRunning: false,
      calls: { "o11-remove": { status: "done" } },
    });
    expect(finalView.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "complete" },
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    unsubscribe();
    close();
  }
}, 30_000);

test("a Stop while a removal awaits consent ends it, and an answer after that changes nothing and runs nothing", async () => {
  const conversation = await conversationFor("store-approval-stopped");
  faux.setResponses(removalScript("o12"));
  const gate = approvalGateFor();
  const executed: string[] = [];
  const { store, restored, reported, settledHere, close } = storeFor(
    conversation,
    conversation.client,
    async ({ toolName }) => {
      executed.push(toolName);
      return {
        output: toolName === "removePlace" ? { applied: true } : outline,
      };
    },
    gate,
  );
  const view = () =>
    selectConversationStateView(store.getState(), gate.approvals);
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Remove the place.",
    });
    await vi.waitFor(
      () => expect(view().calls["o12-remove"]).toEqual(awaitingRemoval),
      { timeout: 10_000, interval: 10 },
    );

    const stoppedAt = now();
    store.dispatch({ type: "stopRequested" });
    expect(view()).toMatchObject({
      stopPending: true,
      calls: { "o12-remove": { status: "ended" } },
    });
    expect(gate.coordinator.approvalState("o12-remove")).toBe("refused");

    const settlement = await settledHere();
    faux.setResponses([]);
    expect(settlement.outcome).toBe("aborted");

    store.respondToApproval({ toolCallId: "o12-remove", kind: "allow-once" });
    expect(gate.answers).toEqual([{ kind: "allow-once", took: false }]);
    await sleep(300);

    expect(executed).toEqual(["readNetOutline"]);
    expect(
      wireUnder(conversation, "o12-remove").filter(
        (event) => event.startedAt >= stoppedAt && event.method === "POST",
      ),
    ).toEqual([]);
    const finalView = view();
    expect(finalView).toMatchObject({
      isRunning: false,
      stopPending: false,
      calls: { "o12-remove": { status: "ended" } },
    });
    expect(finalView.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    close();
  }
}, 30_000);

test("a removal the person denies shows their refusal to the thread, and a Stop's ending shows none", async () => {
  const conversation = await conversationFor("store-approval-denied");
  faux.setResponses(removalScript("o12-denied"));
  const gate = approvalGateFor();
  const executed: string[] = [];
  const { store, restored, reported, settledHere, close } = storeFor(
    conversation,
    conversation.client,
    async ({ toolName }) => {
      executed.push(toolName);
      return {
        output: toolName === "removePlace" ? { applied: true } : outline,
      };
    },
    gate,
  );
  const source = createConversationSource(store, {
    tools: browserTools,
    approvals: gate.approvals,
  });
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Remove the place.",
    });
    await vi.waitFor(
      () =>
        expect(source.getView().calls["o12-denied-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );

    source.actions.respondToApproval({
      toolCallId: "o12-denied-remove",
      kind: "reject-once",
    });
    expect(gate.answers).toEqual([{ kind: "reject-once", took: true }]);
    const settlement = await settledHere();

    expect(settlement.outcome).toBe("completed");
    expect(executed).toEqual(["readNetOutline"]);
    const view = source.getView();
    expect(view.calls["o12-denied-remove"]).toStrictEqual({
      status: "ended",
      approved: false,
    });
    // The thread keeps the person's refusal on the call.
    const removal = toThreadMessages(view)
      .flatMap(({ content }) => (typeof content === "string" ? [] : content))
      .find(
        (part) =>
          part.type === "tool-call" && part.toolCallId === "o12-denied-remove",
      );
    expect(removal).toMatchObject({
      approval: { id: "o12-denied-remove", approved: false },
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    close();
  }
}, 30_000);

test("a Stop right after the person allows a removal, before its admission resumes, runs nothing and posts nothing", async () => {
  const conversation = await conversationFor("store-approval-allowed-stopped");
  faux.setResponses(removalScript("o12-allowed"));
  const gate = approvalGateFor();
  const executed: string[] = [];
  const { store, restored, reported, settledHere, close } = storeFor(
    conversation,
    conversation.client,
    async ({ toolName }) => {
      executed.push(toolName);
      return {
        output: toolName === "removePlace" ? { applied: true } : outline,
      };
    },
    gate,
  );
  const view = () =>
    selectConversationStateView(store.getState(), gate.approvals);
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Remove the place.",
    });
    await vi.waitFor(
      () => expect(view().calls["o12-allowed-remove"]).toEqual(awaitingRemoval),
      { timeout: 10_000, interval: 10 },
    );

    // Both land in one task: the admission's answer reaches the call after the Stop.
    const stoppedAt = now();
    store.respondToApproval({
      toolCallId: "o12-allowed-remove",
      kind: "allow-once",
    });
    store.dispatch({ type: "stopRequested" });
    expect(gate.answers).toEqual([{ kind: "allow-once", took: true }]);

    const settlement = await settledHere();
    faux.setResponses([]);
    expect(settlement.outcome).toBe("aborted");
    await sleep(300);

    expect(executed).toEqual(["readNetOutline"]);
    expect(
      wireUnder(conversation, "o12-allowed-remove").filter(
        (event) => event.startedAt >= stoppedAt && event.method === "POST",
      ),
    ).toEqual([]);
    expect(view().calls["o12-allowed-remove"]).toStrictEqual({
      status: "ended",
    });
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    close();
  }
}, 30_000);

/** The status each view showed for `toolCallId`, in order, without repeats. */
const callStatusesIn = (
  views: readonly ConversationView[],
  toolCallId: string,
) => {
  const statuses: string[] = [];
  for (const view of views) {
    const status = view.calls[toolCallId]?.status;
    if (status !== undefined && statuses.at(-1) !== status) {
      statuses.push(status);
    }
  }
  return statuses;
};

test("a session rebuilt mid-turn stops the reply it left, asks again for a tool it always allowed, and runs nothing after it ended", async () => {
  const conversation = await conversationFor("session-rebuilt");
  // The session resolves its chat endpoint against the page's origin.
  vi.stubGlobal("window", { location: { origin: "http://brunch.test" } });
  const coordinators: ReturnType<
    typeof createBrunchMutationApprovalCoordinator
  >[] = [];
  const executed: {
    readonly session: string;
    readonly toolCallId: string;
    readonly at: number;
  }[] = [];
  const restored: string[] = [];
  const reported: unknown[] = [];
  const heldCall = "o13-second-remove";
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const sessionFor = (name: string) =>
    createConversationSession({
      connection: {
        actorKey: conversation.identity.actorKey,
        chatEndpoint: "http://brunch.test/agents/petrinaut",
        fetch: () => conversation.fetch,
      },
      binding: conversation.initialData.binding,
      tools: { clientToolNames: canonicalPetrinautClientToolNames },
      editor: {
        // A read carries the revision it saw, which the server issues a change against.
        metadataFor: () => ({ documentRevision: { before: "revision-1" } }),
        prepareInput: () => {},
        acceptsRevision: () => true,
        execute: async ({ toolCallId, toolName }) => {
          executed.push({ session: name, toolCallId, at: now() });
          if (toolCallId === heldCall) {
            entered.resolve();
            // The editor finishes after the session ended: nothing is posted.
            await release.promise;
          }
          return {
            output: toolName === "removePlace" ? { applied: true } : outline,
          };
        },
      },
      approvals: {
        createCoordinator: () => {
          const coordinator = createBrunchMutationApprovalCoordinator();
          coordinators.push(coordinator);
          return coordinator;
        },
        optionsFor: approvalOptionsFor,
        admissionFor: (coordinator) =>
          createBrunchMutationAdmission({
            approval: coordinator,
            readDefinition: () => undefined,
            netIsAsModelBuiltIt: () => false,
            forgetModelChange: () => {},
          }),
      },
      restoreDraft: (text) => restored.push(text),
      report: (error) => reported.push(error),
    });
  /** Every view `session` shows, as its source changes. */
  const viewsOfSession = (session: Awaited<ReturnType<typeof sessionFor>>) => {
    const views: ConversationView[] = [];
    session.source.subscribe(() => {
      const view = session.source.getView();
      if (views.at(-1) !== view) views.push(view);
    });
    return views;
  };
  const lastSubmission = () =>
    conversation
      .latest()
      .conversation?.messages.findLast(({ purpose }) => purpose === "user")
      ?.submissionId;

  const first = await sessionFor("first");
  let second: Awaited<ReturnType<typeof sessionFor>> | undefined;
  try {
    const firstViews = viewsOfSession(first);
    await vi.waitFor(() => expect(conversation.latest().phase).toBe("absent"), {
      timeout: 5_000,
      interval: 10,
    });

    // The first turn: the person always allows the removal.
    faux.setResponses(removalScript("o13-first"));
    first.source.actions.send({ text: "Remove place one." });
    await vi.waitFor(
      () =>
        expect(first.source.getView().calls["o13-first-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );
    first.source.actions.respondToApproval({
      toolCallId: "o13-first-remove",
      kind: "allow-always",
    });
    await vi.waitFor(
      () =>
        expect(first.source.getView()).toMatchObject({
          isRunning: false,
          calls: { "o13-first-remove": { status: "done" } },
        }),
      { timeout: 20_000, interval: 10 },
    );
    // This test's own observation opened before the conversation existed.
    conversation.observation.refresh();
    const firstSubmission = await vi.waitFor(
      () => {
        const submissionId = lastSubmission();
        if (submissionId === undefined) {
          throw new Error("The record shows no submission yet.");
        }
        return submissionId;
      },
      { timeout: 5_000, interval: 10 },
    );
    expect((await settled(conversation, firstSubmission)).outcome).toBe(
      "completed",
    );

    // A later turn of the same session: the same tool runs without asking,
    // and the editor is still running it when the session ends.
    faux.setResponses([
      fauxAssistantMessage(
        [fauxToolCall("removePlace", { placeId: "place-2" }, { id: heldCall })],
        { stopReason: "toolUse" },
      ),
      fauxAssistantMessage([fauxText("Should not be reached.")]),
    ]);
    first.source.actions.send({ text: "Remove place two." });
    await entered.promise;
    expect(callStatusesIn(firstViews, heldCall)).toEqual([
      "waiting",
      "running",
    ]);
    const secondSubmission = await vi.waitFor(
      () => {
        const submissionId = lastSubmission();
        if (submissionId === undefined || submissionId === firstSubmission) {
          throw new Error("The record shows no second submission yet.");
        }
        return submissionId;
      },
      { timeout: 5_000, interval: 10 },
    );
    expect(first.source.getView().isRunning).toBe(true);

    // The binding or editor changes: the host ends the session mid-turn and
    // builds another for the same conversation.
    const endedAt = now();
    first.end();
    const firstEndedView = first.source.getView();
    second = await sessionFor("second");
    const secondViews = viewsOfSession(second);

    // (a) The first session's leave stopped its running reply.
    const settlement = await settled(conversation, secondSubmission);
    release.resolve();
    expect(settlement.outcome).toBe("aborted");
    expect(firstEndedView.calls[heldCall]).toEqual({ status: "ended" });
    expect(coordinators[0]?.getPendingSnapshot().size).toBe(0);

    // (b) In the new session, the same tool asks again.
    await vi.waitFor(
      () =>
        expect(second?.source.getView()).toMatchObject({
          isRunning: false,
          mayStop: false,
        }),
      { timeout: 10_000, interval: 10 },
    );
    faux.setResponses(removalScript("o13-third"));
    second.source.actions.send({ text: "Remove place three." });
    await vi.waitFor(
      () =>
        expect(second?.source.getView().calls["o13-third-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );
    expect(coordinators).toHaveLength(2);
    expect(coordinators[1]?.approvalState("o13-third-remove")).toBe("awaiting");
    second.source.actions.respondToApproval({
      toolCallId: "o13-third-remove",
      kind: "allow-once",
    });
    await vi.waitFor(
      () =>
        expect(second?.source.getView()).toMatchObject({
          isRunning: false,
          calls: { "o13-third-remove": { status: "done" } },
        }),
      { timeout: 20_000, interval: 10 },
    );
    faux.setResponses([]);

    // (c) Nothing the first session started ran after it ended: its editor
    // started no call, and none of its calls posted anything.
    expect(
      executed.filter(
        ({ session, at }) => session === "first" && at >= endedAt,
      ),
    ).toEqual([]);
    expect(
      wireUnder(conversation, heldCall).filter(
        (event) => event.startedAt >= endedAt && event.method === "POST",
      ),
    ).toEqual([]);
    expect(
      executed.map(({ session, toolCallId }) => `${session} ${toolCallId}`),
    ).toEqual([
      "first o13-first-read",
      "first o13-first-remove",
      `first ${heldCall}`,
      "second o13-third-read",
      "second o13-third-remove",
    ]);
    expect(callStatusesIn(secondViews, "o13-third-remove")).toEqual([
      "waiting",
      "running",
      "awaiting-consent",
      "running",
      "done",
    ]);
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    release.resolve();
    first.end();
    second?.end();
    vi.unstubAllGlobals();
  }
}, 60_000);

/**
 * `response`'s SSE body passed on one frame at a time: `decide` sees each
 * whole frame before it goes on, may hold it by not resolving yet, and may
 * cut the body right after it, as a dropped connection would.
 */
const steeredSse = (
  response: Response,
  decide: (frame: string) => Promise<"pass" | "pass-and-cut">,
): Response => {
  if (response.body === null) return response;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const frames: string[] = [];
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (frames.length === 0) {
        // eslint-disable-next-line no-await-in-loop
        const chunk = await reader.read();
        if (chunk.done) {
          controller.close();
          return;
        }
        buffer += decoder.decode(chunk.value, { stream: true });
        const complete = buffer.split("\n\n");
        buffer = complete.pop() ?? "";
        frames.push(...complete);
      }
      const frame = frames.shift() ?? "";
      const decision = await decide(frame);
      controller.enqueue(encoder.encode(`${frame}\n\n`));
      if (decision === "pass-and-cut") {
        controller.error(new TypeError("terminated"));
        await reader.cancel();
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
};

/** Every part of the store's view for `toolCallId`. */
const viewPartsOf = (view: ConversationView, toolCallId: string) =>
  view.messages.flatMap(({ parts }) =>
    parts.filter(
      (part) => "toolCallId" in part && part.toolCallId === toolCallId,
    ),
  );

test("a live tool-input stream cut mid-input is reopened, and the input reaches the view before the record holds the call", async () => {
  const conversation = await conversationFor("live-cut");
  const toolCallId = "o14-live-cut";
  // The read waits on the page, so the reply still runs while its input
  // streams; its input, `{}`, comes in one delta after the call starts.
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: toolCallId })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net is empty.")]),
  ]);
  const startedAt = now();
  const at = () => Math.round(now() - startedAt);
  const liveRequests: {
    readonly at: number;
    readonly submissionId: string | null;
  }[] = [];
  let cutAt: number | undefined;
  // The first live stream is cut right after the frame that starts the
  // call's input, so the rest of the input comes only on a stream reopened.
  const liveFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const response = await conversation.fetch(request);
    if (!url.pathname.endsWith("/live")) return response;
    liveRequests.push({
      at: at(),
      submissionId: url.searchParams.get("submissionId"),
    });
    return steeredSse(response, async (frame) => {
      if (
        cutAt === undefined &&
        frame.includes('"tool-input-start"') &&
        frame.includes(toolCallId)
      ) {
        cutAt = at();
        return "pass-and-cut";
      }
      return "pass";
    });
  };
  // The record's frames are held from the first that names the call, so
  // the record cannot hold the call until the test lets it.
  const recordReleased = Promise.withResolvers<void>();
  let recordHeldAt: number | undefined;
  const client = clientThrough(conversation, async (input, init) => {
    const request = new Request(input, init);
    const response = await conversation.fetch(request);
    if (new URL(request.url).searchParams.get("view") !== "updates") {
      return response;
    }
    return steeredSse(response, async (frame) => {
      if (frame.includes(toolCallId)) {
        recordHeldAt ??= at();
        await recordReleased.promise;
      }
      return "pass";
    });
  });
  const executed: string[] = [];
  const { store, restored, reported, settledHere, close } = storeFor(
    { ...conversation, fetch: liveFetch },
    client,
    async (call) => {
      executed.push(call.toolCallId);
      return { output: outline };
    },
  );
  const source = createConversationSource(store, { tools: browserTools });
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Read the net.",
    });
    const shown = await vi.waitFor(
      () => {
        const parts = viewPartsOf(source.getView(), toolCallId);
        expect(parts).toEqual([
          expect.objectContaining({ state: "input-streaming", input: {} }),
        ]);
        return at();
      },
      { timeout: 10_000, interval: 5 },
    );
    // The record does not hold the call yet: its frames are held.
    expect(
      store
        .getState()
        .observation.record?.messages.some(({ parts }) =>
          parts.some(
            (part) =>
              "toolCallId" in part &&
              part.toolCallId === toolCallId &&
              part.state !== "input-streaming",
          ),
        ),
    ).toBe(false);
    expect(recordHeldAt).toBeDefined();
    // Shown after the cut, by the one stream reopened for the submission.
    expect(cutAt).toBeDefined();
    expect(shown).toBeGreaterThanOrEqual(cutAt ?? Infinity);
    expect(liveRequests).toHaveLength(2);
    expect(new Set(liveRequests.map((entry) => entry.submissionId)).size).toBe(
      1,
    );
    recordReleased.resolve();

    const settlement = await settledHere();
    expect(settlement.outcome).toBe("completed");
    expect(executed).toEqual([toolCallId]);
    // Nothing reopened the stream once its submission finished.
    expect(liveRequests).toHaveLength(2);
    const view = source.getView();
    expect(viewPartsOf(view, toolCallId)).toEqual([
      expect.objectContaining({ state: "output-available" }),
    ]);
    expect(view.calls).toEqual({ [toolCallId]: { status: "done" } });
    expect(view.messages.at(-1)?.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: "The net is empty." }),
      ]),
    );
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    recordReleased.resolve();
    close();
  }
}, 30_000);

test("the view is out of date while its observation reconnects, keeps the last record, and loses or doubles nothing", async () => {
  const conversation = await conversationFor("observation-cut");
  const toolCallId = "o15-observation-cut";
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxText("Reading the net."),
        fauxToolCall("readNetOutline", {}, { id: toolCallId }),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net is empty.")]),
  ]);
  const openBodies = new Set<ReadableStreamDefaultController<Uint8Array>>();
  let refusals = 0;
  let refused = 0;
  // A cut errors the open update stream at once, and the next `refusals`
  // attempts to reconnect fail as a lost network would.
  const client = clientThrough(conversation, async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).searchParams.get("view") !== "updates") {
      return conversation.fetch(request);
    }
    if (refusals > 0) {
      refusals -= 1;
      refused += 1;
      throw new TypeError("fetch failed");
    }
    const response = await conversation.fetch(request);
    if (response.body === null) return response;
    const reader = response.body.getReader();
    let tracked: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        tracked = controller;
        openBodies.add(controller);
      },
      async pull(controller) {
        const chunk = await reader.read();
        if (tracked === undefined || !openBodies.has(tracked)) return;
        if (chunk.done) {
          openBodies.delete(tracked);
          controller.close();
        } else {
          controller.enqueue(chunk.value);
        }
      },
      cancel(reason) {
        if (tracked !== undefined) openBodies.delete(tracked);
        return reader.cancel(reason);
      },
    });
    return new Response(body, {
      headers: response.headers,
      status: response.status,
      statusText: response.statusText,
    });
  });
  const release = Promise.withResolvers<void>();
  const executed: string[] = [];
  const { store, restored, reported, settledHere, close } = storeFor(
    conversation,
    client,
    async (call) => {
      executed.push(call.toolCallId);
      await release.promise;
      return { output: outline };
    },
  );
  const source = createConversationSource(store, { tools: browserTools });
  const startedAt = now();
  const views: {
    readonly at: number;
    readonly phase: string;
    readonly view: ConversationView;
  }[] = [];
  const unsubscribe = source.subscribe(() =>
    views.push({
      at: Math.round(now() - startedAt),
      phase: store.getState().observation.phase,
      view: source.getView(),
    }),
  );
  try {
    store.dispatch({
      type: "sendRequested",
      messageId: `page-message-${crypto.randomUUID()}`,
      text: "Read the net.",
    });
    await vi.waitFor(
      () =>
        expect(source.getView()).toMatchObject({
          outOfDate: false,
          calls: { [toolCallId]: { status: "running" } },
        }),
      { timeout: 10_000, interval: 10 },
    );
    const before = source.getView();
    expect(before.messages.at(-1)?.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: "Reading the net." }),
      ]),
    );
    const cutAt = Math.round(now() - startedAt);
    refusals = 1;
    for (const body of openBodies) body.error(new TypeError("terminated"));
    openBodies.clear();
    await vi.waitFor(() => expect(source.getView().outOfDate).toBe(true), {
      timeout: 10_000,
      interval: 5,
    });
    const outOfDate = source.getView();
    expect(store.getState().observation.phase).toBe("connecting");
    // The last record stays, each message the same object.
    expect(outOfDate.messages).toHaveLength(before.messages.length);
    outOfDate.messages.forEach((message, index) => {
      expect(message).toBe(before.messages[index]);
    });

    await vi.waitFor(() => expect(source.getView().outOfDate).toBe(false), {
      timeout: 10_000,
      interval: 10,
    });
    expect(store.getState().observation.phase).toBe("live");
    release.resolve();
    const settlement = await settledHere();
    expect(settlement.outcome).toBe("completed");

    const view = source.getView();
    expect(view.outOfDate).toBe(false);
    expect(refused).toBe(1);
    expect(executed).toEqual([toolCallId]);
    expect(view.calls).toEqual({ [toolCallId]: { status: "done" } });
    expect(new Set(view.messages.map(({ id }) => id)).size).toBe(
      view.messages.length,
    );
    expect(view.messages.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
    ]);
    const texts = view.messages
      .flatMap(({ parts }) => parts)
      .flatMap((part) => (part.type === "text" ? [part.text] : []));
    expect(texts).toEqual([
      "Read the net.",
      "Reading the net.",
      "The net is empty.",
    ]);
    expect(viewPartsOf(view, toolCallId)).toHaveLength(1);
    // From the cut: out of date while connecting, then up to date once live.
    const phases = views
      .filter(({ at }) => at >= cutAt)
      .map(({ phase, view: { outOfDate: stale } }) => `${phase} ${stale}`)
      .filter((entry, index, all) => entry !== all[index - 1]);
    expect(phases.slice(phases.indexOf("connecting true"))).toEqual([
      "connecting true",
      "live false",
    ]);
    expect(restored).toEqual([]);
    expect(reported).toEqual([]);
  } finally {
    release.resolve();
    unsubscribe();
    close();
  }
}, 30_000);
