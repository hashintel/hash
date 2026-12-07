import { expect, test } from "vitest";

import {
  liveResponseMessageId,
  projectLiveConversation,
} from "./live-conversation";

import type { ParsedLiveToolInput } from "./live-conversation";
import type { FlueConversationState } from "@flue/sdk";

const options = {
  clientToolNames: new Set(["readNetOutline"]),
  mapToolOutput: (output: unknown) => ({ unwrapped: output }),
};

const state = (
  messages: FlueConversationState["messages"],
  settlements: FlueConversationState["settlements"] = [],
): FlueConversationState => ({
  conversationId: "conversation-1",
  messages,
  settlements,
});

const user: FlueConversationState["messages"][number] = {
  id: "user-1",
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId: "submission-1",
  parts: [{ type: "text", text: "Read the net.", state: "done" }],
};

const liveInput = (
  overrides: Partial<ParsedLiveToolInput> = {},
): ParsedLiveToolInput => ({
  submissionId: "submission-1",
  turnId: "turn-1",
  toolCallId: "call-1",
  toolName: "readNetOutline",
  inputText: '{"title":"Que',
  input: { title: "Que" },
  ...overrides,
});

test("keeps text and reasoning streaming, and a waiting call input-available", () => {
  const projected = projectLiveConversation(
    state([
      user,
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        submissionId: "submission-1",
        turnId: "turn-1",
        parts: [
          { type: "reasoning", text: "Thinking", state: "done" },
          { type: "text", text: "Reading", state: "streaming" },
          {
            type: "dynamic-tool",
            toolCallId: "call-1",
            toolName: "readNetOutline",
            state: "input-available",
            input: {},
          },
        ],
      },
    ]),
    [],
    options,
  );
  expect(projected.messages[1]?.parts).toEqual([
    { type: "reasoning", text: "Thinking", state: "done" },
    { type: "text", text: "Reading", state: "streaming" },
    {
      type: "tool-readNetOutline",
      toolCallId: "call-1",
      state: "input-available",
      input: {},
      providerExecuted: true,
    },
  ]);
});

test("keeps hidden and system messages, and the record's metadata and settlements", () => {
  const projected = projectLiveConversation(
    state(
      [
        {
          id: "signal-1",
          role: "system",
          purpose: "user",
          display: "hidden",
          signal: { tagName: "comments", attributes: { count: "1" } },
          parts: [{ type: "text", text: "<comments/>", state: "done" }],
        },
        {
          id: "assistant-1",
          role: "assistant",
          purpose: "assistant",
          display: "visible",
          submissionId: "submission-1",
          metadata: { model: "m" },
          parts: [],
        },
      ],
      [
        {
          submissionId: "submission-1",
          outcome: "aborted",
          answeredBySubmissionId: "submission-0",
          timestamp: "t",
        },
      ],
    ),
    [],
    options,
  );
  expect(
    projected.messages.map(({ id, display, signal }) => ({
      id,
      display,
      signal,
    })),
  ).toEqual([
    { id: "signal-1", display: "hidden", signal: { tagName: "comments" } },
    { id: "assistant-1", display: "visible", signal: undefined },
  ]);
  expect(projected.messages[1]?.metadata).toEqual({ model: "m" });
  expect(projected.settlements).toEqual([
    {
      submissionId: "submission-1",
      outcome: "aborted",
      answeredBySubmissionId: "submission-0",
    },
  ]);
});

test("lays live input after the parts of its submission's response, whichever turn wrote them", () => {
  const projected = projectLiveConversation(
    state([
      user,
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        submissionId: "submission-1",
        turnId: "turn-0",
        parts: [{ type: "text", text: "Let me read it.", state: "streaming" }],
      },
    ]),
    [liveInput()],
    options,
  );
  expect(projected.messages[1]?.parts).toEqual([
    { type: "text", text: "Let me read it.", state: "streaming" },
    {
      type: "tool-readNetOutline",
      toolCallId: "call-1",
      state: "input-streaming",
      input: { title: "Que" },
    },
  ]);
});

test("holds a submission's live input in a message of its own until the record has a response for it", () => {
  const projected = projectLiveConversation(state([user]), [liveInput()], {
    ...options,
    dynamicClientToolNames: new Set(["readNetOutline"]),
  });
  expect(projected.messages.at(-1)).toEqual({
    id: liveResponseMessageId("submission-1"),
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    submissionId: "submission-1",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "readNetOutline",
        toolCallId: "call-1",
        state: "input-streaming",
        input: { title: "Que" },
      },
    ],
  });
});

test("leaves out live input for a call the record already holds", () => {
  const projected = projectLiveConversation(
    state([
      user,
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        submissionId: "submission-1",
        turnId: "turn-1",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "call-1",
            toolName: "readNetOutline",
            state: "output-available",
            input: {},
            output: "done",
          },
        ],
      },
    ]),
    [liveInput()],
    options,
  );
  expect(projected.messages[1]?.parts).toEqual([
    {
      type: "tool-readNetOutline",
      toolCallId: "call-1",
      state: "output-available",
      input: {},
      output: { unwrapped: "done" },
      providerExecuted: true,
    },
  ]);
});
