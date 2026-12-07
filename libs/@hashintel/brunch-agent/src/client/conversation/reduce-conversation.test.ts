import { expect, test } from "vitest";

import {
  initialConversationState,
  reduceConversation,
  sendNotices,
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

type ToolState = "input-streaming" | "input-available" | "output-available";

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
    : state === "input-available"
      ? { type: "dynamic-tool", toolName, toolCallId, state, input: {} }
      : { type: "dynamic-tool", toolName, toolCallId, state, input: undefined };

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

test("a call still waiting is aborted when its output arrives", () => {
  const step = reduceConversation(startedCall, answeredRecord, tools);
  expect(step.commands).toEqual([{ type: "abortCall", toolCallId: "call-1" }]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
});

test("a running call is not aborted when its own output reaches the record, and ends done from its runner", () => {
  const record = answeredRecord;
  const running = reduceConversation(
    startedCall,
    { type: "callStatusChanged", toolCallId: "call-1", status: "running" },
    tools,
  ).state;
  const answered = reduceConversation(running, record, tools);
  expect(answered.commands).toEqual([]);
  expect(answered.state.calls.get("call-1")?.status).toBe("running");

  const done = reduceConversation(
    answered.state,
    { type: "callStatusChanged", toolCallId: "call-1", status: "done" },
    tools,
  );
  expect(done.commands).toEqual([]);
  expect(done.state.calls.get("call-1")?.status).toBe("done");
  const later = reduceConversation(done.state, record, tools);
  expect(later.commands).toEqual([]);
  expect(later.state.calls.get("call-1")?.status).toBe("done");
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
  };
  expect(step.state.sends).toEqual([retried]);
  expect(step.commands).toEqual([{ type: "submit", send: retried }]);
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
