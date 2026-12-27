import { expect, test } from "vitest";

import {
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";

import { selectConversationView } from "./select-conversation-view";

import type {
  ConversationRecord,
  ConversationRecordMessage,
  ConversationRecordSettlement,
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

// As the bridge reopens history: transcript.ts keeps only visible user and
// assistant messages (transcript.ts:163-165), and brunch-flue-adapter.ts shows a
// user turn's human text (brunch-flue-adapter.ts:43-54, its test "reopens
// contextual user turns as human text, never as host framing").
test("shows visible user and assistant messages with the human's text, as the bridge reopens them", () => {
  const body = petrinautContextualUserMessageBody({
    userText: "Add a place.",
    diagnosticsContext: "",
    submissionContext: { hostKey: { asked: 1 }, words: ["RelayDesk"] },
  });
  const view = selectConversationView(
    observed({
      messages: [
        { ...user("hidden", "s1"), display: "hidden" },
        {
          id: "dispatch",
          role: "user",
          purpose: "dispatch",
          display: "visible",
          parts: [{ type: "text", text: "Dispatched.", state: "done" }],
        },
        {
          id: "other-signal",
          role: "system",
          purpose: "dispatch",
          display: "diagnostic",
          signal: { tagName: "host.stale" },
          parts: [{ type: "text", text: "Stale.", state: "done" }],
        },
        user("u1", "s1", body),
        assistant("a1", "s1"),
      ],
      settlements: [{ submissionId: "s1", outcome: "completed" }],
    }),
  );
  expect(view.messages).toEqual([
    {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Add a place.", state: "done" }],
    },
    {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "Hi.", state: "done" }],
      status: { type: "complete" },
    },
  ]);
});

// As the bridge reopens a comment turn: transcript.ts shows a signal of a
// user tag as the user's turn (transcript.ts:149-162) and the adapter marks it
// as comments (brunch-flue-adapter.ts:73-92, its test "a reopened turn of
// Ledger comments reads as the user's message, marked as comments as it was
// sent"); the host's display then shows the comments.
test("shows a Ledger comments signal as the person's turn, marked as comments, as the bridge reopens it", () => {
  const { body, tagName } = ledgerCommentsMessage([
    { id: "n1", records: ["e1"], text: "There are two crews." },
  ]);
  expect(
    selectConversationView(
      observed({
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
    ).messages,
  ).toEqual([
    {
      id: "comments-1",
      role: "user",
      metadata: { ledgerComments: true },
      parts: [{ type: "text", text: body, state: "done" }],
    },
  ]);
});

// assistant-ui takes text, file and data parts on a user message and throws on
// any other, so the view keeps only those.
test("a user turn keeps its text, file and data parts and leaves out any other", () => {
  const parts: ConversationRecordMessage["parts"] = [
    { type: "step-start" },
    { type: "text", text: "Hello.", state: "done" },
    { type: "reasoning", text: "Thinking.", state: "done" },
    { type: "file", mediaType: "text/plain", url: "data:,note" },
    { type: "data-note", data: { note: "A note." } },
  ];
  expect(
    selectConversationView(
      observed({ messages: [{ ...user("u1", "s1"), parts }] }),
    ).messages[0]?.parts,
  ).toEqual([
    { type: "text", text: "Hello.", state: "done" },
    { type: "file", mediaType: "text/plain", url: "data:,note" },
    { type: "data-note", data: { note: "A note." } },
  ]);
});

const emptyEnding = (
  outcome: ConversationRecordSettlement["outcome"] | undefined,
) =>
  statuses(
    selectConversationView(
      observed({
        messages: [user("u1", "s1"), assistant("a1", "s1", [])],
        settlements:
          outcome === undefined ? [] : [{ submissionId: "s1", outcome }],
      }),
    ),
  );

// The bridge's live view runs its last message while a reply runs
// (conversation-source.ts:93).
test("keeps an empty assistant message while it runs, as the bridge's live view does", () => {
  expect(emptyEnding(undefined)).toEqual([["u1"], ["a1", { type: "running" }]]);
});

// transcript.ts:171-174 keeps an empty response its submission stopped, and
// the live view marks it stopped (conversation-source.ts:87).
test("keeps an empty stopped assistant message, so its stop shows, as the bridge does", () => {
  expect(emptyEnding("aborted")).toEqual([
    ["u1"],
    ["a1", { type: "incomplete", reason: "cancelled" }],
  ]);
});

// The bridge's live view keeps the empty message a failed response started
// and marks it failed (brunch-flue-adapter.test.ts "a failed response is
// failed, live and after reopen"; conversation-source.ts:90).
test("keeps an empty failed assistant message, so its failure shows from the settlement, as the bridge's live view does", () => {
  expect(emptyEnding("failed")).toEqual([
    ["u1"],
    ["a1", { type: "incomplete", reason: "error" }],
  ]);
});

// transcript.ts:171-174 and its test "keeps an empty assistant response only
// when its submission was aborted".
test("leaves out an empty completed assistant message, as the bridge reopens it", () => {
  expect(emptyEnding("completed")).toEqual([["u1"]]);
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

test("a record message that keeps its object keeps its view message, until its ending changes", () => {
  const question = user("u1", "s1");
  const reply = assistant("a1", "s1");
  const running = selectConversationView(
    observed({ messages: [question, reply] }),
  );
  const again = selectConversationView(
    observed({ messages: [question, reply] }),
  );
  expect(again.messages[0]).toBe(running.messages[0]);
  expect(again.messages[1]).toBe(running.messages[1]);

  const settled = selectConversationView(
    observed({
      messages: [question, reply],
      settlements: [{ submissionId: "s1", outcome: "completed" }],
    }),
  );
  expect(settled.messages[0]).toBe(running.messages[0]);
  expect(settled.messages[1]).not.toBe(running.messages[1]);
  expect(settled.messages[1]).toMatchObject({ status: { type: "complete" } });

  // A record message rebuilt with the same content is a new message.
  const rebuilt = selectConversationView(
    observed({ messages: [user("u1", "s1"), reply] }),
  );
  expect(rebuilt.messages[0]).not.toBe(running.messages[0]);
  expect(rebuilt.messages[0]).toEqual(running.messages[0]);
});
