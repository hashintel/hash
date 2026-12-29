import { expect, test } from "vitest";

import { viewFromSessionState } from "./page-view";
import {
  initialSessionState,
  reduceSession,
  sendNotices,
  stopNotices,
} from "./transition";

import type {
  RecordedMessage,
  RecordedSettlement,
  ObservationSnapshot,
} from "./server-record";
import type {
  SessionCommand,
  SessionEvent,
  SessionState,
  BrowserToolPolicy,
} from "./transition";

const tools: BrowserToolPolicy = {
  runsInBrowser: (toolName) => toolName === "readNetOutline",
};

const userMessage = (id: string, submissionId: string): RecordedMessage => ({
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
): RecordedMessage["parts"][number] =>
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
  parts: RecordedMessage["parts"],
): RecordedMessage => ({
  id: `assistant-${submissionId}`,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts,
});

const observed = (
  messages: readonly RecordedMessage[],
  settlements: readonly RecordedSettlement[] = [],
): SessionEvent => {
  const observation: ObservationSnapshot = {
    phase: "live",
    record: { conversationId: "conversation-1", messages, settlements },
    error: undefined,
  };
  return { type: "observed", observation };
};

/** Runs events in order, collecting every command they emit. */
const run = (
  events: readonly SessionEvent[],
  from: SessionState = initialSessionState,
) =>
  events.reduce(
    ({ state, commands }, event) => {
      const step = reduceSession(state, event, tools);
      return { state: step.state, commands: [...commands, ...step.commands] };
    },
    { state: from, commands: [] as SessionCommand[] },
  );

const sent = run([
  { type: "sendRequested", messageId: "page-1", text: "Read the net." },
  { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
]).state;

test("a send emits one submit, and its admission adds the submission this page started", () => {
  const requested = reduceSession(
    initialSessionState,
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

  const admitted = reduceSession(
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
  const before = reduceSession(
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

  const after = reduceSession(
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
  const first = reduceSession(sent, observed(record), tools);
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

  const again = reduceSession(first.state, observed(record), tools);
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

const startedCall = reduceSession(
  sent,
  observed([
    userMessage("recorded-1", "submission-1"),
    assistantMessage("submission-1", [toolPart("call-1", "input-available")]),
  ]),
  tools,
).state;

const answeredRecord = observed([
  userMessage("recorded-1", "submission-1"),
  assistantMessage("submission-1", [toolPart("call-1", "output-available")]),
]);

const failedRecord = observed([
  userMessage("recorded-1", "submission-1"),
  assistantMessage("submission-1", [toolPart("call-1", "output-error")]),
]);

const runningCall = reduceSession(
  startedCall,
  { type: "callStatusChanged", toolCallId: "call-1", status: "running" },
  tools,
).state;

const reported = (status: "done" | "failed") =>
  reduceSession(
    runningCall,
    { type: "callStatusChanged", toolCallId: "call-1", status },
    tools,
  ).state;

const abort = { type: "abortCall", toolCallId: "call-1" } as const;

test.each<{
  name: string;
  from: SessionState;
  event: SessionEvent;
  commands: readonly SessionCommand[];
  status: string;
}>([
  {
    name: "a started call is aborted when its part leaves the record",
    from: startedCall,
    event: observed([
      userMessage("recorded-1", "submission-1"),
      assistantMessage("submission-1", []),
    ]),
    commands: [abort],
    status: "ended",
  },
  {
    name: "a started call is aborted when its submission settles",
    from: startedCall,
    event: observed(
      [
        userMessage("recorded-1", "submission-1"),
        assistantMessage("submission-1", [
          toolPart("call-1", "input-available"),
        ]),
      ],
      [{ submissionId: "submission-1", outcome: "aborted" }],
    ),
    commands: [abort],
    status: "ended",
  },
  {
    name: "a waiting call answered by the record ends done and is aborted",
    from: startedCall,
    event: answeredRecord,
    commands: [abort],
    status: "done",
  },
  {
    name: "a running call whose own output reaches the record ends done and is aborted",
    from: runningCall,
    event: answeredRecord,
    commands: [abort],
    status: "done",
  },
  {
    // The call's own error, if `run` throws one, is still reported.
    name: "a running call the server ends with an error ends failed and is aborted",
    from: runningCall,
    event: failedRecord,
    commands: [{ ...abort, reportsError: true }],
    status: "failed",
  },
  // The runner has finished in the rows below: there is nothing to abort.
  {
    name: "a call its runner already reported done is not aborted by its output",
    from: reported("done"),
    event: answeredRecord,
    commands: [],
    status: "done",
  },
  {
    name: "a call its runner reported failed ends done once the record shows its output, as when the result's answer was lost",
    from: reported("failed"),
    event: answeredRecord,
    commands: [],
    status: "done",
  },
  {
    name: "a call its runner reported done ends failed once the record shows the server failed it",
    from: reported("done"),
    event: failedRecord,
    commands: [],
    status: "failed",
  },
])("$name", ({ from, event, commands, status }) => {
  const step = reduceSession(from, event, tools);
  expect(step.commands).toEqual(commands);
  expect(step.state.calls.get("call-1")?.status).toBe(status);
});

test.each(["done", "failed"] as const)(
  "a runner report of %s after the record answered a call is ignored, as is the same record again",
  (status) => {
    const answered = reduceSession(runningCall, answeredRecord, tools).state;
    const report = reduceSession(
      answered,
      { type: "callStatusChanged", toolCallId: "call-1", status },
      tools,
    );
    expect(report.state).toBe(answered);
    expect(report.commands).toEqual([]);
    const later = reduceSession(report.state, answeredRecord, tools);
    expect(later.commands).toEqual([]);
    expect(later.state.calls.get("call-1")?.status).toBe("done");
  },
);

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
    const step = reduceSession(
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
    const stopped = reduceSession(runningCall, event, tools).state;
    expect(stopped.calls.get("call-1")?.status).toBe("ended");
    for (const record of [answeredRecord, failedRecord]) {
      const step = reduceSession(stopped, record, tools);
      expect(step.commands).toEqual([]);
      expect(step.state.calls.get("call-1")?.status).toBe("ended");
    }
  },
);

test("a call ended when its part left the record stays ended when the part returns with an output", () => {
  const ended = reduceSession(
    startedCall,
    observed([userMessage("recorded-1", "submission-1")]),
    tools,
  ).state;
  const step = reduceSession(ended, answeredRecord, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
});

test("a status reported after a call ended is ignored", () => {
  const ended = reduceSession(
    startedCall,
    observed([userMessage("recorded-1", "submission-1")]),
    tools,
  ).state;
  const step = reduceSession(
    ended,
    { type: "callStatusChanged", toolCallId: "call-1", status: "failed" },
    tools,
  );
  expect(step.state).toBe(ended);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");
});

const context = { versionLoad: "version-1" };

const requested: SessionEvent = {
  type: "sendRequested",
  messageId: "page-1",
  text: "Read the net.",
  context,
};

const sending = reduceSession(initialSessionState, requested, tools).state;

const lost = new TypeError("The network connection was lost.");

test("a send the server did not admit is removed, its text restored and a notice set", () => {
  const refusal = new Error("Rejected before admission.");
  const step = reduceSession(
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
  const view = viewFromSessionState(step.state);
  expect(view.notice).toEqual(sendNotices.notAdmitted);
  expect(view.isRunning).toBe(false);
});

test("an unconfirmed send is sent once more with the same id and context, then shown unconfirmed", () => {
  const first = reduceSession(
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
  expect(viewFromSessionState(first.state).isRunning).toBe(true);

  const second = reduceSession(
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

  const view = viewFromSessionState(second.state);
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

const refusedAgain = new Error("Rejected before admission.");
const confirmingSend = reduceSession(
  sending,
  { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
  tools,
).state;
const retriedSend = reduceSession(
  unconfirmed,
  { type: "sendRetried", messageId: "page-1" },
  tools,
).state;
const pageSend = {
  messageId: "page-1",
  text: "Read the net.",
  context,
};
const notAdmittedAgain: SessionEvent = {
  type: "sendRefused",
  messageId: "page-1",
  reason: "not-admitted",
  error: refusedAgain,
};

test.each<{
  name: string;
  from: SessionState;
  event: SessionEvent;
  send: Record<string, unknown>;
  notice: unknown;
  commands: readonly SessionCommand[];
}>([
  {
    name: "a retried send is sent again with the same id and context",
    from: unconfirmed,
    event: { type: "sendRetried", messageId: "page-1" },
    send: { ...pageSend, state: "sending", retried: true },
    notice: undefined,
    commands: [
      {
        type: "submit",
        send: { ...pageSend, state: "sending", retried: true },
      },
    ],
  },
  {
    name: "a repeat refused as not admitted after a lost answer leaves the send unconfirmed, never not sent",
    from: confirmingSend,
    event: notAdmittedAgain,
    send: { ...pageSend, state: "unconfirmed" },
    notice: sendNotices.mayNotBeSent,
    commands: [{ type: "report", error: refusedAgain }],
  },
  {
    name: "a retried send refused as not admitted stays unconfirmed, never not sent",
    from: retriedSend,
    event: notAdmittedAgain,
    send: { ...pageSend, state: "unconfirmed", retried: true },
    notice: sendNotices.mayNotBeSent,
    commands: [{ type: "report", error: refusedAgain }],
  },
])("$name", ({ from, event, send, notice, commands }) => {
  const step = reduceSession(from, event, tools);
  expect(step.state.sends).toEqual([send]);
  expect(step.state.notice).toEqual(notice);
  expect(step.commands).toEqual(commands);
  const unconfirmedSend = send.state === "unconfirmed";
  const view = viewFromSessionState(step.state);
  expect(view.isRunning).toBe(!unconfirmedSend);
  expect(view.messages).toEqual([
    {
      id: "page-1",
      role: "user",
      parts: [{ type: "text", text: "Read the net." }],
      sendState: unconfirmedSend ? "unconfirmed" : "sending",
    },
  ]);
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

test.each<[string, SessionState, SessionEvent]>([
  [
    "a refusal for a send already unconfirmed",
    unconfirmed,
    { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
  ],
  [
    "a retry of a send that is not unconfirmed",
    sending,
    { type: "sendRetried", messageId: "page-1" },
  ],
  [
    "a refusal for a send already admitted",
    sent,
    { type: "sendRefused", messageId: "page-1", reason: "not-admitted" },
  ],
])("%s does nothing", (_name, from, event) => {
  const step = reduceSession(from, event, tools);
  expect(step.state).toBe(from);
  expect(step.commands).toEqual([]);
});

const another: SessionEvent = {
  type: "sendRequested",
  messageId: "page-2",
  text: "Add a place.",
};

test("a send while another page's submission runs is refused with a notice and its text restored", () => {
  const running = reduceSession(
    initialSessionState,
    observed([userMessage("recorded-9", "submission-9")]),
    tools,
  ).state;
  const step = reduceSession(running, another, tools);
  expect(step.state.sends).toEqual([]);
  expect(step.state.notice).toEqual(sendNotices.replyRunning);
  expect(step.commands).toEqual([
    { type: "restoreDraft", text: "Add a place." },
  ]);

  const settled = reduceSession(
    running,
    observed(
      [userMessage("recorded-9", "submission-9")],
      [{ submissionId: "submission-9", outcome: "completed" }],
    ),
    tools,
  ).state;
  expect(
    reduceSession(settled, another, tools).commands.map(({ type }) => type),
  ).toEqual(["submit"]);
});

test("a send while this page's send is not yet matched is refused", () => {
  for (const state of [sending, sent]) {
    const step = reduceSession(state, another, tools);
    expect(step.state.sends).toBe(state.sends);
    expect(step.state.notice).toEqual(sendNotices.replyRunning);
    expect(step.commands).toEqual([
      { type: "restoreDraft", text: "Add a place." },
    ]);
  }
});

test("an unconfirmed send does not hold back a new one when no submission runs", () => {
  const step = reduceSession(unconfirmed, another, tools);
  expect(
    step.state.sends.map(({ messageId, state }) => [messageId, state]),
  ).toEqual([
    ["page-1", "unconfirmed"],
    ["page-2", "sending"],
  ]);
  expect(step.commands.map(({ type }) => type)).toEqual(["submit"]);
});

test("a dismissed notice is cleared", () => {
  const noticed = reduceSession(sending, another, tools).state;
  expect(noticed.notice).toBeDefined();
  const step = reduceSession(noticed, { type: "noticeDismissed" }, tools);
  expect(step.state.notice).toBeUndefined();
  expect(viewFromSessionState(step.state).notice).toBeUndefined();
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
  const admitted = reduceSession(
    state,
    { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
    tools,
  );
  expect(admitted.state.notice).toBeUndefined();
  expect(viewFromSessionState(admitted.state).notice).toBeUndefined();
});

test("another notice stays when a send is admitted", () => {
  const noticed = { ...sending, notice: sendNotices.replyRunning };
  const admitted = reduceSession(
    noticed,
    { type: "sendAdmitted", messageId: "page-1", submissionId: "submission-1" },
    tools,
  );
  expect(admitted.state.notice).toEqual(sendNotices.replyRunning);
});

// Stop and leave.

const otherPageRunning = reduceSession(
  initialSessionState,
  observed([
    userMessage("recorded-9", "submission-9"),
    assistantMessage("submission-9", [toolPart("call-9", "input-available")]),
  ]),
  tools,
).state;

test("a page may stop another page's running reply, and Stop shows pending until the record settles it", () => {
  const before = viewFromSessionState(otherPageRunning);
  expect(before).toMatchObject({
    isRunning: true,
    mayStop: true,
    stopPending: false,
  });

  const step = reduceSession(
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
  expect(step.commands).toEqual([{ type: "stop", stopId: 1, reason: "user" }]);
  const pending = viewFromSessionState(step.state);
  expect(pending).toMatchObject({ mayStop: false, stopPending: true });
  // Not stopped until the record says so.
  expect(pending.messages.at(-1)).toMatchObject({
    status: { type: "running" },
  });

  const again = reduceSession(step.state, { type: "stopRequested" }, tools);
  expect(again.state).toBe(step.state);
  expect(again.commands).toEqual([]);

  const settled = reduceSession(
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
  const view = viewFromSessionState(settled.state);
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
  const stopped = reduceSession(
    otherPageRunning,
    { type: "stopRequested" },
    tools,
  ).state;
  const completed = reduceSession(
    stopped,
    observed(
      [userMessage("recorded-9", "submission-9")],
      [{ submissionId: "submission-9", outcome: "completed" }],
    ),
    tools,
  );
  expect(completed.state.stop).toBeUndefined();
  const view = viewFromSessionState(completed.state);
  expect(view.stopPending).toBe(false);
});

test("a Stop with nothing running does nothing", () => {
  const step = reduceSession(
    initialSessionState,
    { type: "stopRequested" },
    tools,
  );
  expect(step.state).toBe(initialSessionState);
  expect(step.commands).toEqual([]);
  expect(viewFromSessionState(step.state).mayStop).toBe(false);
});

test("a Stop of this page's reply ends its calls that are not done, and no more of them start", () => {
  const step = reduceSession(runningCall, { type: "stopRequested" }, tools);
  expect(step.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
    { type: "stop", stopId: 1, reason: "user" },
  ]);
  expect(step.state.calls.get("call-1")?.status).toBe("ended");

  const later = reduceSession(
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
  const step = reduceSession(sending, { type: "stopRequested" }, tools);
  expect(step.commands).toEqual([]);
  expect(step.state.stop).toEqual({
    id: 1,
    submissionIds: [],
    awaiting: ["page-1"],
    reason: "user",
    state: "requested",
  });
  expect(viewFromSessionState(step.state)).toMatchObject({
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
  expect(commands).toEqual([{ type: "stop", stopId: 1, reason: "user" }]);
  expect(state.stop).toMatchObject({
    submissionIds: ["submission-1"],
    state: "requested",
  });
  expect(state.calls.size).toBe(0);
});

test("a Stop that waited for a send the server did not admit ends with it", () => {
  const waiting = reduceSession(
    sending,
    { type: "stopRequested" },
    tools,
  ).state;
  const step = reduceSession(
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
  const stopped = reduceSession(
    otherPageRunning,
    { type: "stopRequested" },
    tools,
  ).state;
  const requested = reduceSession(
    stopped,
    {
      type: "stopAnswered",
      stopId: 1,
      result: "stop-requested",
    },
    tools,
  );
  expect(requested.state).toBe(stopped);

  const step = reduceSession(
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
  expect(viewFromSessionState(step.state).stopPending).toBe(false);
});

test("a Stop that fails is marked failed, sets a notice and is reported, and the reply's calls run again", () => {
  const stopped = reduceSession(
    runningCall,
    { type: "stopRequested" },
    tools,
  ).state;
  const failure = new TypeError("The network connection was lost.");
  const step = reduceSession(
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
  const view = viewFromSessionState(step.state);
  expect(view).toMatchObject({
    mayStop: true,
    stopPending: false,
    notice: stopNotices.failed,
  });

  const observedAgain = reduceSession(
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

  const retried = reduceSession(step.state, { type: "stopRequested" }, tools);
  expect(retried.commands).toEqual([
    { type: "stop", stopId: 2, reason: "user" },
  ]);
});

test("leaving ends this page's calls and stops the running reply this page started", () => {
  const step = reduceSession(runningCall, { type: "pageLeft" }, tools);
  expect(step.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
    { type: "stop", stopId: 1, reason: "leave" },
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
  const otherPage = reduceSession(
    otherPageRunning,
    { type: "pageLeft" },
    tools,
  );
  expect(otherPage.state).toBe(otherPageRunning);
  expect(otherPage.commands).toEqual([]);

  const settledHere = reduceSession(
    startedCall,
    observed(
      [userMessage("recorded-1", "submission-1")],
      [{ submissionId: "submission-1", outcome: "completed" }],
    ),
    tools,
  ).state;
  const step = reduceSession(settledHere, { type: "pageLeft" }, tools);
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
  expect(commands).toEqual([{ type: "stop", stopId: 1, reason: "leave" }]);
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
  const sentStop = reduceSession(
    { ...runningCall, sends: unconfirmed.sends },
    { type: "pageLeft" },
    tools,
  );
  expect(sentStop.commands).toEqual([
    { type: "abortCall", toolCallId: "call-1" },
    { type: "stop", stopId: 1, reason: "leave" },
  ]);
  const withdrawn = reduceSession(
    sentStop.state,
    { type: "sendRetried", messageId: "page-1" },
    tools,
  );
  expect(withdrawn.state.stop).toBeUndefined();
});

test("a send does not withdraw a Stop the person pressed", () => {
  const stopped = reduceSession(
    { ...runningCall, sends: unconfirmed.sends },
    { type: "stopRequested" },
    tools,
  ).state;
  const step = reduceSession(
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
    { type: "stop", stopId: 1, reason: "user" },
    { type: "report", error: lost },
  ]);
  expect(commands[0]?.type).toBe("submit");
  expect(viewFromSessionState(state).stopPending).toBe(true);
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
  expect(viewFromSessionState(left.state).stopPending).toBe(true);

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
    { type: "stop", stopId: 2, reason: "leave" },
    { type: "stop", stopId: 1, reason: "user" },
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
  const left = reduceSession(pressed.state, { type: "pageLeft" }, tools);
  expect(left.commands).toEqual([{ type: "stop", stopId: 2, reason: "leave" }]);
  expect(left.state.overtakenStop).toBe(pressed.state.stop);
  const withdrawn = reduceSession(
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
  const late = reduceSession(
    pressed.state,
    { type: "stopAnswered", stopId: 2, result: "already-settled" },
    tools,
  );
  expect(late.state).toBe(pressed.state);

  // The pressed Stop's own answer ends it and spares its submission on leaving.
  const answered = reduceSession(
    pressed.state,
    { type: "stopAnswered", stopId: 1, result: "already-settled" },
    tools,
  );
  expect(answered.state.stop).toBeUndefined();
  expect(answered.state.answeredNotRunning).toEqual(new Set(["submission-2"]));
  const left = reduceSession(answered.state, { type: "pageLeft" }, tools);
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

// A host turn (Ledger comments, an experiment's results) never owned the
// composer's draft, and its sender hears how it ended: admitted, not
// admitted, or unconfirmed once its automatic repeat was lost too.
const hostRequested: SessionEvent = {
  type: "sendRequested",
  messageId: "host-1",
  text: '{"comments":[]}',
  context,
  host: true,
  ledgerComments: true,
};

const hostSending = reduceSession(initialSessionState, hostRequested, tools);

test("a host turn is submitted with its marker and pinned context", () => {
  expect(hostSending.commands).toEqual([
    {
      type: "submit",
      send: {
        messageId: "host-1",
        text: '{"comments":[]}',
        context,
        state: "sending",
        host: true,
        ledgerComments: true,
      },
    },
  ]);
});

test("a host turn refused while a reply runs leaves the draft alone and answers not admitted", () => {
  const running = reduceSession(
    initialSessionState,
    observed([userMessage("recorded-9", "submission-9")]),
    tools,
  ).state;
  const step = reduceSession(running, hostRequested, tools);
  expect(step.state.sends).toEqual([]);
  expect(step.state.notice).toEqual(sendNotices.replyRunning);
  expect(step.commands).toEqual([
    { type: "receipt", messageId: "host-1", outcome: "not-admitted" },
  ]);
});

test("a host turn the server did not admit leaves the draft alone and answers not admitted", () => {
  const refusal = new Error("Rejected before admission.");
  const step = reduceSession(
    hostSending.state,
    {
      type: "sendRefused",
      messageId: "host-1",
      reason: "not-admitted",
      error: refusal,
    },
    tools,
  );
  expect(step.state.sends).toEqual([]);
  expect(step.state.notice).toEqual(sendNotices.notSent);
  expect(step.commands).toEqual([
    { type: "report", error: refusal },
    { type: "receipt", messageId: "host-1", outcome: "not-admitted" },
  ]);
});

test("a host turn answers unconfirmed only once its automatic repeat is lost too, and a later refusal of a retry is still unconfirmed", () => {
  const repeated = reduceSession(
    hostSending.state,
    { type: "sendRefused", messageId: "host-1", reason: "unconfirmed" },
    tools,
  );
  expect(repeated.commands.map(({ type }) => type)).toEqual(["submit"]);
  const lostAgain = reduceSession(
    repeated.state,
    { type: "sendRefused", messageId: "host-1", reason: "unconfirmed" },
    tools,
  );
  expect(lostAgain.commands).toContainEqual({
    type: "receipt",
    messageId: "host-1",
    outcome: "unconfirmed",
  });
  const retried = reduceSession(
    lostAgain.state,
    { type: "sendRetried", messageId: "host-1" },
    tools,
  );
  expect(retried.commands).toEqual([
    {
      type: "submit",
      send: {
        messageId: "host-1",
        text: '{"comments":[]}',
        context,
        state: "sending",
        host: true,
        ledgerComments: true,
        retried: true,
      },
    },
  ]);
  const refused = reduceSession(
    retried.state,
    { type: "sendRefused", messageId: "host-1", reason: "not-admitted" },
    tools,
  );
  expect(refused.commands.filter(({ type }) => type !== "report")).toEqual([
    { type: "receipt", messageId: "host-1", outcome: "unconfirmed" },
  ]);
  expect(refused.state.sends).toHaveLength(1);
});

test("a host turn answers admitted when its admission arrives, even when the record already shows it", () => {
  const recorded = run(
    [
      observed([userMessage("recorded-1", "submission-1")]),
      {
        type: "sendAdmitted",
        messageId: "host-1",
        submissionId: "submission-1",
      },
    ],
    hostSending.state,
  );
  expect(recorded.state.sends).toEqual([]);
  expect(recorded.commands).toContainEqual({
    type: "receipt",
    messageId: "host-1",
    outcome: "admitted",
  });
});

test("a host turn the record shows by its id before its admission answers admitted once", () => {
  const shown = run(
    [
      observed([userMessage("host-1", "submission-1")]),
      {
        type: "sendAdmitted",
        messageId: "host-1",
        submissionId: "submission-1",
      },
    ],
    hostSending.state,
  );
  expect(shown.state.sends).toEqual([]);
  expect(shown.commands.filter(({ type }) => type === "receipt")).toEqual([
    { type: "receipt", messageId: "host-1", outcome: "admitted" },
  ]);
});

test("an unconfirmed host turn the record shows by its id answers admitted", () => {
  const lost = run(
    [
      { type: "sendRefused", messageId: "host-1", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "host-1", reason: "unconfirmed" },
    ],
    hostSending.state,
  );
  expect(lost.state.sends.map(({ state }) => state)).toEqual(["unconfirmed"]);
  const shown = reduceSession(
    lost.state,
    observed([userMessage("host-1", "submission-1")]),
    tools,
  );
  expect(shown.state.sends).toEqual([]);
  expect(shown.commands.filter(({ type }) => type === "receipt")).toEqual([
    { type: "receipt", messageId: "host-1", outcome: "admitted" },
  ]);
});

test("a composer send hears no receipt", () => {
  const step = run(
    [
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
      { type: "sendRefused", messageId: "page-1", reason: "unconfirmed" },
    ],
    sending,
  );
  expect(step.commands.some(({ type }) => type === "receipt")).toBe(false);
});

test("a Ledger comments turn waiting for the record shows as comments", () => {
  expect(viewFromSessionState(hostSending.state).messages).toEqual([
    {
      id: "host-1",
      role: "user",
      parts: [{ type: "text", text: '{"comments":[]}' }],
      metadata: { ledgerComments: true },
      sendState: "sending",
    },
  ]);
});
