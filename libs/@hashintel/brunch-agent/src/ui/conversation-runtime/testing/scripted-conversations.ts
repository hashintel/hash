/**
 * Conversations that play over time, as a scripted source runs them: a send
 * and its reply, a Stop part-way, another page's turn, and an answer whose
 * closing Ledger commit is still running.
 */

import { brunchTools } from "@hashintel/brunch-agent";

import { emptyThread } from "./fixed-views";
import {
  typeOut,
  type ScriptedBranches,
  type ScriptedConversation,
  type ScriptedStep,
} from "./scripted-source";

import type {
  ConversationAssistantMessage,
  ConversationMessage,
  ConversationMessagePart,
  ConversationUserMessage,
  ConversationView,
} from "../../../client/conversation/conversation-view";

const atRest = {
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls: {},
  outOfDate: false,
  notice: undefined,
} satisfies Omit<ConversationView, "messages">;

/** This page's turn: running, and this page may stop it. */
const ownTurn = { ...atRest, isRunning: true, mayStop: true };

/** Another page's turn: running, and not this page's to stop. */
const othersTurn = { ...atRest, isRunning: true };

const question = (id: string, text: string): ConversationUserMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const reply = (
  id: string,
  parts: readonly ConversationMessagePart[],
  status: ConversationAssistantMessage["status"] = { type: "running" },
): ConversationAssistantMessage => ({ id, role: "assistant", status, parts });

const writing = (id: string, text: string) =>
  reply(id, [
    { type: "step-start" },
    { type: "text", text, state: "streaming" },
  ]);

const answered = (id: string, text: string) =>
  reply(id, [{ type: "step-start" }, { type: "text", text, state: "done" }], {
    type: "complete",
  });

/** The turn stopped where it stood: its last reply cancelled with the text it had. */
const stoppedAt = (view: ConversationView): ConversationView => {
  const last = view.messages.at(-1);
  return {
    ...view,
    ...atRest,
    messages:
      last?.role === "assistant"
        ? [
            ...view.messages.slice(0, -1),
            {
              ...last,
              status: { type: "incomplete", reason: "cancelled" },
              parts: last.parts.map((part) =>
                part.type === "text" ? { ...part, state: "done" } : part,
              ),
            },
          ]
        : view.messages,
  };
};

const sentReply =
  "Let's sketch it as a Petri net. Each stage your process passes through becomes a place, and each move from one stage to the next becomes a transition. Tokens stand for the things that move: orders, patients or parcels. Once the stages are named, we can decide how many tokens each place starts with and what each transition needs before it fires.";

/** How many words a Stop lets through before it takes effect. */
const wordsAfterStop = 3;

/**
 * A send gets a reply a word at a time; a Stop is acknowledged at once, lets
 * a few more words through, then ends the reply where it stands.
 */
const chat: ScriptedBranches = {
  send: ({ text }, { view }) => {
    const history: readonly ConversationMessage[] = view.messages;
    const asked = question(`user-${history.length + 1}`, text);
    const replyId = `assistant-${history.length + 2}`;
    const withReply = (soFar: string): ConversationView => ({
      ...ownTurn,
      messages: [...history, asked, writing(replyId, soFar)],
    });
    return [
      {
        after: 0,
        view: {
          ...atRest,
          isRunning: true,
          messages: [...history, { ...asked, sendState: "sending" }],
        },
      },
      { after: 400, view: { ...ownTurn, messages: [...history, asked] } },
      {
        after: 900,
        view: {
          ...ownTurn,
          messages: [
            ...history,
            asked,
            reply(replyId, [{ type: "step-start" }]),
          ],
        },
      },
      ...typeOut(sentReply, withReply, { every: 110 }),
      {
        after: 400,
        view: {
          ...atRest,
          messages: [...history, asked, answered(replyId, sentReply)],
        },
      },
    ];
  },
  stop: ({ view, pending }) => {
    if (!view.mayStop || view.stopPending) return undefined;
    const further = pending
      .filter((step) => step.view.isRunning)
      .slice(0, wordsAfterStop)
      .map((step) => ({ ...step, view: { ...step.view, stopPending: true } }));
    return [
      { after: 0, view: { ...view, stopPending: true } },
      ...further,
      { after: 600, view: stoppedAt(further.at(-1)?.view ?? view) },
    ];
  },
};

/** Nothing said yet: type and Send, and the reply writes itself out. */
export const sendAndReply: ScriptedConversation = {
  initial: emptyThread,
  on: chat,
};

const stopQuestion = "How does a warehouse pick and pack an order?";
const stopAnswer =
  "An order arrives and waits in the Received place until a picker is free. Picking takes one picker token and the order together, and moves the order to Picked once every line is on the trolley. Packing then needs a free bench: the order goes to Packed, the bench comes back, and a label is printed. Finally the courier collects packed orders in batches, so a transition that fires only when five are waiting moves them to Dispatched. Each of those stages can carry a duration, so a run shows where orders pile up during the busiest hour of the day.";

/** A long reply already writing: Stop it part-way. */
export const stopAReply: ScriptedConversation = {
  initial: {
    ...ownTurn,
    messages: [
      question("user-1", stopQuestion),
      writing("assistant-2", "An order arrives"),
    ],
  },
  steps: [
    ...typeOut(
      stopAnswer,
      (soFar) => ({
        ...ownTurn,
        messages: [
          question("user-1", stopQuestion),
          writing("assistant-2", soFar),
        ],
      }),
      { every: 160, from: 3 },
    ),
    {
      after: 400,
      view: {
        ...atRest,
        messages: [
          question("user-1", stopQuestion),
          answered("assistant-2", stopAnswer),
        ],
      },
    },
  ],
  on: chat,
};

const earlierQuestion = question(
  "user-1",
  "What should the bakery model start with?",
);
const earlierAnswer = answered(
  "assistant-2",
  "Start with the ovens: dough waits, bakes in an oven, then cools on a rack.",
);
const othersQuestion = question(
  "user-3",
  "Add a proving stage before the ovens.",
);
const othersAnswer =
  "Added a Proving place between Dough and Baking. Dough now rests there for forty minutes before an oven can take it, so the ovens wait less and the racks fill more evenly.";

/** Another page sends while this one watches: its turn arrives and settles here. */
export const anotherPagesTurn: ScriptedConversation = {
  initial: { ...atRest, messages: [earlierQuestion, earlierAnswer] },
  steps: [
    {
      after: 2000,
      view: {
        ...othersTurn,
        messages: [earlierQuestion, earlierAnswer, othersQuestion],
      },
    },
    {
      after: 1200,
      view: {
        ...othersTurn,
        messages: [
          earlierQuestion,
          earlierAnswer,
          othersQuestion,
          reply("assistant-4", [{ type: "step-start" }]),
        ],
      },
    },
    ...typeOut(
      othersAnswer,
      (soFar) => ({
        ...othersTurn,
        messages: [
          earlierQuestion,
          earlierAnswer,
          othersQuestion,
          writing("assistant-4", soFar),
        ],
      }),
      { every: 140 },
    ),
    {
      after: 500,
      view: {
        ...atRest,
        messages: [
          earlierQuestion,
          earlierAnswer,
          othersQuestion,
          answered("assistant-4", othersAnswer),
        ],
      },
    },
  ],
  on: chat,
};

const commitQuestion = question(
  "user-1",
  "Note that no order should wait more than five minutes.",
);
const commitAnswer =
  "Noted: no order should wait more than five minutes. I'll check the queue against that limit whenever we run the model.";
const answerText = { type: "text", text: commitAnswer, state: "done" } as const;

const commitInput = { entries: [], endTurn: true };
const commitRunning = {
  type: "dynamic-tool",
  toolName: brunchTools.ledgerCommit,
  toolCallId: "commit-1",
  state: "input-available",
  input: commitInput,
} as const satisfies ConversationMessagePart;
const commitRecorded = {
  ...commitRunning,
  state: "output-available",
  output: { status: "recorded", commitId: "commit-1", revision: 1, ids: [] },
} as const satisfies ConversationMessagePart;

const commitTurn = (
  parts: readonly ConversationMessagePart[],
): ConversationView => ({
  ...ownTurn,
  messages: [commitQuestion, reply("assistant-2", parts)],
});

const answerWritten: readonly ScriptedStep[] = typeOut(
  commitAnswer,
  (soFar) =>
    commitTurn([
      { type: "step-start" },
      { type: "text", text: soFar, state: "streaming" },
    ]),
  { every: 120 },
);

const commitSettled = (
  parts: readonly ConversationMessagePart[],
): ScriptedStep => ({
  after: 5000,
  view: {
    ...atRest,
    messages: [
      commitQuestion,
      reply("assistant-2", parts, { type: "complete" }),
    ],
  },
});

/** The answer is written and the closing commit runs in the same step. */
export const closingCommitInSameStep: ScriptedConversation = {
  initial: commitTurn([{ type: "step-start" }]),
  steps: [
    ...answerWritten,
    {
      after: 400,
      view: commitTurn([{ type: "step-start" }, answerText, commitRunning]),
    },
    commitSettled([{ type: "step-start" }, answerText, commitRecorded]),
  ],
  on: chat,
};

/** The answer is written, and the closing commit comes in a step of its own. */
export const closingCommitInNextStep: ScriptedConversation = {
  initial: commitTurn([{ type: "step-start" }]),
  steps: [
    ...answerWritten,
    {
      after: 400,
      view: commitTurn([
        { type: "step-start" },
        answerText,
        { type: "step-start" },
      ]),
    },
    {
      after: 2500,
      view: commitTurn([
        { type: "step-start" },
        answerText,
        { type: "step-start" },
        commitRunning,
      ]),
    },
    commitSettled([
      { type: "step-start" },
      answerText,
      { type: "step-start" },
      commitRecorded,
    ]),
  ],
  on: chat,
};
