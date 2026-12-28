import { expect, test, vi } from "vitest";

import { VoiceMediationHistory } from "./voice-mediation-history";

import type { PetrinautAiMessage } from "../../../ui/chat/ai-assistant-panel";

test("partial input is display-only and only admitted final briefs survive reload", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const history = new VoiceMediationHistory("conversation", storage);
  history.input("preview", "Compare two");
  history.input("preview", "Compare two to eight");
  expect(history.project([])).toEqual([
    {
      id: "preview",
      role: "user",
      metadata: { source: "voice" },
      parts: [
        { type: "text", text: "Compare two to eight", state: "streaming" },
      ],
    },
  ]);
  expect(
    new VoiceMediationHistory("conversation", storage).project([]),
  ).toEqual([]);
  history.begin({ id: "final", text: "Compare two to eight agents" });
  history.failed("preview");
  expect(history.project([]).map((message) => message.id)).toEqual(["final"]);
  expect(history.project([])[0]?.parts).toEqual([
    { type: "text", text: "Compare two to eight agents" },
    { type: "data-brief", data: { fields: {}, state: "streaming" } },
  ]);
  history.prepared("final", {
    decide: "two to eight agents",
    runs: "Still open",
  });
  expect(history.project([])[0]?.parts[1]).toEqual({
    type: "data-brief",
    data: {
      fields: { decide: "two to eight agents", runs: "Still open" },
      state: "streaming",
    },
  });
  history.admitted("final", "submission");
  const canonical: PetrinautAiMessage[] = [
    { id: "final", role: "user", parts: [{ type: "text", text: "BRIEF" }] },
  ];
  expect(history.project(canonical)[0]?.parts[1]).toEqual({
    type: "data-brief",
    data: {
      fields: { decide: "two to eight agents", runs: "Still open" },
      state: "done",
    },
  });
  expect(
    new VoiceMediationHistory("conversation", storage).project(canonical),
  ).toEqual(history.project(canonical));
  expect(canonical[0]?.parts[0]).toEqual({ type: "text", text: "BRIEF" });
});

test("does not bring back an admitted voice turn after the chat is cleared", () => {
  const history = new VoiceMediationHistory("conversation");
  history.begin({ id: "input", text: "Compare two to eight agents" });
  expect(history.project([]).map((message) => message.id)).toEqual(["input"]);
  history.admitted("input", "submission");
  const messages: PetrinautAiMessage[] = [
    { id: "input", role: "user", parts: [{ type: "text", text: "Brief" }] },
  ];
  expect(history.project(messages)[0]?.parts[0]).toEqual({
    type: "text",
    text: "Compare two to eight agents",
  });
  expect(history.project([])).toEqual([]);
});

test("keeps an admitted preparation failure explicit across reload", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  };
  const history = new VoiceMediationHistory("conversation", storage);
  history.begin({ id: "input", text: "Use my exact words" });
  history.preparationFailed("input");
  expect(history.project([])[0]?.parts[1]).toEqual({
    type: "data-brief",
    data: { fields: {}, state: "streaming", preparationFailed: true },
  });
  history.admitted("input", "submission");
  const canonical: PetrinautAiMessage[] = [
    { id: "input", role: "user", parts: [{ type: "text", text: "raw" }] },
  ];

  expect(history.project(canonical)[0]?.parts[1]).toEqual({
    type: "data-brief",
    data: { fields: {}, state: "done", preparationFailed: true },
  });
  expect(
    new VoiceMediationHistory("conversation", storage).project(canonical)[0]
      ?.parts[1],
  ).toEqual({
    type: "data-brief",
    data: { fields: {}, state: "done", preparationFailed: true },
  });
});

test("keeps unsent words where they were spoken and drops them with the chat they belong to", () => {
  const history = new VoiceMediationHistory("conversation");
  history.begin({ id: "first", text: "Compare staffing" });
  history.unsent("dropped", "Also check the queue", "first");
  expect(history.project([]).map((message) => message.id)).toEqual([
    "first",
    "dropped",
  ]);
  history.admitted("first", "submission");
  history.begin({ id: "later", text: "Now try three agents" });
  const text = (id: string): PetrinautAiMessage => ({
    id,
    role: id.startsWith("answer") ? "assistant" : "user",
    parts: [{ type: "text", text: id }],
  });
  history.admitted("later", "later-submission");
  expect(
    history
      .project([text("first"), text("answer"), text("later"), text("answer-2")])
      .map((message) => message.id),
  ).toEqual(["first", "dropped", "answer", "later", "answer-2"]);
  expect(history.project([])).toEqual([]);
});

test("withdraws unsent words that a later input carries, but no other turn", () => {
  const history = new VoiceMediationHistory("conversation");
  const listener = vi.fn();
  history.subscribe(listener);
  history.begin({ id: "first", text: "Compare staffing" });
  history.unsent("carried", "Also check the queue", "first");
  listener.mockClear();
  history.withdrawUnsent("carried");
  history.withdrawUnsent("first");
  expect(listener).toHaveBeenCalledOnce();
  expect(history.project([]).map((message) => message.id)).toEqual(["first"]);
});

test("projects transcript, acknowledgement, work and wrap-up without changing canonical text", () => {
  const history = new VoiceMediationHistory("conversation");
  history.begin({ id: "input", text: "Um, compare two to eight agents" });
  history.prepared("input", {
    decide: "two to eight agents",
    runs: "Still open",
  });
  history.admitted("input", "submission");
  history.caption("input", "reply", {
    text: "I'll pass that to Brunch.",
    state: "done",
  });
  history.settled("input", ["answer", "card"]);
  history.caption("input", "wrapUp", {
    text: "The draft is ready to run.",
    state: "streaming",
  });
  const messages: PetrinautAiMessage[] = [
    {
      id: "input",
      role: "user",
      parts: [{ type: "text", text: "BRIEF ONLY" }],
    },
    {
      id: "answer",
      role: "assistant",
      parts: [{ type: "text", text: "Written answer" }],
    },
    { id: "card", role: "assistant", parts: [{ type: "data-card", data: {} }] },
  ];
  const projected = history.project(messages);
  expect(projected.map((message) => message.id)).toEqual([
    "input",
    "voice-reply:input",
    "answer",
    "card",
    "voice-wrap-up:input",
  ]);
  expect(projected[0]?.parts).toEqual([
    { type: "text", text: "Um, compare two to eight agents" },
    {
      type: "data-brief",
      data: {
        fields: { decide: "two to eight agents", runs: "Still open" },
        state: "done",
      },
    },
  ]);
  expect(messages[0]?.parts).toEqual([{ type: "text", text: "BRIEF ONLY" }]);
  expect(projected.at(-1)?.parts[0]).toEqual({
    type: "data-voiceAgentWrapUp",
    data: { text: "The draft is ready to run.", state: "streaming" },
  });
});

test("reopens local captions against canonical submission identities without phantom inputs", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const history = new VoiceMediationHistory("conversation", storage);
  history.begin({ id: "original-id", text: "Raw words" });
  history.admitted("original-id", "submission");
  history.caption("original-id", "reply", {
    text: "Heard you.",
    state: "streaming",
  });
  history.begin({ id: "never-admitted", text: "Pending" });
  const restored = new VoiceMediationHistory("conversation", storage);
  restored.sync({
    conversationId: "conversation",
    settlements: [],
    messages: [
      {
        id: "canonical-user",
        role: "user",
        purpose: "user",
        display: "visible",
        submissionId: "submission",
        parts: [{ type: "text", text: "Brief", state: "done" }],
      },
    ],
  });
  const projected = restored.project([
    {
      id: "canonical-user",
      role: "user",
      parts: [{ type: "text", text: "Brief" }],
    },
  ]);
  expect(projected).toHaveLength(2);
  expect(projected[0]?.parts[0]).toEqual({ type: "text", text: "Raw words" });
  expect(projected[1]?.parts[0]).toEqual({
    type: "data-voiceAgentReply",
    data: { text: "Heard you.", state: "done" },
  });
  expect(
    new VoiceMediationHistory("other-conversation", storage).project([]),
  ).toEqual([]);
});

test("an unchanged message keeps its projection until a turn changes", () => {
  const history = new VoiceMediationHistory("conversation");
  history.begin({ id: "spoken", text: "Raw words" });
  history.admitted("spoken", "submission");
  history.caption("spoken", "reply", { text: "Heard you.", state: "done" });
  history.unsent("unsent", "Not yet sent", "spoken");
  const spoken: PetrinautAiMessage = {
    id: "spoken",
    role: "user",
    parts: [{ type: "text", text: "Brief" }],
  };
  const typed: PetrinautAiMessage = {
    id: "typed",
    role: "user",
    parts: [{ type: "text", text: "Typed" }],
  };

  const first = history.project([spoken, typed]);
  expect(first.map((message) => message.id)).toEqual([
    "spoken",
    "voice-reply:spoken",
    "unsent",
    "typed",
  ]);
  const again = history.project([spoken, { ...typed }]);
  for (const [index, message] of first.slice(0, 3).entries()) {
    expect(again[index], message.id).toBe(message);
  }

  history.caption("spoken", "reply", {
    text: "Heard you twice.",
    state: "done",
  });
  const changed = history.project([spoken, typed]);
  expect(changed[1]).not.toBe(first[1]);
  expect(changed[1]?.parts[0]).toEqual({
    type: "data-voiceAgentReply",
    data: { text: "Heard you twice.", state: "done" },
  });
});
