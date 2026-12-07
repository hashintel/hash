import { expect, test } from "vitest";

import { brunchSignals } from "@hashintel/brunch-agent";

import { selectConversationView } from "./select-conversation-view";

import type {
  ConversationRecord,
  ConversationRecordMessage,
  ObservedConversation,
} from "./conversation-record";

const user = (
  id: string,
  submissionId: string,
  text = "Hello.",
): ConversationRecordMessage => ({
  id,
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId,
  parts: [{ type: "text", text, state: "done" }],
});

const assistant = (
  id: string,
  submissionId: string,
  parts: ConversationRecordMessage["parts"] = [
    { type: "text", text: "Hi.", state: "done" },
  ],
): ConversationRecordMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts,
});

const observed = (
  record: Partial<ConversationRecord> | undefined,
  phase: ObservedConversation["phase"] = "live",
): ObservedConversation => ({
  phase,
  record:
    record === undefined
      ? undefined
      : {
          conversationId: "conversation-1",
          messages: [],
          settlements: [],
          ...record,
        },
  error: undefined,
});

const statuses = (view: ReturnType<typeof selectConversationView>) =>
  view.messages.map((message) =>
    message.role === "assistant" ? [message.id, message.status] : [message.id],
  );

test("an unsettled submission runs on its last assistant message only", () => {
  const view = selectConversationView(
    observed({
      messages: [
        user("u1", "s1"),
        assistant("a1", "s1"),
        assistant("a2", "s1", [
          { type: "text", text: "Still writ", state: "streaming" },
        ]),
      ],
    }),
  );
  expect(statuses(view)).toEqual([
    ["u1"],
    ["a1", { type: "complete" }],
    ["a2", { type: "running" }],
  ]);
  expect(view.isRunning).toBe(true);
  expect(view.messages[2]?.parts).toEqual([
    { type: "text", text: "Still writ", state: "streaming" },
  ]);
});

test("a settlement gives the submission's last assistant message its ending", () => {
  const view = selectConversationView(
    observed({
      messages: [
        user("u1", "s1"),
        assistant("a1", "s1"),
        user("u2", "s2"),
        assistant("a2", "s2"),
        user("u3", "s3"),
        assistant("a3", "s3"),
      ],
      settlements: [
        { submissionId: "s1", outcome: "completed" },
        { submissionId: "s2", outcome: "aborted" },
        { submissionId: "s3", outcome: "failed" },
      ],
    }),
  );
  expect(statuses(view)).toEqual([
    ["u1"],
    ["a1", { type: "complete" }],
    ["u2"],
    ["a2", { type: "incomplete", reason: "cancelled" }],
    ["u3"],
    ["a3", { type: "incomplete", reason: "error" }],
  ]);
  expect(view.isRunning).toBe(false);
});

test("a stopped submission also stops the response it carried on", () => {
  const view = selectConversationView(
    observed({
      messages: [user("u1", "s1"), assistant("a1", "s1")],
      settlements: [
        { submissionId: "s1", outcome: "completed" },
        {
          submissionId: "s2",
          outcome: "aborted",
          answeredBySubmissionId: "s1",
        },
      ],
    }),
  );
  expect(statuses(view)).toEqual([
    ["u1"],
    ["a1", { type: "incomplete", reason: "cancelled" }],
  ]);
});

test("shows visible user and assistant messages, a comment signal as the user's, and the human's text", () => {
  const view = selectConversationView(
    observed({
      messages: [
        {
          ...user("hidden", "s1"),
          display: "hidden",
        },
        {
          id: "dispatch",
          role: "user",
          purpose: "dispatch",
          display: "visible",
          parts: [],
        },
        {
          id: "comments",
          role: "system",
          purpose: "user",
          display: "hidden",
          signal: { tagName: brunchSignals.ledgerComments },
          parts: [{ type: "text", text: "<comments/>", state: "done" }],
        },
        user("u1", "s1", "Add a place."),
        assistant("empty-done", "s1", []),
      ],
      settlements: [{ submissionId: "s1", outcome: "completed" }],
    }),
  );
  expect(view.messages).toEqual([
    {
      id: "comments",
      role: "user",
      parts: [{ type: "text", text: "<comments/>", state: "done" }],
      metadata: { ledgerComments: true },
    },
    {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Add a place.", state: "done" }],
    },
  ]);
});

test("keeps an empty assistant message while it runs or once it was stopped", () => {
  expect(
    statuses(
      selectConversationView(
        observed({ messages: [user("u1", "s1"), assistant("a1", "s1", [])] }),
      ),
    ),
  ).toEqual([["u1"], ["a1", { type: "running" }]]);
  expect(
    statuses(
      selectConversationView(
        observed({
          messages: [user("u1", "s1"), assistant("a1", "s1", [])],
          settlements: [{ submissionId: "s1", outcome: "aborted" }],
        }),
      ),
    ),
  ).toEqual([["u1"], ["a1", { type: "incomplete", reason: "cancelled" }]]);
});

test("is out of date while reconnecting, and empty before any record", () => {
  expect(selectConversationView(observed({}, "connecting")).outOfDate).toBe(
    true,
  );
  expect(selectConversationView(observed(undefined, "absent"))).toEqual({
    messages: [],
    isRunning: false,
    stopPending: false,
    mayStop: false,
    calls: {},
    outOfDate: false,
    notice: undefined,
  });
});
