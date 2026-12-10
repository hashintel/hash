/**
 * Conversations at rest, as a source publishes them: each a settled history
 * the thread draws without a reply running.
 */

import type {
  ConversationAssistantMessage,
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

const userMessage = (id: string, text: string): ConversationUserMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const finishedAnswer = (
  id: string,
  text: string,
): ConversationAssistantMessage => ({
  id,
  role: "assistant",
  status: { type: "complete" },
  parts: [{ type: "step-start" }, { type: "text", text, state: "done" }],
});

/** Nothing said yet. */
export const emptyThread: ConversationView = { ...atRest, messages: [] };

/** One question and its answer, settled. */
export const finishedReply: ConversationView = {
  ...atRest,
  messages: [
    userMessage("user-1", "Model a coffee shop's order queue."),
    finishedAnswer(
      "assistant-1",
      "Orders arrive, wait in a queue, and a barista serves them one at a time.",
    ),
  ],
};

const longExchanges: readonly (readonly [question: string, answer: string])[] =
  [
    [
      "I want to model the waiting room at a small walk-in clinic.",
      "Let's start with the people. Patients arrive at the front desk, check in, wait to be called, see a clinician and leave. I'd make each of those stages a place, and the moves between them transitions: arrive, check in, call, finish.",
    ],
    [
      "How many clinicians should there be?",
      "Two is a good start for a small clinic. I'd model them as tokens in a place of their own, Free clinicians. Calling a patient takes one clinician from there, and finishing a visit puts them back, so no more than two visits can run at once.",
    ],
    [
      "Patients don't all take the same time.",
      "Then the finish transition can take a duration drawn per visit. A short check-up might take ten minutes and a longer visit thirty; a distribution between those keeps the queue realistic without tracking every kind of visit.",
    ],
    [
      "Some patients are urgent and should go first.",
      "We can split the waiting place in two: Waiting and Waiting, urgent. The call transition for urgent patients takes priority, so a free clinician always picks an urgent patient first when there is one.",
    ],
    [
      "What happens at lunchtime?",
      "A lunch break can take a clinician token out of Free clinicians for a while and return it afterwards. If both go at once the queue simply grows, which is worth seeing in a run: it shows how long the afternoon takes to recover.",
    ],
    [
      "Can I see how long people wait?",
      "Yes. Each patient token can carry the time it entered Waiting, and the call transition can record the difference. Run the net for a simulated day and the average and longest waits come out of those records.",
    ],
    [
      "Let's add a second front desk.",
      "That's one more token in a Free desks place, which check-in takes and returns. With a second desk, check-in stops being where people queue, and the wait moves to the clinicians, which is the part you can actually change.",
    ],
  ];

/** Enough exchanges that the thread scrolls. */
export const longConversation: ConversationView = {
  ...atRest,
  messages: longExchanges.flatMap(([question, answer], index) => [
    userMessage(`user-${index + 1}`, question),
    finishedAnswer(`assistant-${index + 1}`, answer),
  ]),
};

/** A reply stopped part-way through: its text so far, and nothing after it. */
export const stoppedReply: ConversationView = {
  ...atRest,
  messages: [
    userMessage(
      "user-1",
      "Walk me through how a library lends and takes back its books.",
    ),
    {
      id: "assistant-1",
      role: "assistant",
      status: { type: "incomplete", reason: "cancelled" },
      parts: [
        { type: "step-start" },
        {
          type: "text",
          text: "A book starts on the shelf. When a member borrows it, it moves to On loan, and the member's",
          state: "done",
        },
      ],
    },
  ],
};

/** A turn that failed before it wrote anything. */
export const failedTurn: ConversationView = {
  ...atRest,
  messages: [
    userMessage("user-1", "Add a second barista to the coffee shop."),
    {
      id: "assistant-1",
      role: "assistant",
      status: { type: "incomplete", reason: "error" },
      parts: [{ type: "step-start" }],
    },
  ],
};

/**
 * A turn that completed without replying: it checked the net and ended on the
 * check's result, with no text after it.
 */
export const noReply: ConversationView = {
  ...atRest,
  messages: [
    userMessage("user-1", "Does the net compile now?"),
    {
      id: "assistant-1",
      role: "assistant",
      status: { type: "complete", noReply: true },
      parts: [
        { type: "step-start" },
        {
          type: "tool-getNetCompilationErrors",
          toolCallId: "call-1",
          state: "output-available",
          input: {},
          // The check's own words for a net with nothing to report.
          output:
            "No errors or warnings found in net function code. Scenario and metric compilation is checked when creating an experiment.",
        },
      ],
    },
  ],
};
