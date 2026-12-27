import { expect, test, vi } from "vitest";

import { toThreadMessages } from "../../ui/conversation-runtime/to-thread-messages";
import { createConversationSource } from "./conversation-source";
import { createConversationStore } from "./conversation-store";
import { ConversationSendRefusal } from "./send-refusal";

import type { ConversationApprovals } from "./conversation-approvals";
import type { ConversationBackend } from "./conversation-backend";
import type {
  ConversationRecordMessage,
  ObservedConversation,
} from "./conversation-record";
import type { ApprovalOptionKind } from "./conversation-view";

const userMessage = (id: string, submissionId: string, text: string) =>
  ({
    id,
    role: "user",
    purpose: "user",
    display: "visible",
    submissionId,
    parts: [{ type: "text", text }],
  }) satisfies ConversationRecordMessage;

const replyMessage = (
  id: string,
  submissionId: string,
  parts: ConversationRecordMessage["parts"],
) =>
  ({
    id,
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    submissionId,
    parts,
  }) satisfies ConversationRecordMessage;

/**
 * A live observation holding `messages`, a new observation and record each
 * time; each message keeps its object, as the live projection keeps a
 * message that did not change.
 */
const observed = (
  messages: readonly ConversationRecordMessage[],
  settled: readonly string[] = [],
): ObservedConversation => ({
  phase: "live",
  record: {
    conversationId: "conversation-1",
    messages: [...messages],
    settlements: settled.map((submissionId) => ({
      submissionId,
      outcome: "completed" as const,
    })),
  },
  error: undefined,
});

/**
 * An approval gate the test holds calls in and refuses them at, recording the
 * answers it is given.
 */
const fakeGate = () => {
  const listeners = new Set<() => void>();
  let pending: ReadonlySet<string> = new Set();
  /** Each refused call, and whether the person denied it. */
  const refused = new Map<string, boolean>();
  const answers: (readonly [string, ApprovalOptionKind])[] = [];
  const gate: ConversationApprovals = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getPendingSnapshot: () => pending,
    approvalState: (toolCallId) =>
      pending.has(toolCallId)
        ? "awaiting"
        : refused.has(toolCallId)
          ? "refused"
          : null,
    refusedByPerson: (toolCallId) => refused.get(toolCallId) === true,
    optionsFor: () => ["allow-once", "allow-always", "reject-once"],
    resolve: (toolCallId, kind) => {
      answers.push([toolCallId, kind]);
      return true;
    },
  };
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const hold = (toolCallIds: readonly string[]) => {
    pending = new Set(toolCallIds);
    notify();
  };
  /** Settles a held call as refused: by the person's Deny, or stopped. */
  const refuse = (toolCallId: string, by: "person" | "stop") => {
    pending = new Set([...pending].filter((id) => id !== toolCallId));
    refused.set(toolCallId, by === "person");
    notify();
  };
  return { gate, hold, refuse, answers };
};

/** A store over a backend whose observation the test sets, with a source over it. */
const sourceWith = ({
  submit = async () => ({ submissionId: "submission-1" }),
}: { readonly submit?: ConversationBackend["submit"] } = {}) => {
  let observe: (observation: ObservedConversation) => void = () => {};
  const backend: ConversationBackend<{ readonly note: string }> = {
    observe: (listener) => {
      observe = listener;
      return () => {};
    },
    submit: vi.fn(submit),
    stop: vi.fn<ConversationBackend["stop"]>(async () => "stop-requested"),
    // A started call stays running.
    browserCalls: { run: () => new Promise(() => {}) },
  };
  const { gate, hold, refuse, answers } = fakeGate();
  const store = createConversationStore({
    backend,
    tools: { runsInBrowser: (toolName) => toolName === "removePlace" },
    execute: async () => ({ output: undefined }),
    restoreDraft: () => {},
    report: () => {},
    approvals: gate,
  });
  let ids = 0;
  const source = createConversationSource(store, {
    tools: { runsInBrowser: (toolName) => toolName === "removePlace" },
    approvals: gate,
    contextFor: () => ({ note: "context" }),
    newMessageId: () => {
      ids += 1;
      return `page-${ids}`;
    },
  });
  return {
    store,
    source,
    backend,
    hold,
    refuse,
    answers,
    observe: (observation: ObservedConversation) => observe(observation),
  };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const firstTurn = [
  userMessage("user-1", "submission-0", "Hello."),
  replyMessage("reply-1", "submission-0", [
    { type: "text", text: "Hi.", state: "done" },
  ]),
];

test("the view is the same object until something it shows changes", () => {
  const { source, observe } = sourceWith();
  observe(observed(firstTurn, ["submission-0"]));
  const view = source.getView();
  expect(source.getView()).toBe(view);

  // A new observation of the same record.
  observe(observed(firstTurn, ["submission-0"]));
  expect(source.getView()).toBe(view);
});

test("a change to one message keeps every other message's object", () => {
  const { source, observe } = sourceWith();
  const secondQuestion = userMessage("user-2", "submission-2", "Again.");
  const running = (text: string) => [
    ...firstTurn,
    secondQuestion,
    replyMessage("reply-2", "submission-2", [
      { type: "text", text, state: "streaming" },
    ]),
  ];
  observe(observed(running("Wor"), ["submission-0"]));
  const before = source.getView();

  observe(observed(running("Working"), ["submission-0"]));
  const after = source.getView();
  expect(after).not.toBe(before);
  expect(after.messages.slice(0, 3)).toEqual(before.messages.slice(0, 3));
  after.messages.slice(0, 3).forEach((message, index) => {
    expect(message).toBe(before.messages[index]);
  });
  expect(after.messages[3]).not.toBe(before.messages[3]);
  expect(after.messages[3]?.parts).toEqual([
    { type: "text", text: "Working", state: "streaming" },
  ]);
});

test("the actions are one object across views", () => {
  const { source, observe } = sourceWith();
  const { actions } = source;
  const first = source.getView();
  observe(observed(firstTurn, ["submission-0"]));
  expect(source.getView()).not.toBe(first);
  expect(source.actions).toBe(actions);
});

/** The record once this page's send is admitted, its reply waiting on a removal. */
const waitingOnRemoval = (settled: readonly string[] = []) =>
  observed(
    [
      userMessage("user-1", "submission-1", "Remove the place."),
      replyMessage("reply-1", "submission-1", [
        {
          type: "dynamic-tool",
          toolCallId: "call-remove",
          toolName: "removePlace",
          state: "input-available",
          input: { placeId: "place-1" },
        },
      ]),
    ],
    settled,
  );

test("a change at the approval gate alone gives a new view and tells subscribers, and an unchanged call keeps its entry", async () => {
  const { store, source, observe, hold } = sourceWith();
  source.actions.send({ text: "Remove the place." });
  await settle();
  observe(waitingOnRemoval());
  await settle();
  const running = source.getView();
  expect(running.calls).toEqual({ "call-remove": { status: "running" } });

  const listener = vi.fn();
  const unsubscribe = source.subscribe(listener);
  const state = store.getState();
  hold(["call-remove"]);
  // The store's state is the same object; only the gate changed.
  expect(store.getState()).toBe(state);
  expect(listener).toHaveBeenCalledOnce();
  const awaiting = source.getView();
  expect(awaiting).not.toBe(running);
  expect(awaiting.calls).toEqual({
    "call-remove": {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "allow-always", "reject-once"] },
    },
  });
  expect(source.getView()).toBe(awaiting);

  // Something else changes: the call keeps its entry.
  source.actions.stop();
  const stopping = source.getView();
  expect(stopping).not.toBe(awaiting);
  expect(stopping.stopPending).toBe(true);
  expect(stopping.calls["call-remove"]).toBe(awaiting.calls["call-remove"]);
  unsubscribe();
});

/** The record once this page's send is admitted, its reply waiting on two removals. */
const waitingOnTwoRemovals = observed([
  userMessage("user-1", "submission-1", "Remove both places."),
  replyMessage(
    "reply-1",
    "submission-1",
    ["call-denied", "call-stopped"].map((toolCallId) => ({
      type: "dynamic-tool" as const,
      toolCallId,
      toolName: "removePlace",
      state: "input-available" as const,
      input: { placeId: toolCallId },
    })),
  ),
]);

test.each([
  ["the denial first", ["call-denied", "call-stopped"]],
  ["the stopped call first", ["call-stopped", "call-denied"]],
] as const)(
  "a call the person denied and one stopped before an answer keep their own entries, refused with %s, and the thread shows only the denial",
  async (_order, refusals) => {
    const { source, observe, hold, refuse } = sourceWith();
    source.actions.send({ text: "Remove both places." });
    await settle();
    observe(waitingOnTwoRemovals);
    await settle();
    hold(["call-denied", "call-stopped"]);
    for (const toolCallId of refusals) {
      refuse(toolCallId, toolCallId === "call-denied" ? "person" : "stop");
    }

    const view = source.getView();
    expect(view.calls).toStrictEqual({
      "call-denied": { status: "ended", approved: false },
      "call-stopped": { status: "ended" },
    });

    // Something else changes: each call keeps its entry.
    source.actions.stop();
    const stopping = source.getView();
    expect(stopping).not.toBe(view);
    expect(stopping.calls["call-denied"]).toBe(view.calls["call-denied"]);
    expect(stopping.calls["call-stopped"]).toBe(view.calls["call-stopped"]);

    // What the thread shows of each: the person's refusal, and no answer.
    const content = toThreadMessages(stopping).at(-1)?.content ?? [];
    const approvalOf = (toolCallId: string) => {
      const part = (typeof content === "string" ? [] : content).find(
        (entry) =>
          entry.type === "tool-call" && entry.toolCallId === toolCallId,
      );
      return part?.type === "tool-call" ? part.approval : "no part";
    };
    expect(approvalOf("call-denied")).toStrictEqual({
      id: "call-denied",
      approved: false,
    });
    expect(approvalOf("call-stopped")).toBeUndefined();
  },
);

test("an issued call of a submission another page started shows held elsewhere, and never starts here", async () => {
  const { source, observe, backend } = sourceWith();
  const run = vi.spyOn(backend.browserCalls, "run");
  observe(waitingOnRemoval());
  await settle();
  expect(source.getView().calls).toEqual({
    "call-remove": { status: "held-elsewhere" },
  });
  expect(run).not.toHaveBeenCalled();
});

test("send dispatches a new message with the page's id and the host's context, and Stop asks the backend", async () => {
  const { source, backend, observe } = sourceWith();
  source.actions.send({ text: "Remove the place." });
  expect(backend.submit).toHaveBeenCalledWith({
    messageId: "page-1",
    text: "Remove the place.",
    context: { note: "context" },
    state: "sending",
  });
  expect(source.getView().messages).toEqual([
    {
      id: "page-1",
      role: "user",
      parts: [{ type: "text", text: "Remove the place." }],
      sendState: "sending",
    },
  ]);
  await settle();
  observe(waitingOnRemoval());
  source.actions.stop();
  await settle();
  expect(vi.mocked(backend.stop).mock.calls.map(([id]) => id)).toEqual([
    "submission-1",
  ]);
});

test("respondToApproval passes the answer to the gate", () => {
  const { source, answers } = sourceWith();
  source.actions.respondToApproval({
    toolCallId: "call-remove",
    kind: "allow-always",
  });
  source.actions.respondToApproval({
    toolCallId: "call-other",
    kind: "reject-once",
  });
  expect(answers).toEqual([
    ["call-remove", "allow-always"],
    ["call-other", "reject-once"],
  ]);
});

test("retrySend sends an unconfirmed message again under its id", async () => {
  const { source, backend } = sourceWith({
    submit: async () => {
      throw new ConversationSendRefusal("unconfirmed");
    },
  });
  source.actions.send({ text: "Hello." });
  await settle();
  await settle();
  expect(source.getView().messages).toEqual([
    expect.objectContaining({ id: "page-1", sendState: "unconfirmed" }),
  ]);
  expect(backend.submit).toHaveBeenCalledTimes(2);

  source.actions.retrySend("page-1");
  expect(backend.submit).toHaveBeenCalledTimes(3);
  expect(vi.mocked(backend.submit).mock.calls[2]?.[0]).toMatchObject({
    messageId: "page-1",
    retried: true,
  });
  expect(source.getView().messages).toEqual([
    expect.objectContaining({ id: "page-1", sendState: "sending" }),
  ]);
});

test("a notice names its source as the panel's notices do, and dismissing it clears it", async () => {
  const { source } = sourceWith({
    submit: async () => {
      throw new ConversationSendRefusal("not-admitted");
    },
  });
  source.actions.send({ text: "Hello." });
  await settle();
  const { notice } = source.getView();
  expect(notice).toEqual({
    source: "ai-assistant.send",
    message: "The message was not sent. Its text is back in the composer.",
  });
  source.actions.dismissNotice();
  expect(source.getView().notice).toBeUndefined();
});

test("each failure shows a notice of its own, which keeps its object until the next failure", () => {
  const { store, source, observe } = sourceWith();
  const running = (text: string) =>
    observed(
      [
        ...firstTurn,
        userMessage("user-2", "submission-2", "Again."),
        replyMessage("reply-2", "submission-2", [
          { type: "text", text, state: "streaming" },
        ]),
      ],
      ["submission-0"],
    );
  observe(running("Wor"));

  source.actions.send({ text: "Once." });
  const firstState = store.getState().notice;
  const first = source.getView().notice;
  expect(first).toEqual({
    source: "ai-assistant.send",
    message: "A reply is still running. Send the message once it has finished.",
  });

  // The reply streams on: the notice it shows is the same one.
  observe(running("Working"));
  expect(store.getState().notice).toBe(firstState);
  expect(source.getView().notice).toBe(first);

  source.actions.send({ text: "Twice." });
  const second = source.getView().notice;
  expect(second).toEqual(first);
  expect(store.getState().notice).not.toBe(firstState);
  expect(second).not.toBe(first);

  observe(running("Working on it"));
  expect(source.getView().notice).toBe(second);
});
