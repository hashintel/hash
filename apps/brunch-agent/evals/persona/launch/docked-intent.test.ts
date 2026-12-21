import { expect, test, vi } from "vitest";

import { resolveAgainstConversation } from "./docked-intent.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const choose = (label: string) => ({
  kind: "choose",
  label,
  text: `${label}?`,
  options: [{ label: "Quick" }, { label: "Thorough" }],
});

const offer = (submissionId: string, questions: readonly object[]) => ({
  id: `reply-${submissionId}`,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts: [
    {
      type: "dynamic-tool",
      toolCallId: `offer-${submissionId}`,
      toolName: "offer_answers",
      state: "output-available",
      input: { questions },
      output: { ok: true },
    },
  ],
});

const userMessage = (submissionId: string, text: string) => ({
  id: `user-${submissionId}`,
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId,
  parts: [{ type: "text", text }],
});

/** An earlier turn docked one choice; the latest docks a choice and an open question. */
const snapshot = {
  v: 1,
  conversationId: "conversation",
  offset: "1",
  settlements: [
    { submissionId: "sub_1", outcome: "completed" },
    { submissionId: "sub_2", outcome: "completed" },
  ],
  messages: [
    userMessage("sub_1", "We plan weekly."),
    offer("sub_1", [choose("Earlier")]),
    userMessage("sub_2", "Two shifts."),
    offer("sub_2", [
      choose("Depth"),
      { kind: "open", label: "Pace", text: "How fast?" },
    ]),
  ],
} as unknown as FlueConversationSnapshot;

test("an intent is resolved against what the conversation's latest turn docked", async () => {
  const history = vi.fn<() => Promise<FlueConversationSnapshot>>(
    async () => snapshot,
  );
  const warn = vi.fn<(message: string) => void>();
  expect(
    await resolveAgainstConversation(
      { kind: "say", message: "As fast as we can.", pick: ["thorough"] },
      { history, warn },
    ),
  ).toEqual({
    submission: [
      { kind: "pick", option: 1, label: "Thorough" },
      { kind: "text", text: "As fast as we can." },
    ],
    unanswered: [],
    unmatchedPicks: [],
  });
  expect(history).toHaveBeenCalledOnce();
  expect(warn).not.toHaveBeenCalled();
});

test("a pick naming no docked option is warned about and reported", async () => {
  const warn = vi.fn<(message: string) => void>();
  const resolved = await resolveAgainstConversation(
    { kind: "say", message: "Weekly.", pick: ["Quick", "Deep"] },
    { history: async () => snapshot, warn },
  );
  expect(resolved.unmatchedPicks).toEqual(["Deep"]);
  expect(warn).toHaveBeenCalledWith(
    'Warning: pick "Deep" matched no option of the docked questions.',
  );
});

test("before the conversation exists nothing is docked, so a message is typed and a pick alone is refused", async () => {
  const warn = vi.fn<(message: string) => void>();
  expect(
    await resolveAgainstConversation(
      { kind: "say", message: "Hello." },
      { history: undefined, warn },
    ),
  ).toEqual({ submission: "Hello.", unanswered: [], unmatchedPicks: [] });
  await expect(
    resolveAgainstConversation(
      { kind: "say", pick: ["Quick"] },
      { history: undefined, warn },
    ),
  ).rejects.toThrow(/no questions on the message box to pick from/);
});

test("the opening is sent as written without reading the conversation", async () => {
  const history = vi.fn<() => Promise<FlueConversationSnapshot>>(
    async () => snapshot,
  );
  expect(
    await resolveAgainstConversation(
      { kind: "opening", text: "I run a desk." },
      { history, warn: () => undefined },
    ),
  ).toEqual({
    submission: "I run a desk.",
    unanswered: [],
    unmatchedPicks: [],
  });
  expect(history).not.toHaveBeenCalled();
});
