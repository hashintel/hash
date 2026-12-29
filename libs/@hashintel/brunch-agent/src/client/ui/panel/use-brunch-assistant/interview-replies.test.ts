import { expect, test } from "vitest";

import {
  getInterviewBudget,
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";
import { projectLiveConversation } from "@local/flue-aisdk-transport";

import { viewFromObservation } from "../../../session/observed-view";
import { countInterviewReplies, isInterviewClosing } from "./interview-replies";

import type { FlueConversationMessage } from "@flue/sdk";

const reply = (
  id: string,
  text: string,
  state: "streaming" | "done" = "done",
): FlueConversationMessage => ({
  id,
  submissionId: id,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  parts: [{ type: "text", text, state }],
});

test("canonical counting ignores display projection, partial text, tools and hidden messages", () => {
  const messages: FlueConversationMessage[] = [
    reply("batched", "How many agents? Which hours?"),
    reply("confirmation", "Recorded."),
    reply("pending", "What about", "streaming"),
    { ...reply("hidden", "Internal note"), display: "hidden" },
    { ...reply("tools", ""), parts: [] },
  ];
  expect(countInterviewReplies({ messages })).toBe(2);
  // Display projection includes streaming replies; it must never be the count's input.
  expect(
    viewFromObservation({
      phase: "live",
      error: undefined,
      record: projectLiveConversation(
        { conversationId: "test", messages, settlements: [] },
        [],
        { clientToolNames: new Set() },
      ),
    }).messages.length,
  ).toBeGreaterThan(2);
  messages[2] = reply("pending", "What about weekends?");
  expect(countInterviewReplies({ messages })).toBe(3);
  const reloaded = JSON.parse(JSON.stringify(messages)) as typeof messages;
  expect(countInterviewReplies({ messages: reloaded })).toBe(3);
});

test("wrap-up does not spend a question when the length is raised after closing", () => {
  const messages = Array.from({ length: 6 }, (_, index) =>
    reply(`question-${index}`, "Recorded."),
  );
  messages.push(
    {
      id: "last-answer",
      submissionId: "wrap-up",
      role: "user",
      purpose: "user",
      display: "visible",
      parts: [
        {
          type: "text",
          state: "done",
          text: petrinautContextualUserMessageBody({
            userText: "Weekends too.",
            diagnosticsContext: "",
            submissionContext: {
              interviewBudget: getInterviewBudget("standard", "text", 6),
            },
          }),
        },
      ],
    },
    reply("wrap-up", "Stated: six agents. Open: arrival rate."),
  );
  expect(countInterviewReplies({ messages })).toBe(6);
  expect(
    getInterviewBudget("thorough", "text", countInterviewReplies({ messages })),
  ).toMatchObject({ asked: 6, remaining: 4 });
  // Off, Deep and old conversations without envelopes still count replies;
  // prose alone must not decide whether something is a closing turn.
  messages.push(reply("continued", "Here is a summary."));
  expect(countInterviewReplies({ messages })).toBe(7);
});

test("a closing answer that joins a busy reply makes only the host's later text the wrap-up", () => {
  const messages: FlueConversationMessage[] = [
    ...Array.from({ length: 5 }, (_, index) =>
      reply(`question-${index}`, "Recorded."),
    ),
    reply("host", "Which hours does the second shift cover?"),
    {
      id: "last-answer",
      submissionId: "closing",
      role: "user",
      purpose: "user",
      display: "visible",
      parts: [
        {
          type: "text",
          state: "done",
          text: petrinautContextualUserMessageBody({
            userText: "Weekends too.",
            diagnosticsContext: "",
            submissionContext: {
              interviewBudget: getInterviewBudget("standard", "text", 6),
            },
          }),
        },
      ],
    },
    {
      ...reply("host-wrap-up", "Stated: six agents. Open: arrival rate."),
      submissionId: "host",
    },
  ];
  expect(countInterviewReplies({ messages })).toBe(7);
  expect(
    countInterviewReplies({
      messages,
      settlements: [
        {
          submissionId: "closing",
          outcome: "completed",
          answeredBySubmissionId: "host",
        },
      ],
    }),
  ).toBe(6);
});

test("the interview is closing only once the latest submission had no questions left", () => {
  const answer = (
    submissionId: string,
    level: "standard" | "thorough",
  ): FlueConversationMessage => ({
    id: `answer-${submissionId}`,
    submissionId,
    role: "user",
    purpose: "user",
    display: "visible",
    parts: [
      {
        type: "text",
        state: "done",
        text: petrinautContextualUserMessageBody({
          userText: "Weekends too.",
          diagnosticsContext: "",
          submissionContext: {
            interviewBudget: getInterviewBudget(level, "text", 6),
          },
        }),
      },
    ],
  });
  const messages = Array.from({ length: 6 }, (_, index) =>
    reply(`question-${index}`, "Which hours?"),
  );
  expect(isInterviewClosing({ messages })).toBe(false);
  messages.push(answer("closing", "standard"));
  expect(isInterviewClosing({ messages })).toBe(true);
  messages.push(reply("closing", "Stated: six agents. Open: arrival rate."));
  expect(isInterviewClosing({ messages })).toBe(true);
  messages.push(answer("raised", "thorough"));
  expect(isInterviewClosing({ messages })).toBe(false);
});

test("replies to a turn of Ledger comments spend no question", () => {
  const { body, tagName } = ledgerCommentsMessage([
    { id: "n1", records: ["c1"], text: "Only in winter." },
  ]);
  const comments: FlueConversationMessage = {
    id: "comments-1",
    submissionId: "comments",
    role: "system",
    purpose: "dispatch",
    display: "diagnostic",
    ...(tagName === undefined ? {} : { signal: { tagName } }),
    parts: [{ type: "text", text: body, state: "done" }],
  };
  const messages: FlueConversationMessage[] = [
    reply("question-0", "Which hours?"),
    comments,
    {
      ...reply("comments-reply", "Corrected: winter only. Which months?"),
      submissionId: "comments",
    },
    reply("question-1", "How many crews?"),
  ];
  expect(countInterviewReplies({ messages })).toBe(2);
});
