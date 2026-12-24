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
  brunchRoutes,
  flueConversationIdWeb,
  foldCommits,
  netReaderToolNames,
} from "@hashintel/brunch-agent";
import {
  canonicalPetrinautClientToolNames,
  openSession,
  createInBandBrowserCalls,
} from "@hashintel/brunch-agent/client";
import { toThreadMessages } from "@hashintel/brunch-agent/testing/conversation-layers";
import {
  hostTurnOwnerOf,
  pendingCommentsFor,
} from "@hashintel/brunch-agent/testing/host-turns";
import {
  approvalOptionsFor,
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
} from "@hashintel/brunch-agent/ui";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import type {
  AgentConversationObservationSnapshot,
  FlueConversationMessage,
  FlueConversationPart,
} from "@flue/sdk";
import type {
  BrowserContext,
  PetrinautSubmissionContext,
} from "@hashintel/brunch-agent";
import type { ThreadView } from "@hashintel/brunch-agent/client";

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
  // A session resolves its chat endpoint against the page's origin.
  vi.stubGlobal("window", { location: { origin: "http://brunch.test" } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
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

/** What a session's editor does with a browser call. */
type ExecuteCall = Parameters<typeof openSession>[0]["editor"]["execute"];

type Coordinator = ReturnType<typeof createBrunchMutationApprovalCoordinator>;

/**
 * A page session of `conversation` opened through `openSession`, as the page
 * opens one, with Brunch's approval gate and admission and no document open.
 * It records every view its source shows, with when, what it restored or
 * reported, and every answer its gate is given, with whether the gate took it.
 */
const sessionFor = async (
  conversation: Conversation,
  {
    fetch = conversation.fetch,
    execute = async () => outline,
    contextFor,
  }: {
    /** Carries every request the session makes. */
    readonly fetch?: typeof globalThis.fetch;
    readonly execute?: ExecuteCall;
    readonly contextFor?: () => PetrinautSubmissionContext | undefined;
  } = {},
) => {
  const restored: string[] = [];
  const reported: unknown[] = [];
  const answers: {
    readonly kind: Parameters<Coordinator["resolve"]>[1];
    readonly took: boolean;
  }[] = [];
  const coordinators: Coordinator[] = [];
  const session = await openSession({
    connection: {
      actorKey: conversation.identity.actorKey,
      chatEndpoint: "http://brunch.test/agents/petrinaut",
      fetch: () => fetch,
    },
    binding: conversation.initialData.binding,
    tools: { clientToolNames: canonicalPetrinautClientToolNames },
    editor: {
      // A read carries the revision it saw, which the server issues a change against.
      metadataFor: () => ({ documentRevision: { before: "revision-1" } }),
      prepareInput: () => {},
      acceptsRevision: () => true,
      execute,
    },
    approvals: {
      createCoordinator: () => {
        const created = createBrunchMutationApprovalCoordinator();
        const coordinator: Coordinator = {
          ...created,
          resolve: (toolCallId, kind) => {
            const took = created.resolve(toolCallId, kind);
            answers.push({ kind, took });
            return took;
          },
        };
        coordinators.push(coordinator);
        return coordinator;
      },
      optionsFor: approvalOptionsFor,
      admissionFor: (approval) =>
        createBrunchMutationAdmission({
          approval,
          readDefinition: () => undefined,
          netIsAsModelBuiltIt: () => false,
          forgetModelChange: () => {},
        }),
    },
    ...(contextFor === undefined ? {} : { contextFor }),
    restoreDraft: (text) => restored.push(text),
    report: (error) => reported.push(error),
  });
  const [coordinator] = coordinators;
  if (coordinator === undefined) {
    throw new Error("The session opened without an approval coordinator.");
  }
  const views: { readonly at: number; readonly view: ThreadView }[] = [];
  session.source.subscribe(() => {
    const view = session.source.getView();
    if (views.at(-1)?.view !== view) {
      views.push({ at: now(), view });
    }
  });
  return { ...session, coordinator, views, restored, reported, answers };
};

const recordedUserSubmissions = (conversation: Conversation) =>
  conversation
    .latest()
    .conversation?.messages.filter(({ purpose }) => purpose === "user")
    .map(({ submissionId }) => submissionId);

/**
 * The settlement of the last submission the record holds, as this test's own
 * observation reads it. That observation opened before the conversation
 * existed, so it is refreshed until it shows the conversation.
 */
const lastSettlement = async (conversation: Conversation) => {
  const submissionId = await vi.waitFor(
    () => {
      if (conversation.latest().phase === "absent") {
        conversation.observation.refresh();
      }
      const last = recordedUserSubmissions(conversation)?.at(-1);
      if (last === undefined) {
        throw new Error("The record shows no submission yet.");
      }
      return last;
    },
    { timeout: 10_000, interval: 50 },
  );
  return settled(conversation, submissionId);
};

/** The status each view showed for `toolCallId`, in order, without repeats. */
const callStatusesIn = (
  views: readonly { readonly view: ThreadView }[],
  toolCallId: string,
) => {
  const statuses: string[] = [];
  for (const { view } of views) {
    const status = view.calls[toolCallId]?.status;
    if (status !== undefined && statuses.at(-1) !== status) {
      statuses.push(status);
    }
  }
  return statuses;
};

/**
 * Pending from the Stop until the record settled the submission: every view
 * from `stoppedAt` shows the Stop pending until the first that shows the reply
 * ended as stopped.
 */
const expectStopPendingUntilSettled = (
  views: readonly { readonly at: number; readonly view: ThreadView }[],
  stoppedAt: number,
) => {
  const fromStop = views.filter(({ at }) => at >= stoppedAt);
  const cleared = fromStop.findIndex(({ view }) => !view.stopPending);
  expect(cleared).toBeGreaterThan(0);
  expect(fromStop.slice(0, cleared).every(({ view }) => view.stopPending)).toBe(
    true,
  );
  expect(fromStop[cleared]?.view).toMatchObject({ isRunning: false });
  expect(fromStop[cleared]?.view.messages.at(-1)).toMatchObject({
    role: "assistant",
    status: { type: "incomplete", reason: "cancelled" },
  });
};

test("a session's committed read gives the Ledger the accepted commit once, as recorded, from the session's own observation", async () => {
  const conversation = await conversationFor("store-committed");
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall(
          "ledger_commit",
          {
            entries: [
              [
                "entity/create",
                {
                  name: "The reservoir",
                  kind: "resource",
                  origin: "stated",
                  status: "confirmed",
                },
              ],
            ],
          },
          { id: "c3b2-commit" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("Recorded the reservoir.")]),
  ]);
  const historyReads: string[] = [];
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.searchParams.get("view") === "history") {
        historyReads.push(url.pathname);
      }
      return conversation.fetch(request);
    },
  });
  type CommittedSnap = ReturnType<typeof session.committed.getSnapshot>;
  const committed: CommittedSnap[] = [session.committed.getSnapshot()];
  const unsubscribe = session.committed.subscribe(() => {
    committed.push(session.committed.getSnapshot());
  });
  try {
    session.source.actions.send({ text: "The reservoir is a resource." });
    await vi.waitFor(
      () =>
        expect(
          session.source.getView().messages.map(({ role }) => role),
        ).toEqual(["user", "assistant"]),
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);
    expect(settlement.outcome).toBe("completed");
    await vi.waitFor(
      () =>
        expect(session.committed.getSnapshot().settlements).toContainEqual(
          expect.objectContaining({ submissionId: settlement.submissionId }),
        ),
      { timeout: 5_000, interval: 10 },
    );

    // Unknown before the first read answers, then known absent, then the record.
    expect(committed.slice(0, 2)).toMatchObject([
      { phase: "loading", messages: undefined },
      { phase: "absent", messages: undefined },
    ]);
    expect(committed.at(-1)?.phase).toBe("live");

    // Each read the Ledger folds holds the commit only once the server recorded it, and once.
    const commitPartOf = (snapshot: CommittedSnap) =>
      snapshot.messages
        ?.flatMap(({ parts }) => parts)
        .find(
          (part) =>
            part.type === "dynamic-tool" && part.toolCallId === "c3b2-commit",
        );
    const folded = committed.map((snapshot) => ({
      part: commitPartOf(snapshot),
      commits: foldCommits({
        messages: snapshot.messages ?? [],
      }).commits.map(({ commitId }) => commitId),
    }));
    // The thread showed the commit's input while the model wrote it; the
    // committed read never held it before the server recorded the call.
    expect(
      session.views.some(({ view }) =>
        view.messages.some(({ parts }) =>
          parts.some(
            (part) =>
              "toolCallId" in part &&
              part.toolCallId === "c3b2-commit" &&
              part.state === "input-streaming",
          ),
        ),
      ),
    ).toBe(true);
    expect(
      new Set(
        folded.map(({ part }) =>
          part?.type === "dynamic-tool" ? part.state : undefined,
        ),
      ),
    ).toEqual(new Set([undefined, "input-available", "output-available"]));
    for (const { part, commits } of folded) {
      expect(commits).toEqual(
        part?.type === "dynamic-tool" && part.state === "output-available"
          ? ["c3b2-commit"]
          : [],
      );
    }
    expect(folded.at(-1)?.commits).toEqual(["c3b2-commit"]);
    // As recorded: a tool part of Flue's own shape, which the view renames.
    expect(commitPartOf(session.committed.getSnapshot())).toMatchObject({
      type: "dynamic-tool",
      toolName: "ledger_commit",
      state: "output-available",
      output: { status: "recorded", commitId: "c3b2-commit" },
    });
    expect(
      session.source
        .getView()
        .messages.flatMap(({ parts }) => parts)
        .find(
          (part) => "toolCallId" in part && part.toolCallId === "c3b2-commit",
        )?.type,
    ).toBe("tool-ledger_commit");
    // The session's one observation read the conversation twice: absent at
    // first, then again once the send was admitted. Nothing else read it.
    expect(historyReads).toHaveLength(2);

    const before = committed.length;
    session.end();
    expect(committed.slice(before).map(({ phase }) => phase)).toEqual([
      "closed",
    ]);
    expect(session.reported).toEqual([]);
  } finally {
    unsubscribe();
    session.end();
  }
}, 30_000);

test("a session carries one send and one browser call to a settled turn", async () => {
  const conversation = await conversationFor("store");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "o8-outline" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net is empty.")]),
  ]);
  const sendPath = new URL(conversation.client.url).pathname;
  const sends: number[] = [];
  const executed: string[] = [];
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method === "POST" &&
        new URL(request.url).pathname === sendPath
      ) {
        sends.push(now());
      }
      return conversation.fetch(request);
    },
    execute: async (call) => {
      executed.push(call.toolCallId);
      return outline;
    },
  });
  try {
    session.source.actions.send({ text: "Read the net." });
    await vi.waitFor(
      () =>
        expect(session.source.getView()).toMatchObject({
          isRunning: false,
          calls: { "o8-outline": { status: "done" } },
        }),
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);

    expect(sends).toHaveLength(1);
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
    expect(settlement.outcome).toBe("completed");
    expect(faux.getPendingResponseCount()).toBe(0);
    expect(recordedUserSubmissions(conversation)).toEqual([
      settlement.submissionId,
    ]);
    // The server records the output as the editor gave it, and beside it
    // the metadata the page built for its call.
    expect(partOf(conversation, "o8-outline")).toMatchObject({
      state: "output-available",
      output: {
        brunchBrowserResult: true,
        output: outline,
        metadata: { documentRevision: { before: "revision-1" } },
      },
    });

    const view = session.source.getView();
    const userMessages = view.messages.filter(
      (message) => message.role === "user",
    );
    expect(userMessages).toHaveLength(1);
    expect(userMessages[0]?.sendState).toBeUndefined();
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
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

test("a session sees a first send made while its first read of the conversation is still in flight", async () => {
  const conversation = await conversationFor("store-first-read");
  faux.setResponses([fauxAssistantMessage([fauxText("Seen.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const firstRead = Promise.withResolvers<number>();
  const sendAnswered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let reads = 0;
  // The observation's first read gets its answer before the send, that the
  // conversation does not exist, but lands only after the send's admission.
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const response = await conversation.fetch(request);
      if (url.searchParams.get("view") === "history") {
        reads += 1;
        if (reads === 1) {
          firstRead.resolve(response.status);
          await release.promise;
        }
      } else if (
        request.method === "POST" &&
        url.pathname === sendPath &&
        response.ok
      ) {
        sendAnswered.resolve();
      }
      return response;
    },
  });
  try {
    expect(await firstRead.promise).toBe(404);
    session.source.actions.send({ text: "Hello." });
    await sendAnswered.promise;
    // Lets the admission reach the session before the read lands.
    await sleep(50);
    release.resolve();

    await vi.waitFor(
      () => {
        const view = session.source.getView();
        expect(view.isRunning).toBe(false);
        expect(view.messages.at(-1)).toMatchObject({
          role: "assistant",
          parts: [expect.objectContaining({ type: "text", text: "Seen." })],
        });
      },
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);
    expect(settlement.outcome).toBe("completed");
    expect(reads).toBeGreaterThanOrEqual(2);
    const view = session.source.getView();
    expect(view.messages.filter(({ role }) => role === "user")).toHaveLength(1);
    expect(view.messages.at(-1)).toMatchObject({
      role: "assistant",
      parts: [expect.objectContaining({ type: "text", text: "Seen." })],
    });
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    release.resolve();
    session.end();
  }
}, 30_000);

test("a send whose answer is lost is repeated once under the same delivery key and admitted with its original submission", async () => {
  const conversation = await conversationFor("store-unconfirmed");
  faux.setResponses([fauxAssistantMessage([fauxText("Sent once.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const answered: number[] = [];
  const attempts: unknown[] = [];
  let secondBody: unknown;
  // The first send reaches the server and is answered, and the answer is lost.
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== sendPath
      ) {
        return conversation.fetch(request);
      }
      attempts.push(await request.clone().json());
      const response = await conversation.fetch(request);
      answered.push(response.status);
      if (answered.length === 1) {
        await response.body?.cancel();
        throw new TypeError(
          "The network connection was lost after the server answered.",
        );
      }
      secondBody = await response.clone().json();
      return response;
    },
  });
  try {
    session.source.actions.send({ text: "Add a place." });
    const optimistic = session.source
      .getView()
      .messages.find(({ role }) => role === "user");
    expect(optimistic).toMatchObject({ sendState: "sending" });
    await vi.waitFor(
      () => {
        const view = session.source.getView();
        expect(view.isRunning).toBe(false);
        expect(view.messages.at(-1)).toMatchObject({
          role: "assistant",
          parts: [
            expect.objectContaining({ type: "text", text: "Sent once." }),
          ],
        });
      },
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);

    expect(settlement.outcome).toBe("completed");
    expect(answered).toHaveLength(2);
    expect(answered.every((status) => status >= 200 && status < 300)).toBe(
      true,
    );
    expect(attempts).toHaveLength(2);
    expect(attempts[0]).toMatchObject({
      idempotencyKey: `ai-sdk:user:${optimistic?.id}`,
    });
    expect(attempts[1]).toEqual(attempts[0]);
    expect(secondBody).toMatchObject({
      submissionId: settlement.submissionId,
      deduplicated: true,
    });
    expect(recordedUserSubmissions(conversation)).toEqual([
      settlement.submissionId,
    ]);

    const view = session.source.getView();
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
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

const versionLoadAt = (id: string) => ({
  id,
  decisionTime: "2026-12-22T10:00:00.000Z",
});

/** The recorded comment signals, as Flue holds them. */
const commentSignals = (conversation: Conversation) =>
  (conversation.latest().conversation?.messages ?? []).filter(
    ({ signal }) => signal?.tagName === "brunch.ledger-comments",
  );

/** The settlement of the last comment signal the record holds, refreshing until it shows one. */
const commentsSettlement = async (conversation: Conversation) => {
  const submissionId = await vi.waitFor(
    () => {
      if (conversation.latest().phase === "absent") {
        conversation.observation.refresh();
      }
      const last = commentSignals(conversation).at(-1)?.submissionId;
      if (last === undefined) {
        throw new Error("The record shows no comment signal yet.");
      }
      return last;
    },
    { timeout: 10_000, interval: 50 },
  );
  return settled(conversation, submissionId);
};

test("the Ledger's comments go through the session's sender as the comment signal, answered on admission while the reply runs", async () => {
  const conversation = await conversationFor("host-comments");
  const reply = Promise.withResolvers<void>();
  faux.setResponses([
    async () => {
      await reply.promise;
      return fauxAssistantMessage([fauxText("Noted.")]);
    },
  ]);
  const session = await sessionFor(conversation, {
    contextFor: () => ({ versionLoad: versionLoadAt("load-1") }),
  });
  const comments = pendingCommentsFor({}, conversation.identity.conversationId);
  try {
    const first = comments.add({ records: ["e1"], text: "Two crews." });
    comments.send(session.send);
    expect(comments.get().sending).toBe("pending");
    const later = comments.add({ records: ["e2"], text: "Only in winter." });
    // Admitted while the reply is still held open: only the sent batch goes.
    await vi.waitFor(() => expect(comments.get().sending).toBe("idle"), {
      timeout: 10_000,
      interval: 10,
    });
    expect(comments.get().comments).toEqual([later]);
    expect(session.source.getView().isRunning).toBe(true);
    conversation.observation.refresh();
    const [signal] = await vi.waitFor(
      () => {
        const signals = commentSignals(conversation);
        expect(signals).toHaveLength(1);
        return signals;
      },
      { timeout: 10_000, interval: 10 },
    );
    expect(signal).toMatchObject({
      role: "system",
      signal: {
        tagName: "brunch.ledger-comments",
        attributes: {
          "version-load-id": "load-1",
          "version-load-decision-time": "2026-12-22T10:00:00.000Z",
        },
      },
    });
    expect(
      signal?.parts.flatMap((part) =>
        part.type === "text" ? [JSON.parse(part.text) as unknown] : [],
      ),
    ).toEqual([{ comments: [first] }]);
    // The session shows the recorded signal as the person's comments.
    expect(
      session.source.getView().messages.find(({ role }) => role === "user"),
    ).toMatchObject({ metadata: { ledgerComments: true } });

    reply.resolve();
    const settlement = await commentsSettlement(conversation);
    expect(settlement.outcome).toBe("completed");
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    reply.resolve();
    session.end();
  }
}, 30_000);

test("the Ledger's unconfirmed comments are retried under the same key, payload and version load after a host update, and admitted once", async () => {
  const conversation = await conversationFor("host-comments-unconfirmed");
  faux.setResponses([fauxAssistantMessage([fauxText("Noted once.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const attempts: unknown[] = [];
  const answers: unknown[] = [];
  let versionLoad = versionLoadAt("load-1");
  // Both the send and its automatic repeat reach the server, and both answers are lost.
  const session = await sessionFor(conversation, {
    contextFor: () => ({ versionLoad }),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== sendPath
      ) {
        return conversation.fetch(request);
      }
      attempts.push(await request.clone().json());
      const response = await conversation.fetch(request);
      if (attempts.length <= 2) {
        await response.body?.cancel();
        throw new TypeError(
          "The network connection was lost after the server answered.",
        );
      }
      answers.push(await response.clone().json());
      return response;
    },
  });
  const comments = pendingCommentsFor({}, conversation.identity.conversationId);
  try {
    const first = comments.add({ records: ["e1"], text: "Two crews." });
    comments.send(session.send);
    await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"), {
      timeout: 10_000,
      interval: 10,
    });
    expect(attempts).toHaveLength(2);
    expect(session.restored).toEqual([]);

    // The host moves on: another version load, another comment.
    versionLoad = versionLoadAt("load-2");
    const later = comments.add({ records: ["e2"], text: "Only in winter." });
    expect((await commentsSettlement(conversation)).outcome).toBe("completed");
    comments.send(session.send);
    await vi.waitFor(() => expect(comments.get().sending).toBe("idle"), {
      timeout: 10_000,
      interval: 10,
    });
    expect(comments.get().comments).toEqual([later]);
    expect(attempts).toHaveLength(3);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[2]).toEqual(attempts[0]);
    // The first send's payload and version load, though the host has moved on.
    expect(
      (attempts[0] as { readonly idempotencyKey: string }).idempotencyKey,
    ).toMatch(/^ai-sdk:signal:/);
    expect(attempts[0]).toMatchObject({
      kind: "signal",
      tagName: "brunch.ledger-comments",
      attributes: { "version-load-id": "load-1" },
    });
    expect(JSON.parse((attempts[0] as { readonly body: string }).body)).toEqual(
      { comments: [first] },
    );
    expect(answers).toEqual([expect.objectContaining({ deduplicated: true })]);
    conversation.observation.refresh();
    await vi.waitFor(
      () => expect(commentSignals(conversation)).toHaveLength(1),
      { timeout: 10_000, interval: 10 },
    );
  } finally {
    session.end();
  }
}, 30_000);

test("an experiment's results refused outright are sent again under the first payload and version load, and a later send of them is answered without a request", async () => {
  const conversation = await conversationFor("host-results-refused");
  faux.setResponses([fauxAssistantMessage([fauxText("Interpreted.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const attempts: unknown[] = [];
  let reads = 0;
  const contextFor = () => {
    reads += 1;
    return { versionLoad: versionLoadAt(`load-${reads}`) };
  };
  // The server refuses the first two sends outright, before admitting anything.
  const session = await sessionFor(conversation, {
    contextFor,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== sendPath
      ) {
        return conversation.fetch(request);
      }
      attempts.push(await request.clone().json());
      if (attempts.length <= 2) {
        return Response.json({ error: "Refused." }, { status: 400 });
      }
      return conversation.fetch(request);
    },
  });
  const results = { messageId: "result-summary", text: "Results" } as const;
  try {
    await expect(session.send(results)).resolves.toBe("not-admitted");
    await expect(
      session.send({ ...results, text: "Results, changed" }),
    ).resolves.toBe("not-admitted");
    await expect(session.send(results)).resolves.toBe("admitted");
    expect(attempts).toHaveLength(3);
    expect(attempts[0]).toMatchObject({
      idempotencyKey: "ai-sdk:user:result-summary",
    });
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[2]).toEqual(attempts[0]);
    expect(JSON.stringify(attempts[0])).toContain("load-1");
    expect(reads).toBe(1);
    expect((await lastSettlement(conversation)).outcome).toBe("completed");
  } finally {
    session.end();
  }
  // The ended session sends nothing more and reads no context.
  await expect(session.send(results)).resolves.toBe("admitted");
  await expect(
    session.send({ ...results, messageId: "result-summary-2" }),
  ).resolves.toBe("not-admitted");
  expect(attempts).toHaveLength(3);
  expect(reads).toBe(1);
}, 30_000);

test("a host turn whose session ends as its row appears is answered unconfirmed when its request goes out", async () => {
  const conversation = await conversationFor("host-results-ended");
  faux.setResponses([fauxAssistantMessage([fauxText("Interpreted.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const posts: Request[] = [];
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method === "POST" &&
        new URL(request.url).pathname === sendPath
      ) {
        posts.push(request);
      }
      return conversation.fetch(request);
    },
  });
  const unsubscribe = session.source.subscribe(() => {
    const shown = session.source
      .getView()
      .messages.some(({ id }) => id === "result-summary");
    if (!shown) return;
    unsubscribe();
    session.end();
  });
  const outcome = await session.send({
    messageId: "result-summary",
    text: "Results",
  });
  await vi.waitFor(() => expect(posts.length).toBeGreaterThan(0), {
    timeout: 10_000,
    interval: 10,
  });
  expect(outcome).toBe("unconfirmed");
}, 30_000);

test("a thread retry of unconfirmed comments asked for as the session ends never goes out", async () => {
  const conversation = await conversationFor("host-comments-retry-ended");
  faux.setResponses([fauxAssistantMessage([fauxText("Noted.")])]);
  const sendPath = new URL(conversation.client.url).pathname;
  const posts: string[] = [];
  let ended = false;
  const session = await sessionFor(conversation, {
    contextFor: () => ({ versionLoad: versionLoadAt("load-1") }),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== sendPath
      ) {
        return conversation.fetch(request);
      }
      posts.push(ended ? "ended" : "active");
      const response = await conversation.fetch(request);
      await response.body?.cancel();
      throw new TypeError(
        "The network connection was lost after the server answered.",
      );
    },
  });
  const comments = pendingCommentsFor({}, conversation.identity.conversationId);
  comments.add({ records: ["e1"], text: "Two crews." });
  const unsubscribe = session.source.subscribe(() => {
    const batch = session.source
      .getView()
      .messages.find(
        (message) =>
          message.role === "user" && message.sendState === "unconfirmed",
      );
    if (batch === undefined) return;
    unsubscribe();
    session.source.actions.retrySend(batch.id);
    session.end();
    ended = true;
  });
  comments.send(session.send);
  await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"), {
    timeout: 10_000,
    interval: 10,
  });
  expect(ended).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(posts).toEqual(["active", "active"]);
}, 30_000);

/**
 * Records every send this session's POSTs carry. While `lost()` holds, the
 * POST never reaches the server and its answer is lost, so nothing is
 * admitted and the session cannot tell whether it arrived.
 */
const recordedSends = (
  conversation: Conversation,
  posts: unknown[],
  lost: () => boolean,
): typeof globalThis.fetch => {
  const sendPath = new URL(conversation.client.url).pathname;
  return async (input, init) => {
    const request = new Request(input, init);
    if (
      request.method !== "POST" ||
      new URL(request.url).pathname !== sendPath
    ) {
      return conversation.fetch(request);
    }
    posts.push(await request.clone().json());
    if (lost()) {
      throw new TypeError("The network connection was lost.");
    }
    return conversation.fetch(request);
  };
};

/** Counts the host context reads, each returning the version load it is given. */
const countedContext = (id: string) => {
  const counted = {
    reads: 0,
    contextFor: () => {
      counted.reads += 1;
      return { versionLoad: versionLoadAt(id) };
    },
  };
  return counted;
};

test("the Ledger's comments an ended session could not confirm are resent by their owner's next session under the same key, and no other owner sees or sends them", async () => {
  const conversation = await conversationFor("host-comments-owner");
  faux.setResponses([
    fauxAssistantMessage([fauxText("Noted the other owner's comment.")]),
    fauxAssistantMessage([fauxText("Noted once.")]),
  ]);
  const { conversationId, actorKey } = conversation.identity;
  const chatEndpoint = "http://brunch.test/agents/petrinaut";
  const owner = hostTurnOwnerOf({ actorKey, chatEndpoint }, conversationId);
  // The editor, by its object: another editor of the same net is another.
  const editor = {};

  // A's session sends the batch; neither POST reaches the server.
  const firstPosts: unknown[] = [];
  const firstContext = countedContext("load-1");
  const first = await sessionFor(conversation, {
    contextFor: firstContext.contextFor,
    fetch: recordedSends(conversation, firstPosts, () => true),
  });
  const comments = pendingCommentsFor(editor, owner);
  const comment = comments.add({ records: ["e1"], text: "Two crews." });
  try {
    comments.send(first.send);
    await vi.waitFor(() => expect(comments.get().sending).toBe("uncertain"), {
      timeout: 10_000,
      interval: 10,
    });
  } finally {
    first.end();
  }
  expect(firstPosts).toHaveLength(2);
  expect(firstPosts[1]).toEqual(firstPosts[0]);
  expect(firstContext.reads).toBe(1);

  // No other owner, nor another editor, sees A's batch or can send it.
  const others = [
    hostTurnOwnerOf(
      { actorKey: "another-actor", chatEndpoint },
      conversationId,
    ),
    hostTurnOwnerOf(
      { actorKey, legacyActorHeader: true, chatEndpoint },
      conversationId,
    ),
    hostTurnOwnerOf(
      { actorKey, chatEndpoint: "http://elsewhere.test/agents/petrinaut" },
      conversationId,
    ),
    hostTurnOwnerOf({ actorKey, chatEndpoint }, `${conversationId}:cleared`),
  ];
  for (const other of others) {
    expect(pendingCommentsFor(editor, other).get()).toEqual({
      comments: [],
      sending: "idle",
    });
  }
  expect(pendingCommentsFor({}, owner).get()).toEqual({
    comments: [],
    sending: "idle",
  });

  // Another owner's own comment goes as a turn of its own, under its own key
  // and the host's current version load, carrying nothing of A's.
  const otherPosts: unknown[] = [];
  const otherContext = countedContext("load-2");
  const otherSession = await sessionFor(conversation, {
    contextFor: otherContext.contextFor,
    fetch: recordedSends(conversation, otherPosts, () => false),
  });
  const theirs = pendingCommentsFor(editor, others[0] ?? "");
  try {
    const theirComment = theirs.add({ records: ["e2"], text: "One crew." });
    theirs.send(otherSession.send);
    await vi.waitFor(() => expect(theirs.get().sending).toBe("idle"), {
      timeout: 10_000,
      interval: 10,
    });
    expect((await commentsSettlement(conversation)).outcome).toBe("completed");
    expect(otherPosts).toHaveLength(1);
    expect(otherPosts[0]).toMatchObject({
      kind: "signal",
      attributes: { "version-load-id": "load-2" },
    });
    expect(
      (otherPosts[0] as { readonly idempotencyKey: string }).idempotencyKey,
    ).not.toBe(
      (firstPosts[0] as { readonly idempotencyKey: string }).idempotencyKey,
    );
    expect(
      JSON.parse((otherPosts[0] as { readonly body: string }).body),
    ).toEqual({ comments: [theirComment] });
    expect(otherContext.reads).toBe(1);
    expect(otherSession.restored).toEqual([]);
  } finally {
    otherSession.end();
  }

  // A returns: its next session sends the batch under the same idempotency key
  // with the host's current version load.
  const againPosts: unknown[] = [];
  const againContext = countedContext("load-3");
  const again = await sessionFor(conversation, {
    contextFor: againContext.contextFor,
    fetch: recordedSends(conversation, againPosts, () => false),
  });
  try {
    pendingCommentsFor(editor, owner).send(again.send);
    await vi.waitFor(() => expect(comments.get().sending).toBe("idle"), {
      timeout: 10_000,
      interval: 10,
    });
    expect(comments.get().comments).toEqual([]);
    expect(againPosts).toHaveLength(1);
    expect(againPosts[0]).toMatchObject({
      kind: "signal",
      tagName: "brunch.ledger-comments",
      idempotencyKey: (firstPosts[0] as { readonly idempotencyKey: string })
        .idempotencyKey,
      body: (firstPosts[0] as { readonly body: string }).body,
      attributes: { "version-load-id": "load-3" },
    });
    expect(
      JSON.parse((firstPosts[0] as { readonly body: string }).body),
    ).toEqual({ comments: [comment] });
    expect(againContext.reads).toBe(1);
    expect((await commentsSettlement(conversation)).outcome).toBe("completed");
    expect(commentSignals(conversation)).toHaveLength(2);
    expect(again.restored).toEqual([]);
    expect(first.restored).toEqual([]);
  } finally {
    again.end();
  }
}, 30_000);

const abortPosts = (requests: readonly Request[]) =>
  requests.filter(
    ({ method, url }) =>
      method === "POST" && new URL(url).pathname.endsWith("/abort"),
  );

test("a session stops its reply while its browser call runs, and shows it stopped once the record settles it", async () => {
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
  const requests: Request[] = [];
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      return conversation.fetch(request);
    },
    execute: async ({ signal }) => {
      callSignal = signal;
      entered.resolve();
      // The editor finishes its work after the Stop: `run` must post nothing.
      await release.promise;
      return outline;
    },
  });
  try {
    session.source.actions.send({ text: "Read the net." });
    await entered.promise;
    await vi.waitFor(
      () =>
        expect(session.source.getView()).toMatchObject({
          isRunning: true,
          mayStop: true,
          calls: { "o9-running": { status: "running" } },
        }),
      { timeout: 5_000, interval: 10 },
    );

    const stoppedAt = now();
    session.source.actions.stop();
    const pending = session.source.getView();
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

    const settlement = await lastSettlement(conversation);
    await vi.waitFor(
      () => expect(session.source.getView().stopPending).toBe(false),
      { timeout: 10_000, interval: 10 },
    );
    release.resolve();
    await sleep(500);
    faux.setResponses([]);

    expect(settlement.outcome).toBe("aborted");
    expect(abortPosts(requests)).toHaveLength(1);
    expectStopPendingUntilSettled(session.views, stoppedAt);
    expect(partOf(conversation, "o9-running")).toMatchObject({
      state: "output-error",
    });
    expect(
      conversation.wire.filter(
        (event) => event.startedAt >= stoppedAt && event.method === "POST",
      ),
    ).toEqual([]);
    const view = session.source.getView();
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
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    release.resolve();
    session.end();
  }
}, 30_000);

test("a session stops a reply another page started", async () => {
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

  // This page, with a session of its own.
  const requests: Request[] = [];
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      return conversation.fetch(request);
    },
  });
  try {
    await vi.waitFor(
      () =>
        expect(session.source.getView()).toMatchObject({
          isRunning: true,
          mayStop: true,
          stopPending: false,
          // The other page's issued call shows here as held elsewhere.
          calls: { "o10-elsewhere": { status: "held-elsewhere" } },
        }),
      { timeout: 5_000, interval: 10 },
    );

    const stoppedAt = now();
    session.source.actions.stop();
    expect(session.source.getView()).toMatchObject({
      mayStop: false,
      stopPending: true,
    });

    const settlement = await settled(conversation, admission.submissionId);
    await vi.waitFor(
      () => expect(session.source.getView().stopPending).toBe(false),
      { timeout: 10_000, interval: 10 },
    );
    await sleep(200);
    faux.setResponses([]);

    expect(settlement.outcome).toBe("aborted");
    expect(abortPosts(requests)).toHaveLength(1);
    expectStopPendingUntilSettled(session.views, stoppedAt);
    // No call of the other page's was claimed from here.
    expect(
      wireFor(conversation, "o10-elsewhere").filter(
        ({ method }) => method === "POST",
      ),
    ).toEqual([]);
    const view = session.source.getView();
    expect(view).toMatchObject({
      isRunning: false,
      mayStop: false,
      stopPending: false,
    });
    expect(view.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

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

/** A session whose editor records the tools it runs, and a removal applies. */
const removalSessionFor = async (conversation: Conversation) => {
  const executed: string[] = [];
  const session = await sessionFor(conversation, {
    execute: async ({ toolName }) => {
      executed.push(toolName);
      return toolName === "removePlace" ? { applied: true } : outline;
    },
  });
  return { ...session, executed };
};

test("a session shows a removal awaiting consent, and runs it once the person allows it", async () => {
  const conversation = await conversationFor("store-approval-allowed");
  faux.setResponses(removalScript("o11"));
  const session = await removalSessionFor(conversation);
  try {
    session.source.actions.send({ text: "Remove the place." });
    await vi.waitFor(
      () =>
        expect(session.source.getView().calls["o11-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );
    expect(session.source.getView()).toMatchObject({
      isRunning: true,
      mayStop: true,
    });
    expect(session.executed).toEqual(["readNetOutline"]);

    session.source.actions.respondToApproval({
      toolCallId: "o11-remove",
      kind: "allow-once",
    });
    expect(session.answers).toEqual([{ kind: "allow-once", took: true }]);
    await vi.waitFor(
      () => expect(session.source.getView().isRunning).toBe(false),
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);

    expect(settlement.outcome).toBe("completed");
    expect(session.executed).toEqual(["readNetOutline", "removePlace"]);
    // The view followed the gate: running while claimed, awaiting consent
    // while the gate held it, then running once allowed.
    expect(callStatusesIn(session.views, "o11-remove")).toEqual([
      "waiting",
      "running",
      "awaiting-consent",
      "running",
      "done",
    ]);
    const finalView = session.source.getView();
    expect(finalView).toMatchObject({
      isRunning: false,
      calls: { "o11-remove": { status: "done" } },
    });
    expect(finalView.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "complete" },
    });
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

test("a Stop while a removal awaits consent ends it, and an answer after that changes nothing and runs nothing", async () => {
  const conversation = await conversationFor("store-approval-stopped");
  faux.setResponses(removalScript("o12"));
  const session = await removalSessionFor(conversation);
  try {
    session.source.actions.send({ text: "Remove the place." });
    await vi.waitFor(
      () =>
        expect(session.source.getView().calls["o12-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );

    const stoppedAt = now();
    session.source.actions.stop();
    expect(session.source.getView()).toMatchObject({
      stopPending: true,
      calls: { "o12-remove": { status: "ended" } },
    });
    expect(session.coordinator.approvalState("o12-remove")).toBe("refused");

    const settlement = await lastSettlement(conversation);
    faux.setResponses([]);
    expect(settlement.outcome).toBe("aborted");
    await vi.waitFor(
      () => expect(session.source.getView().stopPending).toBe(false),
      { timeout: 10_000, interval: 10 },
    );

    session.source.actions.respondToApproval({
      toolCallId: "o12-remove",
      kind: "allow-once",
    });
    expect(session.answers).toEqual([{ kind: "allow-once", took: false }]);
    await sleep(300);

    expect(session.executed).toEqual(["readNetOutline"]);
    expect(
      wireUnder(conversation, "o12-remove").filter(
        (event) => event.startedAt >= stoppedAt && event.method === "POST",
      ),
    ).toEqual([]);
    const finalView = session.source.getView();
    expect(finalView).toMatchObject({
      isRunning: false,
      stopPending: false,
      calls: { "o12-remove": { status: "ended" } },
    });
    expect(finalView.messages.at(-1)).toMatchObject({
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

test("a removal the person denies shows their refusal to the thread, and a Stop's ending shows none", async () => {
  const conversation = await conversationFor("store-approval-denied");
  faux.setResponses(removalScript("o12-denied"));
  const session = await removalSessionFor(conversation);
  try {
    session.source.actions.send({ text: "Remove the place." });
    await vi.waitFor(
      () =>
        expect(session.source.getView().calls["o12-denied-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );

    session.source.actions.respondToApproval({
      toolCallId: "o12-denied-remove",
      kind: "reject-once",
    });
    expect(session.answers).toEqual([{ kind: "reject-once", took: true }]);
    await vi.waitFor(
      () => expect(session.source.getView().isRunning).toBe(false),
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);

    expect(settlement.outcome).toBe("completed");
    expect(session.executed).toEqual(["readNetOutline"]);
    const view = session.source.getView();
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
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

test("a Stop right after the person allows a removal, before its admission resumes, runs nothing and posts nothing", async () => {
  const conversation = await conversationFor("store-approval-allowed-stopped");
  faux.setResponses(removalScript("o12-allowed"));
  const session = await removalSessionFor(conversation);
  try {
    session.source.actions.send({ text: "Remove the place." });
    await vi.waitFor(
      () =>
        expect(session.source.getView().calls["o12-allowed-remove"]).toEqual(
          awaitingRemoval,
        ),
      { timeout: 10_000, interval: 10 },
    );

    // Both land in one task: the admission's answer reaches the call after the Stop.
    const stoppedAt = now();
    session.source.actions.respondToApproval({
      toolCallId: "o12-allowed-remove",
      kind: "allow-once",
    });
    session.source.actions.stop();
    expect(session.answers).toEqual([{ kind: "allow-once", took: true }]);

    const settlement = await lastSettlement(conversation);
    faux.setResponses([]);
    expect(settlement.outcome).toBe("aborted");
    await vi.waitFor(
      () => expect(session.source.getView().stopPending).toBe(false),
      { timeout: 10_000, interval: 10 },
    );
    await sleep(300);

    expect(session.executed).toEqual(["readNetOutline"]);
    expect(
      wireUnder(conversation, "o12-allowed-remove").filter(
        (event) => event.startedAt >= stoppedAt && event.method === "POST",
      ),
    ).toEqual([]);
    expect(session.source.getView().calls["o12-allowed-remove"]).toStrictEqual({
      status: "ended",
    });
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    session.end();
  }
}, 30_000);

test("a session rebuilt mid-turn stops the reply it left, asks again for a tool it always allowed, and runs nothing after it ended", async () => {
  const conversation = await conversationFor("session-rebuilt");
  const executed: {
    readonly session: string;
    readonly toolCallId: string;
    readonly at: number;
  }[] = [];
  const heldCall = "o13-second-remove";
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const sessionNamed = (name: string) =>
    sessionFor(conversation, {
      execute: async ({ toolCallId, toolName }) => {
        executed.push({ session: name, toolCallId, at: now() });
        if (toolCallId === heldCall) {
          entered.resolve();
          // The editor finishes after the session ended: nothing is posted.
          await release.promise;
        }
        return toolName === "removePlace" ? { applied: true } : outline;
      },
    });
  const lastSubmission = () => recordedUserSubmissions(conversation)?.at(-1);

  const first = await sessionNamed("first");
  let second: Awaited<ReturnType<typeof sessionNamed>> | undefined;
  try {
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
    const firstSettlement = await lastSettlement(conversation);
    expect(firstSettlement.outcome).toBe("completed");
    const firstSubmission = firstSettlement.submissionId;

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
    expect(callStatusesIn(first.views, heldCall)).toEqual([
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
    second = await sessionNamed("second");

    // (a) The first session's leave stopped its running reply.
    const settlement = await settled(conversation, secondSubmission);
    release.resolve();
    expect(settlement.outcome).toBe("aborted");
    expect(firstEndedView.calls[heldCall]).toEqual({ status: "ended" });
    expect(first.coordinator.getPendingSnapshot().size).toBe(0);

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
    expect(second.coordinator).not.toBe(first.coordinator);
    expect(second.coordinator.approvalState("o13-third-remove")).toBe(
      "awaiting",
    );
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
    expect(callStatusesIn(second.views, "o13-third-remove")).toEqual([
      "waiting",
      "running",
      "awaiting-consent",
      "running",
      "done",
    ]);
    for (const session of [first, second]) {
      expect(session.restored).toEqual([]);
      expect(session.reported).toEqual([]);
    }
  } finally {
    release.resolve();
    first.end();
    second?.end();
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

/** Every part of `view` for `toolCallId`. */
const viewPartsOf = (view: ThreadView, toolCallId: string) =>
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
  const recordReleased = Promise.withResolvers<void>();
  let recordHeldAt: number | undefined;
  const executed: string[] = [];
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const response = await conversation.fetch(request);
      // The first live stream is cut right after the frame that starts the
      // call's input, so the rest of the input comes only on a stream reopened.
      if (url.pathname.endsWith("/live")) {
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
      }
      // The record's frames are held from the first that names the call, so
      // the record cannot hold the call until the test lets it.
      if (url.searchParams.get("view") === "updates") {
        return steeredSse(response, async (frame) => {
          if (frame.includes(toolCallId)) {
            recordHeldAt ??= at();
            await recordReleased.promise;
          }
          return "pass";
        });
      }
      return response;
    },
    execute: async (call) => {
      executed.push(call.toolCallId);
      return outline;
    },
  });
  try {
    session.source.actions.send({ text: "Read the net." });
    const shown = await vi.waitFor(
      () => {
        const parts = viewPartsOf(session.source.getView(), toolCallId);
        expect(parts).toEqual([
          expect.objectContaining({ state: "input-streaming", input: {} }),
        ]);
        return at();
      },
      { timeout: 10_000, interval: 5 },
    );
    // The record does not hold the call yet: its first frame naming it is held.
    expect(recordHeldAt).toBeDefined();
    // Shown after the cut, by the one stream reopened for the submission.
    expect(cutAt).toBeDefined();
    expect(shown).toBeGreaterThanOrEqual(cutAt ?? Infinity);
    expect(liveRequests).toHaveLength(2);
    expect(new Set(liveRequests.map((entry) => entry.submissionId)).size).toBe(
      1,
    );
    recordReleased.resolve();

    await vi.waitFor(
      () =>
        expect(session.source.getView()).toMatchObject({
          isRunning: false,
          calls: { [toolCallId]: { status: "done" } },
        }),
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);
    expect(settlement.outcome).toBe("completed");
    expect(executed).toEqual([toolCallId]);
    // Nothing reopened the stream once its submission finished.
    expect(liveRequests).toHaveLength(2);
    const view = session.source.getView();
    expect(viewPartsOf(view, toolCallId)).toEqual([
      expect.objectContaining({ state: "output-available" }),
    ]);
    expect(view.calls).toEqual({ [toolCallId]: { status: "done" } });
    expect(view.messages.at(-1)?.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: "The net is empty." }),
      ]),
    );
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    recordReleased.resolve();
    session.end();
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
  const release = Promise.withResolvers<void>();
  const executed: string[] = [];
  // A cut errors the open update stream at once, and the next `refusals`
  // attempts to reconnect fail as a lost network would.
  const session = await sessionFor(conversation, {
    fetch: async (input, init) => {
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
    },
    execute: async (call) => {
      executed.push(call.toolCallId);
      await release.promise;
      return outline;
    },
  });
  try {
    session.source.actions.send({ text: "Read the net." });
    await vi.waitFor(
      () =>
        expect(session.source.getView()).toMatchObject({
          outOfDate: false,
          calls: { [toolCallId]: { status: "running" } },
        }),
      { timeout: 10_000, interval: 10 },
    );
    const before = session.source.getView();
    expect(before.messages.at(-1)?.parts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "text", text: "Reading the net." }),
      ]),
    );
    const cutAt = now();
    refusals = 1;
    for (const body of openBodies) body.error(new TypeError("terminated"));
    openBodies.clear();
    await vi.waitFor(
      () => expect(session.source.getView().outOfDate).toBe("reconnecting"),
      { timeout: 10_000, interval: 5 },
    );
    const outOfDate = session.source.getView();
    // The last record stays, each message the same object.
    expect(outOfDate.messages).toHaveLength(before.messages.length);
    outOfDate.messages.forEach((message, index) => {
      expect(message).toBe(before.messages[index]);
    });

    await vi.waitFor(
      () => expect(session.source.getView().outOfDate).toBe(false),
      { timeout: 10_000, interval: 10 },
    );
    release.resolve();
    await vi.waitFor(
      () => expect(session.source.getView().isRunning).toBe(false),
      { timeout: 20_000, interval: 10 },
    );
    const settlement = await lastSettlement(conversation);
    expect(settlement.outcome).toBe("completed");

    const view = session.source.getView();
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
    // From the cut: out of date while reconnecting, then up to date again.
    const staleness = session.views
      .filter(({ at }) => at >= cutAt)
      .map(({ view: { outOfDate: stale } }) => stale)
      .filter((stale, index, all) => stale !== all[index - 1]);
    expect(staleness.slice(staleness.indexOf("reconnecting"))).toEqual([
      "reconnecting",
      false,
    ]);
    expect(session.restored).toEqual([]);
    expect(session.reported).toEqual([]);
  } finally {
    release.resolve();
    session.end();
  }
}, 30_000);
