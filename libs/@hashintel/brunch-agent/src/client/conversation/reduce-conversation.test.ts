import { expect, test } from "vitest";

import {
  initialConversationState,
  reduceConversation,
  sendNotices,
  stopNotices,
} from "./reduce-conversation";
import { selectConversationStateView } from "./select-conversation-state-view";

import type {
  ConversationRecordMessage,
  ConversationRecordSettlement,
  ObservedConversation,
} from "./conversation-record";
import type {
  ConversationCommand,
  ConversationEvent,
  ConversationState,
  ConversationTools,
} from "./reduce-conversation";

const tools: ConversationTools = {
  runsInBrowser: (toolName) => toolName === "readNetOutline",
};

const userMessage = (
  id: string,
  submissionId: string,
): ConversationRecordMessage => ({
  id,
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId,
  parts: [{ type: "text", text: "Read the net.", state: "done" }],
});

type ToolState =
  | "input-streaming"
  | "input-available"
  | "output-available"
  | "output-error";

const toolPart = (
  toolCallId: string,
  state: ToolState,
  toolName = "readNetOutline",
): ConversationRecordMessage["parts"][number] =>
  state === "output-available"
    ? {
        type: "dynamic-tool",
        toolName,
        toolCallId,
        state,
        input: {},
        output: { title: "Queue" },
      }
    : state === "output-error"
      ? {
          type: "dynamic-tool",
          toolName,
          toolCallId,
          state,
          input: {},
          errorText:
            "Browser call lease expired; an attempted document effect is unknown.",
        }
      : state === "input-available"
        ? { type: "dynamic-tool", toolName, toolCallId, state, input: {} }
        : {
            type: "dynamic-tool",
            toolName,
            toolCallId,
            state,
            input: undefined,
          };

const assistantMessage = (
  submissionId: string,
  parts: ConversationRecordMessage["parts"],
): ConversationRecordMessage => ({
  id: `assistant-${submissionId}`,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts,
});

const observed = (
  messages: readonly ConversationRecordMessage[],
  settlements: readonly ConversationRecordSettlement[] = [],
): ConversationEvent => {
  const observation: ObservedConversation = {
    phase: "live",
    record: { conversationId: "conversation-1", messages, settlements },
    error: undefined,
  };
  return { type: "observed", observation };
};

/** Runs events in order, collecting every command they emit. */
const run = (
  events: readonly ConversationEvent[],
  from: ConversationState = initialConversationState,
) =>
  events.reduce(
    ({ state, commands }, event) => {
      const step = reduceConversation(state, event, tools);
      return { state: step.state, commands: [...commands, ...step.commands] };
    },
    { state: from, commands: [] as ConversationCommand[] },
  );

const sent = run([
  { type: "sendRequested", messageId: "page-1", text: "Read the net." },
  { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
]).state;

test("a send emits one submit, and its admission adds the submission this page started", () => {
  const requested = reduceConversation(
    initialConversationState,
    { type: "sendRequested", messageId: "page-1", text: "Read the net." },
    tools,
  );
  expect(requested.commands).toEqual([
    {
      type: "submit",
      send: {
        messageId: "page-1",
        text: "Read the net.",
        context: undefined,
        state: "sending",
      },
    },
  ]);
  expect(requested.state.sends).toHaveLength(1);

  const admitted = reduceConversation(
    requested.state,
    { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
    tools,
  );
  expect(admitted.commands).toEqual([]);
  expect([...admitted.state.submissionsStartedHere]).toEqual(["submission-1"]);
  expect(admitted.state.sends).toEqual([
    {
      messageId: "page-1",
      text: "Read the net.",
      context: undefined,
      state: "admitted",
      submissionId: "submission-1",
    },
  ]);
});

test("a send is dropped once the record shows its submission, whatever the recorded text", () => {
  const before = reduceConversation(
    sent,
    observed([
      {
        ...userMessage("recorded-1", "submission-2"),
        parts: [{ type: "text", text: "Read the net.", state: "done" }],
      },
    ]),
    tools,
  );
  expect(before.state.sends).toHaveLength(1);

  const after = reduceConversation(
    sent,
    observed([
      {
        ...userMessage("recorded-1", "submission-1"),
        parts: [{ type: "text", text: "Framed differently.", state: "done" }],
      },
    ]),
    tools,
  );
  expect(after.state.sends).toEqual([]);
});

test("an issued browser call of a submission this page started is started once, in the record's order", () => {
  const record = [
    userMessage("recorded-1", "submission-1"),
    assistantMessage("submission-1", [
      toolPart("call-1", "input-available"),
      toolPart("call-2", "input-available"),
      toolPart("call-3", "input-streaming"),
      toolPart("call-4", "input-available", "askQuestion"),
    ]),
  ];
  const first = reduceConversation(sent, observed(record), tools);
  expect(first.commands).toEqual([
    {
      type: "startCall",
      call: {
        toolCallId: "call-1",
        toolName: "readNetOutline",
        submissionId: "submission-1",
        input: {},
      },
    },
    {
      type: "startCall",
      call: {
        toolCallId: "call-2",
        toolName: "readNetOutline",
        submissionId: "submission-1",
        input: {},
      },
    },
  ]);
  expect(first.state.calls.get("call-1")?.status).toBe("waiting");

  const again = reduceConversation(first.state, observed(record), tools);
  expect(again.commands).toEqual([]);
});

test("a call issued before the admission arrives is started by the admission", () => {
  const record = [
    userMessage("recorded-1", "submission-1"),
    assistantMessage("submission-1", [toolPart("call-1", "input-available")]),
  ];
  const { state, commands } = run([
    { type: "sendRequested", messageId: "page-1", text: "Read the net." },
    observed(record),
    { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
  ]);
  expect(commands.map((command) => command.type)).toEqual([
    "submit",
    "startCall",
  ]);
  expect(state.sends).toEqual([]);
});

test("an issued call of a submission this page did not start is never started", () => {
  const { state, commands } = run(
    [
      observed([
        userMessage("recorded-2", "submission-2"),
        assistantMessage("submission-2", [
          toolPart("call-1", "input-available"),
        ]),
      ]),
    ],
    sent,
  );
  expect(commands).toEqual([]);
  expect(state.calls.size).toBe(0);
});

const startedCall = reduceConversation(
  sent,
  observed([
    userMessage("recorded-1", "submission-1"),
    assistantMessage("submission-1", [toolPart("call-1", "input-available")]),
  ]),
  tools,
).state;

test("a started call is aborted when its part leaves the record", () => {
  const step = reduceConversation(
    startedCall,
    observed([
      userMessage("recorded-1", "submission-1"),
      assistantMessage("submission-1", []),
    ]),
    tools,
  );
  expect(step.commands).toEqual([{ type: "abortCall", toolCallId: "call-1" }]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
});

test("a started call is aborted when its submission settles", () => {
  const step = reduceConversation(
    startedCall,
    observed(
      [
        userMessage("recorded-1", "submission-1"),
        assistantMessage("submission-1", [
          toolPart("call-1", "input-available"),
        ]),
      ],
      [{ submissionId: "submission-1", outcome: "aborted" }],
    ),
    tools,
  );
  expect(step.commands).toEqual([{ type: "abortCall", toolCallId: "call-1" }]);
});

const answeredRecord = observed([
  userMessage("recorded-1", "submission-1"),
  assistantMessage("submission-1", [toolPart("call-1", "output-available")]),
]);

test("a waiting call answered by the record ends done and is aborted", () => {
  const step = reduceConversation(startedCall, answeredRecord, tools);
  expect(step.commands).toEqual([{ type: "abortCall", toolCallId: "call-1" }]);
  expect(step.state.calls.get("call-1")?.status).toBe("done");
});

const runningCall = reduceConversation(
  startedCall,
  { type: "callStatusChanged", toolCallId: "call-1", status: "running" },
  tools,
).state;

test("a running call whose own output reaches the record ends done, is aborted, and a later done report is ignored", () => {
  const answered = reduceConversation(runningCall, answeredRecord, tools);
  expect(answered.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
  ]);
  expect(answered.state.calls.get("call-1")?.status).toBe("done");

  const reported = reduceConversation(
    answered.state,
    { type: "callStatusChanged", toolCallId: "call-1", status: "done" },
    tools,
  );
  expect(reported.state).toBe(answered.state);
  expect(reported.commands).toEqual([]);
  const later = reduceConversation(reported.state, answeredRecord, tools);
  expect(later.commands).toEqual([]);
  expect(later.state.calls.get("call-1")?.status).toBe("done");
});

test("a running call the server ends with an error ends failed and is aborted", () => {
  const step = reduceConversation(
    runningCall,
    observed([
      userMessage("recorded-1", "submission-1"),
      assistantMessage("submission-1", [toolPart("call-1", "output-error")]),
    ]),
    tools,
  );
  // The call's own error, if `run` throws one, is still reported.
  expect(step.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1", reportsError: true },
  ]);
  expect(step.state.calls.get("call-1")?.status).toBe("failed");
});

test("a call its runner already reported done is not aborted by its output", () => {
  const done = reduceConversation(
    runningCall,
    { type: "callStatusChanged", toolCallId: "call-1", status: "done" },
    tools,
  ).state;
  const step = reduceConversation(done, answeredRecord, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.calls.get("call-1")?.status).toBe("done");
});

const failedRecord = observed([
  userMessage("recorded-1", "submission-1"),
  assistantMessage("submission-1", [toolPart("call-1", "output-error")]),
]);

test("a call its runner reported failed ends done once the record shows its output, as when the result's answer was lost", () => {
  const failed = reduceConversation(
    runningCall,
    { type: "callStatusChanged", toolCallId: "call-1", status: "failed" },
    tools,
  ).state;
  const step = reduceConversation(failed, answeredRecord, tools);
  // The runner has finished: there is nothing to abort.
  expect(step.commands).toEqual([]);
  expect(step.state.calls.get("call-1")?.status).toBe("done");
});

test("a call its runner reported done ends failed once the record shows the server failed it", () => {
  const done = reduceConversation(
    runningCall,
    { type: "callStatusChanged", toolCallId: "call-1", status: "done" },
    tools,
  ).state;
  const step = reduceConversation(done, failedRecord, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.calls.get("call-1")?.status).toBe("failed");
});

test("a runner status that contradicts the record's output after it is ignored", () => {
  const answered = reduceConversation(runningCall, answeredRecord, tools).state;
  const reported = reduceConversation(
    answered,
    { type: "callStatusChanged", toolCallId: "call-1", status: "failed" },
    tools,
  );
  expect(reported.state).toBe(answered);
  expect(reported.state.calls.get("call-1")?.status).toBe("done");
});

test.each([
  ["output-available", "done", { type: "abortCall", toolCallId: "call-1" }],
  [
    "output-error",
    "failed",
    { type: "abortCall", toolCallId: "call-1", reportsError: true },
  ],
] as const)(
  "a running call whose %s arrives with its submission's settlement ends %s",
  (state, status, abort) => {
    const step = reduceConversation(
      runningCall,
      observed(
        [
          userMessage("recorded-1", "submission-1"),
          assistantMessage("submission-1", [toolPart("call-1", state)]),
        ],
        [{ submissionId: "submission-1", outcome: "completed" }],
      ),
      tools,
    );
    expect(step.commands).toEqual([abort]);
    expect(step.state.calls.get("call-1")?.status).toBe(status);
  },
);

test.each([
  ["a Stop", { type: "stopRequested" }],
  ["leaving", { type: "pageLeft" }],
] as const)(
  "a call ended by %s stays ended when its output reaches the record later",
  (_name, event) => {
    const stopped = reduceConversation(runningCall, event, tools).state;
    expect(stopped.calls.get("call-1")?.status).toBe("ended");
    for (const record of [answeredRecord, failedRecord]) {
      const step = reduceConversation(stopped, record, tools);
      expect(step.commands).toEqual([]);
      expect(step.state.calls.get("call-1")?.status).toBe("ended");
    }
  },
);

test("a call ended when its part left the record stays ended when the part returns with an output", () => {
  const ended = reduceConversation(
    startedCall,
    observed([userMessage("recorded-1", "submission-1")]),
    tools,
  ).state;
  const step = reduceConversation(ended, answeredRecord, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
});

test("a status reported after a call ended is ignored", () => {
  const ended = reduceConversation(
    startedCall,
    observed([userMessage("recorded-1", "submission-1")]),
    tools,
  ).state;
  const step = reduceConversation(
    ended,
    { type: "callStatusChanged", toolCallId: "call-1", status: "failed" },
    tools,
  );
  expect(step.state).toBe(ended);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
});

const context = { versionLoad: "version-1" };

const requested: ConversationEvent = {
  type: "sendRequested",
  messageId: "page-1",
  text: "Read the net.",
  context,
};

const sending = reduceConversation(
  initialConversationState,
  requested,
  tools,
).state;

const lost = new TypeError("The network connection was lost.");

test("a send the server did not admit is removed, its text restored and a notice set", () => {
  const refusal = new Error("Rejected before admission.");
  const step = reduceConversation(
    sending,
    {
      type: "sendRefused",
      messageId: "page-1",
      reason: "not-admitted",
      error: refusal,
    },
    tools,
  );
  expect(step.state.sends).toEqual([]);
  expect(step.state.notice).toEqual(sendNotices.notAdmitted);
  expect(step.commands).toEqual([
    { type: "restoreDraft", text: "Read the net." },
    { type: "report", error: refusal },
  ]);
  const view = selectConversationStateView(step.state);
  expect(view.notice).toEqual(sendNotices.notAdmitted);
  expect(view.isRunning).toBe(false);
});

test("an unconfirmed send is sent once more with the same id and context, then shown unconfirmed", () => {
  const first = reduceConversation(
    sending,
    { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
    tools,
  );
  const confirming = {
    messageId: "page-1",
    text: "Read the net.",
    context,
    state: "confirming",
  };
  expect(first.state.sends).toEqual([confirming]);
  expect(first.commands).toEqual([{ type: "submit", send: confirming }]);
  expect(selectConversationStateView(first.state).isRunning).toBe(true);

  const second = reduceConversation(
    first.state,
    {
      type: "sendRefused",
      messageId: "page-1",
      reason: "unconfirmed",
      error: lost,
    },
    tools,
  );
  expect(second.state.sends).toEqual([{ ...confirming, state: "unconfirmed" }]);
  expect(second.state.notice).toBeUndefined();
  expect(second.commands).toEqual([{ type: "report", error: lost }]);

  const view = selectConversationStateView(second.state);
  expect(view.isRunning).toBe(false);
  expect(view.messages).toEqual([
    {
      id: "page-1",
      role: "user",
      parts: [{ type: "text", text: "Read the net." }],
      sendState: "unconfirmed",
    },
  ]);
});

const unconfirmed = run(
  [
    { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
    { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
  ],
  sending,
).state;

test("a retried send is sent again with the same id and context", () => {
  const step = reduceConversation(
    unconfirmed,
    { type: "sendRetried", messageId: "page-1" },
    tools,
  );
  const retried = {
    messageId: "page-1",
    text: "Read the net.",
    context,
    state: "sending",
    retried: true,
  };
  expect(step.state.sends).toEqual([retried]);
  expect(step.commands).toEqual([{ type: "submit", send: retried }]);
});

const refusedAgain = new Error("Rejected before admission.");

test("a repeat refused as not admitted after a lost answer leaves the send unconfirmed, never not sent", () => {
  const confirming = reduceConversation(
    sending,
    { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
    tools,
  ).state;
  const step = reduceConversation(
    confirming,
    {
      type: "sendRefused",
      messageId: "page-1",
      reason: "not-admitted",
      error: refusedAgain,
    },
    tools,
  );
  expect(step.state.sends).toEqual([
    {
      messageId: "page-1",
      text: "Read the net.",
      context,
      state: "unconfirmed",
    },
  ]);
  expect(step.state.notice).toEqual(sendNotices.mayNotBeSent);
  expect(step.commands).toEqual([{ type: "report", error: refusedAgain }]);
  const view = selectConversationStateView(step.state);
  expect(view.isRunning).toBe(false);
  expect(view.messages).toEqual([
    {
      id: "page-1",
      role: "user",
      parts: [{ type: "text", text: "Read the net." }],
      sendState: "unconfirmed",
    },
  ]);
});

test("a retried send refused as not admitted stays unconfirmed, never not sent", () => {
  const retried = reduceConversation(
    unconfirmed,
    { type: "sendRetried", messageId: "page-1" },
    tools,
  ).state;
  const step = reduceConversation(
    retried,
    {
      type: "sendRefused",
      messageId: "page-1",
      reason: "not-admitted",
      error: refusedAgain,
    },
    tools,
  );
  expect(step.state.sends).toEqual([
    {
      messageId: "page-1",
      text: "Read the net.",
      context,
      state: "unconfirmed",
      retried: true,
    },
  ]);
  expect(step.state.notice).toEqual(sendNotices.mayNotBeSent);
  expect(step.commands).toEqual([{ type: "report", error: refusedAgain }]);
});

test("a retried send whose answer is lost is sent once more, then shown unconfirmed", () => {
  const { state, commands } = run(
    [
      { type: "sendRetried", messageId: "page-1" },
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      {
        type: "sendRefused",
        messageId: "page-1",
        reason: "unconfirmed",
        error: lost,
      },
    ],
    unconfirmed,
  );
  expect(commands.map(({ type }) => type)).toEqual([
    "submit",
    "submit",
    "report",
  ]);
  expect(state.sends.map((send) => send.state)).toEqual(["unconfirmed"]);
  expect(state.notice).toBeUndefined();
});

test("a refusal for a send already unconfirmed is ignored", () => {
  const step = reduceConversation(
    unconfirmed,
    { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
    tools,
  );
  expect(step.state).toBe(unconfirmed);
  expect(step.commands).toEqual([]);
});

test("a retry of a send that is not unconfirmed does nothing", () => {
  const step = reduceConversation(
    sending,
    { type: "sendRetried", messageId: "page-1" },
    tools,
  );
  expect(step.state).toBe(sending);
  expect(step.commands).toEqual([]);
});

test("a refusal for a send already admitted is ignored", () => {
  const step = reduceConversation(
    sent,
    { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
    tools,
  );
  expect(step.state).toBe(sent);
  expect(step.commands).toEqual([]);
});

const another: ConversationEvent = {
  type: "sendRequested",
  messageId: "page-2",
  text: "Add a place.",
};

test("a send while another page's submission runs is refused with a notice and its text restored", () => {
  const running = reduceConversation(
    initialConversationState,
    observed([userMessage("recorded-9", "submission-9")]),
    tools,
  ).state;
  const step = reduceConversation(running, another, tools);
  expect(step.state.sends).toEqual([]);
  expect(step.state.notice).toEqual(sendNotices.replyRunning);
  expect(step.commands).toEqual([
    { type: "restoreDraft", text: "Add a place." },
  ]);

  const settled = reduceConversation(
    running,
    observed(
      [userMessage("recorded-9", "submission-9")],
      [{ submissionId: "submission-9", outcome: "completed" }],
    ),
    tools,
  ).state;
  expect(
    reduceConversation(settled, another, tools).commands.map(
      ({ type }) => type,
    ),
  ).toEqual(["submit"]);
});

test("a send while this page's send is not yet matched is refused", () => {
  for (const state of [sending, sent]) {
    const step = reduceConversation(state, another, tools);
    expect(step.state.sends).toBe(state.sends);
    expect(step.state.notice).toEqual(sendNotices.replyRunning);
    expect(step.commands).toEqual([
      { type: "restoreDraft", text: "Add a place." },
    ]);
  }
});

test("an unconfirmed send does not hold back a new one when no submission runs", () => {
  const step = reduceConversation(unconfirmed, another, tools);
  expect(
    step.state.sends.map(({ messageId, state }) => [messageId, state]),
  ).toEqual([
    ["page-1", "unconfirmed"],
    ["page-2", "sending"],
  ]);
  expect(step.commands.map(({ type }) => type)).toEqual(["submit"]);
});

test("a dismissed notice is cleared", () => {
  const noticed = reduceConversation(sending, another, tools).state;
  expect(noticed.notice).toBeDefined();
  const step = reduceConversation(noticed, { type: "noticeDismissed" }, tools);
  expect(step.state.notice).toBeUndefined();
  expect(selectConversationStateView(step.state).notice).toBeUndefined();
});

test("the may-not-have-been-sent notice clears when the retried send is admitted", () => {
  const { state } = run(
    [
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
      { type: "sendRetried", messageId: "page-1" },
    ],
    sending,
  );
  expect(state.notice).toEqual(sendNotices.mayNotBeSent);
  const admitted = reduceConversation(
    state,
    { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
    tools,
  );
  expect(admitted.state.notice).toBeUndefined();
  expect(selectConversationStateView(admitted.state).notice).toBeUndefined();
});

test("another notice stays when a send is admitted", () => {
  const noticed = { ...sending, notice: sendNotices.replyRunning };
  const admitted = reduceConversation(
    noticed,
    { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
    tools,
  );
  expect(admitted.state.notice).toEqual(sendNotices.replyRunning);
});

// Stop and leave.

const otherPageRunning = reduceConversation(
  initialConversationState,
  observed([
    userMessage("recorded-9", "submission-9"),
    assistantMessage("submission-9", [toolPart("call-9", "input-available")]),
  ]),
  tools,
).state;

test("a page may stop another page's running reply, and Stop shows pending until the record settles it", () => {
  const before = selectConversationStateView(otherPageRunning);
  expect(before).toMatchObject({
    isRunning: true,
    mayStop: true,
    stopPending: false,
  });

  const step = reduceConversation(
    otherPageRunning,
    { type: "stopRequested" },
    tools,
  );
  expect(step.state.stop).toEqual({
    id: 1,
    submissionIds: ["submission-9"],
    reason: "user",
    state: "requested",
  });
  expect(step.commands).toEqual([
    { type: "stop", stopId: 1, submissionId: "submission-9", reason: "user" },
  ]);
  const pending = selectConversationStateView(step.state);
  expect(pending).toMatchObject({ mayStop: false, stopPending: true });
  // Not stopped until the record says so.
  expect(pending.messages.at(-1)).toMatchObject({
    status: { type: "running" },
  });

  const again = reduceConversation(
    step.state,
    { type: "stopRequested" },
    tools,
  );
  expect(again.state).toBe(step.state);
  expect(again.commands).toEqual([]);

  const settled = reduceConversation(
    step.state,
    observed(
      [
        userMessage("recorded-9", "submission-9"),
        assistantMessage("submission-9", [toolPart("call-9", "output-error")]),
      ],
      [{ submissionId: "submission-9", outcome: "aborted" }],
    ),
    tools,
  );
  expect(settled.state.stop).toBeUndefined();
  const view = selectConversationStateView(settled.state);
  expect(view).toMatchObject({
    isRunning: false,
    mayStop: false,
    stopPending: false,
  });
  expect(view.messages.at(-1)).toMatchObject({
    status: { type: "incomplete", reason: "cancelled" },
  });
});

test("a pending Stop clears however its submission settles", () => {
  const stopped = reduceConversation(
    otherPageRunning,
    { type: "stopRequested" },
    tools,
  ).state;
  const completed = reduceConversation(
    stopped,
    observed(
      [userMessage("recorded-9", "submission-9")],
      [{ submissionId: "submission-9", outcome: "completed" }],
    ),
    tools,
  );
  expect(completed.state.stop).toBeUndefined();
  const view = selectConversationStateView(completed.state);
  expect(view.stopPending).toBe(false);
});

test("a Stop with nothing running does nothing", () => {
  const step = reduceConversation(
    initialConversationState,
    { type: "stopRequested" },
    tools,
  );
  expect(step.state).toBe(initialConversationState);
  expect(step.commands).toEqual([]);
  expect(selectConversationStateView(step.state).mayStop).toBe(false);
});

test("a Stop of this page's reply ends its calls that are not done, and no more of them start", () => {
  const step = reduceConversation(
    runningCall,
    { type: "stopRequested" },
    tools,
  );
  expect(step.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
    { type: "stop", stopId: 1, submissionId: "submission-1", reason: "user" },
  ]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");

  const later = reduceConversation(
    step.state,
    observed([
      userMessage("recorded-1", "submission-1"),
      assistantMessage("submission-1", [
        toolPart("call-1", "input-available"),
        toolPart("call-2", "input-available"),
      ]),
    ]),
    tools,
  );
  expect(later.commands).toEqual([]);
});

test("a Stop while this page's send is being admitted waits for the admission, then stops its submission", () => {
  const step = reduceConversation(sending, { type: "stopRequested" }, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.stop).toEqual({
    id: 1,
    submissionIds: [],
    awaiting: ["page-1"],
    reason: "user",
    state: "requested",
  });
  expect(selectConversationStateView(step.state)).toMatchObject({
    isRunning: true,
    mayStop: false,
    stopPending: true,
  });

  // The record shows the submission and a call before the admission arrives.
  const { state, commands } = run(
    [
      observed([
        userMessage("recorded-1", "submission-1"),
        assistantMessage("submission-1", [
          toolPart("call-1", "input-available"),
        ]),
      ]),
      {
        type: "sendAdmitted",
        messageId: "page-1",
        submissionId: "submission-1",
      },
    ],
    step.state,
  );
  expect(commands).toEqual([
    { type: "stop", stopId: 1, submissionId: "submission-1", reason: "user" },
  ]);
  expect(state.stop).toMatchObject({
    submissionIds: ["submission-1"],
    state: "requested",
  });
  expect(state.calls.size).toBe(0);
});

test("a Stop that waited for a send the server did not admit ends with it", () => {
  const waiting = reduceConversation(
    sending,
    { type: "stopRequested" },
    tools,
  ).state;
  const step = reduceConversation(
    waiting,
    { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
    tools,
  );
  expect(step.state.stop).toBeUndefined();
  expect(step.commands.map(({ type }) => type)).toEqual([
    "restoreDraft",
    "report",
  ]);

  const unconfirmedAfterStop = run(
    [
      { type: "stopRequested" },
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
    ],
    sending,
  );
  expect(unconfirmedAfterStop.state.stop).toBeUndefined();
  expect(unconfirmedAfterStop.commands.map(({ type }) => type)).not.toContain(
    "stop",
  );
});

test("a Stop that waited for an admission whose submission has already settled does not go out", () => {
  const { state, commands } = run(
    [
      { type: "stopRequested" },
      observed(
        [userMessage("recorded-1", "submission-1")],
        [{ submissionId: "submission-1", outcome: "completed" }],
      ),
      {
        type: "sendAdmitted",
        messageId: "page-1",
        submissionId: "submission-1",
      },
    ],
    sending,
  );
  expect(commands).toEqual([]);
  expect(state.stop).toBeUndefined();
});

test("a Stop the server answers already-settled leaves nothing pending", () => {
  const stopped = reduceConversation(
    otherPageRunning,
    { type: "stopRequested" },
    tools,
  ).state;
  const requested = reduceConversation(
    stopped,
    {
      type: "stopAnswered",
      stopId: 1,
      result: "stop-requested",
    },
    tools,
  );
  expect(requested.state).toBe(stopped);

  const step = reduceConversation(
    stopped,
    {
      type: "stopAnswered",
      stopId: 1,
      result: "already-settled",
    },
    tools,
  );
  expect(step.state.stop).toBeUndefined();
  expect(step.commands).toEqual([]);
  expect(selectConversationStateView(step.state).stopPending).toBe(false);
});

test("a Stop that fails is marked failed, sets a notice and is reported, and the reply's calls run again", () => {
  const stopped = reduceConversation(
    runningCall,
    { type: "stopRequested" },
    tools,
  ).state;
  const failure = new TypeError("The network connection was lost.");
  const step = reduceConversation(
    stopped,
    { type: "stopFailed", stopId: 1, error: failure },
    tools,
  );
  expect(step.state.stop).toEqual({
    id: 1,
    submissionIds: ["submission-1"],
    reason: "user",
    state: "failed",
  });
  expect(step.state.notice).toEqual(stopNotices.failed);
  expect(step.commands).toEqual([{ type: "report", error: failure }]);
  const view = selectConversationStateView(step.state);
  expect(view).toMatchObject({
    mayStop: true,
    stopPending: false,
    notice: stopNotices.failed,
  });

  const observedAgain = reduceConversation(
    step.state,
    observed([
      userMessage("recorded-1", "submission-1"),
      assistantMessage("submission-1", [
        toolPart("call-1", "input-available"),
        toolPart("call-2", "input-available"),
      ]),
    ]),
    tools,
  );
  expect(observedAgain.commands.map(({ type }) => type)).toEqual(["startCall"]);

  const retried = reduceConversation(
    step.state,
    { type: "stopRequested" },
    tools,
  );
  expect(retried.commands).toEqual([
    { type: "stop", stopId: 2, submissionId: "submission-1", reason: "user" },
  ]);
});

test("leaving ends this page's calls and stops the running reply this page started", () => {
  const step = reduceConversation(runningCall, { type: "pageLeft" }, tools);
  expect(step.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
    { type: "stop", stopId: 1, submissionId: "submission-1", reason: "leave" },
  ]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
  expect(step.state.stop).toEqual({
    id: 1,
    submissionIds: ["submission-1"],
    reason: "leave",
    state: "requested",
  });
});

test("leaving with nothing of this page's running stops nothing", () => {
  const otherPage = reduceConversation(
    otherPageRunning,
    { type: "pageLeft" },
    tools,
  );
  expect(otherPage.state).toBe(otherPageRunning);
  expect(otherPage.commands).toEqual([]);

  const settledHere = reduceConversation(
    startedCall,
    observed(
      [userMessage("recorded-1", "submission-1")],
      [{ submissionId: "submission-1", outcome: "completed" }],
    ),
    tools,
  ).state;
  const step = reduceConversation(settledHere, { type: "pageLeft" }, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.stop).toBeUndefined();
});

test("leaving while this page's send is being admitted stops its submission once admitted", () => {
  const { state, commands } = run(
    [
      { type: "pageLeft" },
      {
        type: "sendAdmitted",
        messageId: "page-1",
        submissionId: "submission-1",
      },
    ],
    sending,
  );
  expect(commands).toEqual([
    { type: "stop", stopId: 1, submissionId: "submission-1", reason: "leave" },
  ]);
  expect(state.stop).toMatchObject({
    submissionIds: ["submission-1"],
    reason: "leave",
  });
});

test("a send from this page after leaving withdraws the leave's Stop", () => {
  // One send unconfirmed, a second being admitted when the page is left.
  const left = run([another, { type: "pageLeft" }], unconfirmed);
  expect(left.state.stop).toMatchObject({
    awaiting: ["page-2"],
    reason: "leave",
  });
  const { state, commands } = run(
    [
      { type: "sendRetried", messageId: "page-1" },
      {
        type: "sendAdmitted",
        messageId: "page-2",
        submissionId: "submission-2",
      },
    ],
    left.state,
  );
  expect(state.stop).toBeUndefined();
  expect(commands.map(({ type }) => type)).toEqual(["submit"]);

  // A leave Stop already sent is withdrawn too, so it never goes out.
  const sentStop = reduceConversation(
    { ...runningCall, sends: unconfirmed.sends },
    { type: "pageLeft" },
    tools,
  );
  expect(sentStop.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
    { type: "stop", stopId: 1, submissionId: "submission-1", reason: "leave" },
  ]);
  const withdrawn = reduceConversation(
    sentStop.state,
    { type: "sendRetried", messageId: "page-1" },
    tools,
  );
  expect(withdrawn.state.stop).toBeUndefined();
});

test("a send does not withdraw a Stop the person pressed", () => {
  const stopped = reduceConversation(
    { ...runningCall, sends: unconfirmed.sends },
    { type: "stopRequested" },
    tools,
  ).state;
  const step = reduceConversation(
    stopped,
    { type: "sendRetried", messageId: "page-1" },
    tools,
  );
  expect(step.state.stop).toBe(stopped.stop);
});

test("a pressed Stop whose send ends unconfirmed moves to the first running submission the record shows", () => {
  const { state, commands } = run(
    [
      { type: "stopRequested" },
      observed([
        userMessage("recorded-1", "submission-1"),
        assistantMessage("submission-1", []),
      ]),
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      {
        type: "sendRefused",
        messageId: "page-1",
        reason: "unconfirmed",
        error: lost,
      },
    ],
    sending,
  );
  expect(state.stop).toEqual({
    id: 1,
    submissionIds: ["submission-1"],
    reason: "user",
    state: "requested",
  });
  expect(commands.slice(1)).toEqual([
    { type: "stop", stopId: 1, submissionId: "submission-1", reason: "user" },
    { type: "report", error: lost },
  ]);
  expect(commands[0]?.type).toBe("submit");
  expect(selectConversationStateView(state).stopPending).toBe(true);
});

test("a leave Stop whose send ends unconfirmed clears, though the record shows a running submission", () => {
  const { state, commands } = run(
    [
      { type: "pageLeft" },
      observed([userMessage("recorded-1", "submission-1")]),
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
    ],
    sending,
  );
  expect(state.stop).toBeUndefined();
  expect(commands.map(({ type }) => type)).toEqual(["submit", "report"]);
});

test("leaving after a retry made after a pressed Stop asks for a Stop of the retry alone, beside the pressed one", () => {
  // `page-1` unconfirmed; `page-2` pending at the press; `page-1` retried after it.
  const left = run(
    [
      another,
      { type: "stopRequested" },
      { type: "sendRetried", messageId: "page-1" },
      { type: "pageLeft" },
    ],
    unconfirmed,
  );
  expect(left.state.overtakenStop).toEqual({
    id: 1,
    submissionIds: [],
    awaiting: ["page-2"],
    reason: "user",
    state: "requested",
  });
  expect(left.state.stop).toEqual({
    id: 2,
    submissionIds: [],
    awaiting: ["page-1"],
    reason: "leave",
    state: "requested",
  });
  expect(selectConversationStateView(left.state).stopPending).toBe(true);

  // Each goes out on its own send's admission, keyed to its own submission.
  const retryFirst = run(
    [
      {
        type: "sendAdmitted",
        messageId: "page-1",
        submissionId: "submission-a",
      },
      {
        type: "sendAdmitted",
        messageId: "page-2",
        submissionId: "submission-2",
      },
    ],
    left.state,
  );
  expect(retryFirst.commands).toEqual([
    { type: "stop", stopId: 2, submissionId: "submission-a", reason: "leave" },
    { type: "stop", stopId: 1, submissionId: "submission-2", reason: "user" },
  ]);

  // The pressed Stop's answer changes only it; once the leave's ends, the pressed one is `stop` again.
  const failed = run(
    [{ type: "stopFailed", stopId: 1, error: lost }],
    retryFirst.state,
  );
  expect(failed.state.stop).toMatchObject({ id: 2, state: "requested" });
  expect(failed.state.overtakenStop).toMatchObject({ id: 1, state: "failed" });
  const cleared = run(
    [{ type: "stopAnswered", stopId: 2, result: "already-settled" }],
    failed.state,
  );
  expect(cleared.state.stop).toMatchObject({ id: 1, state: "failed" });
  expect(cleared.state.overtakenStop).toBeUndefined();

  // A leave Stop whose retry is not admitted ends alone; a send after it
  // leaves the pressed Stop as it was.
  const notAdmitted = run(
    [
      { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
      { type: "sendRetried", messageId: "page-1" },
    ],
    left.state,
  );
  expect(notAdmitted.state.stop).toBe(left.state.overtakenStop);
  expect(notAdmitted.state.overtakenStop).toBeUndefined();
  expect(notAdmitted.commands.map(({ type }) => type)).toEqual([
    "report",
    "submit",
  ]);
});

test("a send after leaving withdraws the leave's Stop and gives the pressed Stop it overtook back its place", () => {
  // `page-1` and `page-3` unconfirmed; `page-2` admitted and running at the
  // press; `page-1` retried and admitted after it.
  const pressed = run(
    [
      { type: "sendRequested", messageId: "page-3", text: "Add an arc." },
      { type: "sendRefused", messageId: "page-3", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-3", reason: "unconfirmed" },
      another,
      {
        type: "sendAdmitted",
        messageId: "page-2",
        submissionId: "submission-2",
      },
      { type: "stopRequested" },
      { type: "sendRetried", messageId: "page-1" },
      {
        type: "sendAdmitted",
        messageId: "page-1",
        submissionId: "submission-1",
      },
    ],
    unconfirmed,
  );
  expect(pressed.state.stop).toMatchObject({ submissionIds: ["submission-2"] });
  const left = reduceConversation(pressed.state, { type: "pageLeft" }, tools);
  expect(left.commands).toEqual([
    { type: "stop", stopId: 2, submissionId: "submission-1", reason: "leave" },
  ]);
  expect(left.state.overtakenStop).toBe(pressed.state.stop);
  const withdrawn = reduceConversation(
    left.state,
    { type: "sendRetried", messageId: "page-3" },
    tools,
  );
  expect(withdrawn.state.stop).toBe(pressed.state.stop);
  expect(withdrawn.state.overtakenStop).toBeUndefined();
});

test("only a pending Stop's answer that nothing was running keeps leaving off its submissions", () => {
  // `page-1` and `page-3` unconfirmed; `page-2` running at the press;
  // `page-1` retried and admitted after it; the page then left, and the
  // retry of `page-3` withdrew the leave's Stop.
  const pressed = run(
    [
      { type: "sendRequested", messageId: "page-3", text: "Add an arc." },
      { type: "sendRefused", messageId: "page-3", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-3", reason: "unconfirmed" },
      another,
      {
        type: "sendAdmitted",
        messageId: "page-2",
        submissionId: "submission-2",
      },
      { type: "stopRequested" },
      { type: "sendRetried", messageId: "page-1" },
      {
        type: "sendAdmitted",
        messageId: "page-1",
        submissionId: "submission-1",
      },
      { type: "pageLeft" },
      { type: "sendRetried", messageId: "page-3" },
    ],
    unconfirmed,
  );
  expect(pressed.state.stop).toMatchObject({ id: 1, reason: "user" });

  // The withdrawn leave's late answer changes nothing.
  const late = reduceConversation(
    pressed.state,
    { type: "stopAnswered", stopId: 2, result: "already-settled" },
    tools,
  );
  expect(late.state).toBe(pressed.state);

  // The pressed Stop's own answer ends it and spares its submission on leaving.
  const answered = reduceConversation(
    pressed.state,
    { type: "stopAnswered", stopId: 1, result: "already-settled" },
    tools,
  );
  expect(answered.state.stop).toBeUndefined();
  expect(answered.state.answeredNotRunning).toEqual(new Set(["submission-2"]));
  const left = reduceConversation(answered.state, { type: "pageLeft" }, tools);
  expect(left.state.stop).toEqual({
    id: 3,
    submissionIds: ["submission-1"],
    awaiting: ["page-3"],
    reason: "leave",
    state: "requested",
  });
});

test.each([
  ["is not admitted", undefined],
  ["is admitted as a new submission", "submission-b"],
] as const)(
  "leaving does not ask to stop a submission of its cohort answered with nothing running before its Stop goes out, when the last send it awaits %s",
  (_case, lastAdmittedAs) => {
    // `page-0` and `page-1` unconfirmed; `submission-a` shown running and
    // Stop pressed; both retried after the press; the page left, and
    // `page-0` admitted as `submission-a` while the leave awaits `page-1`.
    const pending = run([
      { type: "sendRequested", messageId: "page-0", text: "Add a place." },
      { type: "sendRefused", messageId: "page-0", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-0", reason: "unconfirmed" },
      { type: "sendRequested", messageId: "page-1", text: "Add an arc." },
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      observed([userMessage("user-a", "submission-a")]),
      { type: "stopRequested" },
      { type: "sendRetried", messageId: "page-0" },
      { type: "sendRetried", messageId: "page-1" },
      { type: "pageLeft" },
      {
        type: "sendAdmitted",
        messageId: "page-0",
        submissionId: "submission-a",
      },
    ]);
    expect(pending.state.stop).toEqual({
      id: 2,
      submissionIds: ["submission-a"],
      awaiting: ["page-1"],
      reason: "leave",
      state: "requested",
    });

    // The pressed Stop is answered with nothing running, then `page-1` is answered.
    const last = run(
      [
        { type: "stopAnswered", stopId: 1, result: "already-settled" },
        lastAdmittedAs === undefined
          ? {
              type: "sendRefused",
              messageId: "page-1",
              reason: "not-admitted",
            }
          : {
              type: "sendAdmitted",
              messageId: "page-1",
              submissionId: lastAdmittedAs,
            },
      ],
      pending.state,
    );
    const stops = last.commands.filter(({ type }) => type === "stop");
    if (lastAdmittedAs === undefined) {
      expect(stops).toEqual([]);
      expect(last.state.stop).toBeUndefined();
    } else {
      expect(stops).toEqual([
        {
          type: "stop",
          stopId: 2,
          submissionId: lastAdmittedAs,
          reason: "leave",
        },
      ]);
      expect(last.state.stop).toMatchObject({
        submissionIds: [lastAdmittedAs],
        reason: "leave",
      });
    }
  },
);
