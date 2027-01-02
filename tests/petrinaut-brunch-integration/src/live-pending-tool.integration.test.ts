import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";
import { getToolName, isToolUIPart } from "ai";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import {
  agentOwnershipHeaders,
  flueConversationIdWeb,
} from "@hashintel/brunch-agent";
import { openSession, type ThreadView } from "@hashintel/brunch-agent/client";
import {
  approvalOptionsFor,
  createBrunchMutationApprovalCoordinator,
} from "@hashintel/brunch-agent/ui";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";
import {
  createNativeOpenaiToolStall,
  nativeOpenaiProvider,
} from "@local/pi-faux-providers/native-openai-provider";

const originalFetch = globalThis.fetch;

beforeAll(() => {
  vi.stubGlobal("window", { location: { origin: "http://brunch.test" } });
  globalThis.fetch = () =>
    Promise.reject(
      new Error("External fetch is forbidden in the native OpenAI fixture."),
    );
});

afterAll(() => {
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
});

test("bounds a native OpenAI tool row without replaying completed tool work", async () => {
  process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.6-sol";
  process.env.BRUNCH_CHAT_THINKING = "low";
  process.env.BRUNCH_DEV_DB_PATH = ":memory:";
  // Scripted turns here end without a commit; the commit check has its own test.
  process.env.BRUNCH_COMMIT_CHECK = "false";
  process.env.NODE_ENV = "test";
  process.env.BRUNCH_MODEL_STREAM_CANCELLATION_TIMEOUT_MS = "100";
  process.env.BRUNCH_MODEL_STREAM_FIRST_EVENT_TIMEOUT_MS = "3000";
  process.env.BRUNCH_MODEL_STREAM_IDLE_TIMEOUT_MS = "500";
  process.env.BRUNCH_MODEL_STREAM_REASONING_START_TIMEOUT_MS = "3000";
  const faux = fauxProvider({
    models: [{ id: "gpt-5.6-sol", reasoning: true }],
    provider: "openai",
  });
  const requests: Record<string, unknown>[] = [];
  const stall = createNativeOpenaiToolStall("ledger_commit");
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("ping", {}, { id: "call_completed|fc_completed" })],
      { stopReason: "toolUse" },
    ),
  ]);

  installFauxProvider(
    nativeOpenaiProvider(
      faux.provider,
      requests,
      async () => {},
      (input) => (input.requestIndex === 0 ? undefined : stall.response(input)),
    ),
  );
  const application = await loadBuiltBrunchApplication();
  const identity = {
    conversationId: `live-pending-${crypto.randomUUID()}`,
    actorKey: "live-pending-owner",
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
  let admittedSubmissionId: string | undefined;
  const sessionErrors: unknown[] = [];
  const session = await openSession({
    connection: {
      actorKey: identity.actorKey,
      chatEndpoint: "http://brunch.test/agents/petrinaut",
      fetch: () => fetchApplication,
    },
    binding: {
      conversationId: identity.conversationId,
      documentId: "live-pending-doc",
    },
    tools: { clientToolNames: new Set() },
    editor: {
      metadataFor: () => undefined,
      prepareInput: () => {},
      acceptsRevision: () => true,
      execute: async () => ({ applied: false }),
    },
    approvals: {
      createCoordinator: createBrunchMutationApprovalCoordinator,
      optionsFor: approvalOptionsFor,
      admissionFor: () => async () => ({ admitted: true }),
    },
    sends: {
      onAdmitted: ({ submissionId }) => {
        admittedSubmissionId = submissionId;
      },
    },
    restoreDraft: () => {},
    report: (error) => {
      sessionErrors.push(error);
    },
  });

  try {
    const pendingToolCallIds = new Set<string>();
    const pendingFirst = Promise.withResolvers<string>();
    const pendingRetry = Promise.withResolvers<string>();
    const settledView = Promise.withResolvers<ThreadView>();
    let firstToolCallId: string | undefined;
    let sawRunning = false;

    const inspectView = () => {
      const view = session.source.getView();
      if (view.isRunning) sawRunning = true;
      for (const message of view.messages) {
        if (message.role !== "assistant") continue;
        for (const part of message.parts) {
          if (
            !isToolUIPart(part) ||
            getToolName(part) !== "ledger_commit" ||
            part.state !== "input-streaming"
          ) {
            continue;
          }
          pendingToolCallIds.add(part.toolCallId);
          if (firstToolCallId !== undefined) {
            if (part.toolCallId === firstToolCallId) {
              pendingFirst.resolve(part.toolCallId);
            } else {
              pendingRetry.resolve(part.toolCallId);
            }
          }
        }
      }
      if (
        sawRunning &&
        !view.isRunning &&
        view.messages.some(
          (message) =>
            message.role === "assistant" &&
            message.status.type === "incomplete" &&
            message.status.reason === "error",
        )
      ) {
        settledView.resolve(view);
      }
    };
    const unsubscribe = session.source.subscribe(inspectView);

    const sendOutcome = await session.send({
      messageId: "user-live-pending",
      text: "Read the empty ledger.",
    });
    expect(sendOutcome).toBe("admitted");
    if (admittedSubmissionId === undefined) {
      throw new Error("The submitted message has no Flue submission id.");
    }
    const submissionId = admittedSubmissionId;

    const firstAttempt = await Promise.race([
      stall.reached,
      new Promise<never>((_resolve, reject) => {
        setTimeout(
          () => reject(new Error("The native OpenAI response did not start.")),
          5_000,
        );
      }),
    ]);
    firstToolCallId = firstAttempt.toolCallId;
    inspectView();

    await Promise.race([
      pendingFirst.promise,
      new Promise<never>((_resolve, reject) => {
        setTimeout(
          () => reject(new Error("Pending row was not rendered.")),
          8_000,
        );
      }),
    ]);
    expect(sessionErrors).toEqual([]);
    const beforeAdmission = await client.history();
    expect(
      beforeAdmission.messages.some((historyMessage) =>
        historyMessage.parts.some(
          (part) =>
            part.type === "dynamic-tool" &&
            part.toolCallId === firstAttempt.toolCallId,
        ),
      ),
    ).toBe(false);

    expect(requests).toHaveLength(2);

    await Promise.race([
      pendingRetry.promise,
      new Promise<never>((_resolve, reject) => {
        setTimeout(
          () => reject(new Error("The retry row was not rendered.")),
          5_000,
        );
      }),
    ]);
    await firstAttempt.cancelled;

    const outcome = await Promise.race([
      client.read(submissionId).then(
        () => "completed" as const,
        () => "failed" as const,
      ),
      new Promise<"still-running">((resolve) => {
        setTimeout(() => resolve("still-running"), 15_000);
      }),
    ]);
    expect(outcome).toBe("failed");
    expect(requests).toHaveLength(3);
    const attempts = stall.attempts();
    expect(attempts).toHaveLength(2);
    expect(attempts.at(1)?.toolCallId).not.toBe(firstAttempt.toolCallId);
    expect(requests.at(2)?.model).toBe(requests.at(1)?.model);
    expect(requests.at(2)?.reasoning).toEqual(requests.at(1)?.reasoning);
    await Promise.all(attempts.map((attempt) => attempt.cancelled));

    const finalView = await Promise.race([
      settledView.promise,
      new Promise<never>((_resolve, reject) => {
        setTimeout(
          () => reject(new Error("The session view did not settle as failed.")),
          5_000,
        );
      }),
    ]);
    unsubscribe();
    expect(
      finalView.messages
        .flatMap((message) =>
          message.role === "assistant" ? message.parts : [],
        )
        .filter(isToolUIPart)
        .filter((part) => getToolName(part) === "ledger_commit"),
    ).toEqual([]);
    expect(stall.chronology()).toEqual([
      { kind: "started", toolCallId: attempts.at(0)?.toolCallId },
      { kind: "cancelled", toolCallId: attempts.at(0)?.toolCallId },
      { kind: "started", toolCallId: attempts.at(1)?.toolCallId },
      { kind: "cancelled", toolCallId: attempts.at(1)?.toolCallId },
    ]);

    const afterFailure = await client.history();
    expect(
      afterFailure.messages.filter((message) => message.purpose === "user"),
    ).toHaveLength(1);
    const canonicalTools = afterFailure.messages.flatMap((historyMessage) =>
      historyMessage.parts.filter((part) => part.type === "dynamic-tool"),
    );
    expect(
      canonicalTools.filter((part) => part.toolName === "ping"),
    ).toHaveLength(1);
    expect(
      canonicalTools.some((part) => part.toolName === "ledger_commit"),
    ).toBe(false);
  } finally {
    session.end();
    await client.abort().catch(() => undefined);
    await Promise.race([
      stall.cancelled,
      new Promise<void>((resolve) => {
        setTimeout(resolve, 500);
      }),
    ]);
    await application.stop();
  }
}, 25_000);
