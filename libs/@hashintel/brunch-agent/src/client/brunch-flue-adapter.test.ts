import { readUIMessageStream } from "ai";
import { describe, expect, test, vi } from "vitest";

import {
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";

import { canonicalBrunchFlueAdapter } from "./brunch-flue-adapter";

import type { PetrinautAiMessage } from "../ui/chat/ai-assistant-panel";
import type {
  AgentSendResult,
  ConversationStreamChunk,
  FlueClient,
  FlueConversationSettlement,
} from "@flue/sdk";

const agentMetadata = {
  stopped: true,
  failed: true,
  source: "voice",
  unrendered: 1,
};

const runLiveTurn = async (
  outcome: FlueConversationSettlement["outcome"],
): Promise<PetrinautAiMessage | undefined> => {
  const admission: AgentSendResult = {
    streamUrl: "http://brunch.test/stream",
    offset: "offset-1",
    submissionId: "submission-1",
    uid: "uid-1",
  };
  const send = vi.fn<FlueClient["send"]>(async () => admission);
  const wait = vi.fn<FlueClient["wait"]>(async (_admission, options) => {
    await options?.onEvent?.({
      type: "message-started",
      conversationId: "conversation-1",
      messageId: "assistant-1",
      submissionId: admission.submissionId,
      turnId: "turn-1",
      metadata: agentMetadata,
      position: { batch: 1, index: 0 },
    });
    await options?.onEvent?.({
      type: "submission-settled",
      conversationId: "conversation-1",
      submissionId: admission.submissionId,
      outcome,
      position: { batch: 1, index: 1 },
    });
  });
  const client = { send, wait } as Pick<
    FlueClient,
    "send" | "wait"
  > as FlueClient;
  const stream = await canonicalBrunchFlueAdapter
    .chatTransport({ client })
    .sendMessages({
      trigger: "submit-message",
      chatId: "conversation-1",
      messageId: undefined,
      messages: [
        { id: "user-1", role: "user", parts: [{ type: "text", text: "Go" }] },
      ],
      abortSignal: undefined,
    });
  let message: PetrinautAiMessage | undefined;
  for await (const snapshot of readUIMessageStream<PetrinautAiMessage>({
    stream,
  })) {
    message = snapshot;
  }
  return message;
};

const reopen = (outcome: FlueConversationSettlement["outcome"]) =>
  canonicalBrunchFlueAdapter.reopen({
    messages: [
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        submissionId: "submission-1",
        metadata: agentMetadata,
        parts: [{ type: "text", text: "Partial.", state: "done" }],
      },
    ],
    settlements: [{ submissionId: "submission-1", outcome }],
  })[0]?.metadata;

test("reopens contextual user turns as human text, never as host framing", () => {
  const body = petrinautContextualUserMessageBody({
    userText: "Four agents",
    diagnosticsContext: "",
    submissionContext: { hostKey: { asked: 1 }, words: ["RelayDesk"] },
  });
  const messages = canonicalBrunchFlueAdapter.reopen({
    messages: [
      {
        id: "user",
        role: "user",
        purpose: "user",
        display: "visible",
        parts: [{ type: "text", text: body, state: "done" }],
      },
      {
        id: "assistant",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        parts: [{ type: "text", text: body, state: "done" }],
      },
    ],
  });

  expect(messages.map(({ parts }) => parts)).toEqual([
    [{ type: "text", text: "Four agents", state: "done" }],
    [{ type: "text", text: body, state: "done" }],
  ]);
});

describe("Brunch's ending markers through Petrinaut's metadata schema", () => {
  test("a completed response drops agent-authored ending markers and keys Petrinaut does not render", async () => {
    const live = await runLiveTurn("completed");

    expect(live?.metadata).toEqual({ source: "voice" });
    expect(reopen("completed")).toEqual({ source: "voice" });
  });

  test("an aborted response is stopped, live and after reopen", async () => {
    const live = await runLiveTurn("aborted");

    expect(live?.metadata).toEqual({ source: "voice", stopped: true });
    expect(reopen("aborted")).toEqual({ source: "voice", stopped: true });
  });

  test("a failed response is failed, live and after reopen", async () => {
    const live = await runLiveTurn("failed");

    expect(live?.metadata).toEqual({ source: "voice", failed: true });
    expect(reopen("failed")).toEqual({ source: "voice", failed: true });
  });
});

test("a reopened turn of Ledger comments reads as the user's message, marked as comments as it was sent", () => {
  const { body, tagName } = ledgerCommentsMessage([
    { id: "n1", records: ["e1"], text: "There are two crews." },
  ]);
  expect(
    canonicalBrunchFlueAdapter.reopen({
      messages: [
        {
          id: "comments-1",
          role: "system",
          purpose: "dispatch",
          display: "diagnostic",
          ...(tagName === undefined ? {} : { signal: { tagName } }),
          parts: [{ type: "text", text: body, state: "done" }],
        },
      ],
    }),
  ).toEqual([
    {
      id: "comments-1",
      role: "user",
      metadata: { ledgerComments: true },
      parts: [{ type: "text", text: body, state: "done" }],
    },
  ]);
});

test("a reopened typed turn whose text parses as comments is not marked as comments", () => {
  const { body } = ledgerCommentsMessage([
    { id: "n1", records: ["e1"], text: "There are two crews." },
  ]);
  const [typed] = canonicalBrunchFlueAdapter.reopen({
    messages: [
      {
        id: "user-1",
        role: "user",
        purpose: "user",
        display: "visible",
        parts: [{ type: "text", text: body, state: "done" }],
      },
    ],
  });
  expect(typed?.metadata).toBeUndefined();
});

describe("a tool's recorded output", () => {
  const revision = { documentRevision: { before: "r1" }, marker: "kept" };
  const envelopes = {
    "an object output": {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: revision,
    },
    "a text output with metadata": {
      brunchBrowserResult: true,
      output: "No compilation errors.",
      metadata: revision,
    },
    "an output with no metadata": {
      brunchBrowserResult: true,
      output: { applied: true },
    },
    // A tool the server ran itself records its output bare.
    "a server tool's bare output": { committed: true },
  };

  test.for(Object.entries(envelopes))(
    "reaches the live tool part as recorded, for %s",
    async ([, envelope]) => {
      const admission: AgentSendResult = {
        streamUrl: "http://brunch.test/stream",
        offset: "offset-1",
        submissionId: "submission-1",
        uid: "uid-1",
      };
      const conversationId = "conversation-1";
      const wait = vi.fn<FlueClient["wait"]>(async (_admission, options) => {
        const events: ConversationStreamChunk[] = [
          {
            type: "message-started",
            conversationId,
            messageId: "assistant-1",
            submissionId: admission.submissionId,
            turnId: "turn-1",
            position: { batch: 1, index: 0 },
          },
          {
            type: "tool-input",
            conversationId,
            messageId: "assistant-1",
            toolCallId: "call-1",
            toolName: "addPlace",
            input: {},
            position: { batch: 1, index: 1 },
          },
          {
            type: "tool-output",
            conversationId,
            toolCallId: "call-1",
            output: envelope,
            position: { batch: 1, index: 2 },
          },
          {
            type: "submission-settled",
            conversationId,
            submissionId: admission.submissionId,
            outcome: "completed",
            position: { batch: 1, index: 3 },
          },
        ];
        // Delivered one at a time, in order, as the stream would.
        await events.reduce<Promise<void>>(
          (delivered, event) =>
            delivered.then(async () => {
              await options?.onEvent?.(event);
            }),
          Promise.resolve(),
        );
      });
      const client = {
        send: vi.fn<FlueClient["send"]>(async () => admission),
        wait,
      } as Pick<FlueClient, "send" | "wait"> as FlueClient;
      const stream = await canonicalBrunchFlueAdapter
        .chatTransport({ client })
        .sendMessages({
          trigger: "submit-message",
          chatId: conversationId,
          messageId: undefined,
          messages: [
            {
              id: "user-1",
              role: "user",
              parts: [{ type: "text", text: "Go" }],
            },
          ],
          abortSignal: undefined,
        });
      let message: PetrinautAiMessage | undefined;
      for await (const snapshot of readUIMessageStream<PetrinautAiMessage>({
        stream,
      })) {
        message = snapshot;
      }

      const part = message?.parts.find(
        (candidate) => "toolCallId" in candidate,
      );
      expect(part).toMatchObject({ state: "output-available" });
      expect(part && "output" in part ? part.output : undefined).toStrictEqual(
        envelope,
      );
    },
  );

  test.for(Object.entries(envelopes))(
    "reaches the reopened tool part as recorded, for %s",
    ([, envelope]) => {
      const [message] = canonicalBrunchFlueAdapter.reopen({
        messages: [
          {
            id: "assistant-1",
            role: "assistant",
            purpose: "assistant",
            display: "visible",
            parts: [
              {
                type: "dynamic-tool",
                toolCallId: "call-1",
                toolName: "addPlace",
                state: "output-available",
                input: {},
                output: envelope,
              },
            ],
          },
        ],
      });

      const part = message?.parts.find(
        (candidate) => "toolCallId" in candidate,
      );
      expect(part).toMatchObject({ state: "output-available" });
      expect(part && "output" in part ? part.output : undefined).toStrictEqual(
        envelope,
      );
    },
  );
});
