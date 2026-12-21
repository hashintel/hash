import { describe, expect, test, vi } from "vitest";

import { browserToolOutput } from "../../../../contracts/conversation/client-tools/browser-tool-result";
import {
  conversationViewOf,
  createConversationActions,
  createConversationSourceStore,
  panelNoticeSource,
  type BridgeHandlers,
  type BridgeViewInputs,
} from "./use-chat-source";

import type { PetrinautAiMessage } from "../../../hosts/petrinaut/chat-message";

const noCalls: BridgeViewInputs["calls"] = {
  isBrowserTool: () => false,
  waiting: new Set(),
  deliveredHere: () => true,
  approvals: undefined,
};

const inputsOf = (overrides: Partial<BridgeViewInputs>): BridgeViewInputs => ({
  messages: [],
  isRunning: false,
  stoppedMessageId: null,
  noReplyMessageId: null,
  failedMessageId: null,
  sendingMessageId: null,
  awaitingReplyToSend: false,
  unconfirmedMessageId: null,
  stopPending: false,
  calls: noCalls,
  outOfDate: false,
  notice: null,
  ...overrides,
});

const user = (id: string, text = "Hello"): PetrinautAiMessage => ({
  id,
  role: "user",
  parts: [{ type: "text", text }],
});

const assistant = (
  id: string,
  metadata?: PetrinautAiMessage["metadata"],
  parts: PetrinautAiMessage["parts"] = [{ type: "text", text: "Reply" }],
): PetrinautAiMessage => ({
  id,
  role: "assistant",
  parts,
  ...(metadata === undefined ? {} : { metadata }),
});

const statusOf = (inputs: BridgeViewInputs, id: string) => {
  const message = conversationViewOf(inputs).messages.find(
    (candidate) => candidate.id === id,
  );
  return message?.role === "assistant" ? message.status : undefined;
};

const sendStateOf = (inputs: BridgeViewInputs, id: string) => {
  const message = conversationViewOf(inputs).messages.find(
    (candidate) => candidate.id === id,
  );
  return message?.role === "user" ? message.sendState : "not a user message";
};

describe("the bridge's message statuses", () => {
  test("the last assistant message runs while a reply runs; earlier ones are complete", () => {
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1"), user("u2"), assistant("a2")],
      isRunning: true,
    });
    expect(statusOf(inputs, "a1")).toEqual({ type: "complete" });
    expect(statusOf(inputs, "a2")).toEqual({ type: "running" });
  });

  test("a reply is complete once nothing runs", () => {
    const inputs = inputsOf({ messages: [user("u1"), assistant("a1")] });
    expect(statusOf(inputs, "a1")).toEqual({ type: "complete" });
  });

  test("a stopped reply is cancelled, from the local Stop or from the record", () => {
    expect(
      statusOf(
        inputsOf({
          messages: [user("u1"), assistant("a1")],
          stoppedMessageId: "a1",
        }),
        "a1",
      ),
    ).toEqual({ type: "incomplete", reason: "cancelled" });
    const fromRecord = conversationViewOf(
      inputsOf({
        messages: [user("u1"), assistant("a1", { stopped: true })],
      }),
    ).messages[1];
    expect(fromRecord).toMatchObject({
      status: { type: "incomplete", reason: "cancelled" },
    });
    expect(
      fromRecord?.metadata,
      "the envelope carries no ending in its metadata",
    ).toEqual({});
  });

  test("a failed reply ends in error, from the latest turn or from the record", () => {
    expect(
      statusOf(
        inputsOf({
          messages: [user("u1"), assistant("a1")],
          failedMessageId: "a1",
        }),
        "a1",
      ),
    ).toEqual({ type: "incomplete", reason: "error" });
    expect(
      statusOf(
        inputsOf({
          messages: [user("u1"), assistant("a1", { failed: true })],
        }),
        "a1",
      ),
    ).toEqual({ type: "incomplete", reason: "error" });
    expect(
      statusOf(
        inputsOf({
          messages: [user("u1"), assistant("a1")],
          failedMessageId: null,
        }),
        "a1",
      ),
    ).toEqual({ type: "complete" });
  });

  test("a failed reply keeps its failure under a trailing note or spoken line, and they carry none", () => {
    const note: PetrinautAiMessage = {
      id: "note",
      role: "system",
      parts: [{ type: "text", text: "Interview budget changed" }],
    };
    const spoken = assistant("voice-reply:t1", { source: "voice" });
    const failedStatus = { type: "incomplete", reason: "error" };

    const underNote = inputsOf({
      messages: [user("u1"), assistant("a1"), note],
      failedMessageId: "a1",
    });
    expect(statusOf(underNote, "a1")).toEqual(failedStatus);
    expect(conversationViewOf(underNote).messages.at(-1)).toEqual({
      id: "note",
      role: "system",
      parts: note.parts,
    });

    const underSpoken = inputsOf({
      messages: [user("u1"), assistant("a1"), spoken],
      failedMessageId: "a1",
    });
    expect(statusOf(underSpoken, "a1")).toEqual(failedStatus);
    expect(statusOf(underSpoken, spoken.id)).toEqual({ type: "complete" });
  });

  test("metadata that isn't an ending stays in the envelope", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [
          { ...user("u1"), metadata: { ledgerComments: true } },
          assistant("a1", { source: "voice", stopped: true }),
          assistant("a2", { voiceToolCallIds: ["t1"], failed: true }),
        ],
      }),
    );
    expect(view.messages.map((message) => message.metadata)).toEqual([
      { ledgerComments: true },
      { source: "voice" },
      { voiceToolCallIds: ["t1"] },
    ]);
  });

  test("a reply that ended without replying is complete with noReply", () => {
    expect(
      statusOf(
        inputsOf({
          messages: [user("u1"), assistant("a1")],
          noReplyMessageId: "a1",
        }),
        "a1",
      ),
    ).toEqual({ type: "complete", noReply: true });
  });
});

describe("the bridge's system notes and spoken lines", () => {
  const note = (id: string): PetrinautAiMessage => ({
    id,
    role: "system",
    parts: [{ type: "text", text: "Short interview" }],
  });
  const spokenLine = (id: string): PetrinautAiMessage => ({
    id,
    role: "assistant",
    metadata: { source: "voice" },
    parts: [
      {
        type: "data-voiceAgentReply",
        data: { text: "I'll check", state: "done" },
      },
    ],
  });

  test("a system note reaches the view in its place, with no status", () => {
    const view = conversationViewOf(
      inputsOf({ messages: [user("u1"), note("n1"), assistant("a1")] }),
    );
    expect(view.messages.map(({ id, role }) => ({ id, role }))).toEqual([
      { id: "u1", role: "user" },
      { id: "n1", role: "system" },
      { id: "a1", role: "assistant" },
    ]);
    expect(view.messages[1]).toEqual({
      id: "n1",
      role: "system",
      parts: [{ type: "text", text: "Short interview" }],
    });
  });

  test("the reply runs past a trailing system note", () => {
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1"), note("n1")],
      isRunning: true,
    });
    expect(statusOf(inputs, "a1")).toEqual({ type: "running" });
  });

  test("the reply runs past a trailing spoken line, which stays complete", () => {
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1"), spokenLine("v1")],
      isRunning: true,
    });
    expect(statusOf(inputs, "a1")).toEqual({ type: "running" });
    expect(statusOf(inputs, "v1")).toEqual({ type: "complete" });
  });

  test("nothing runs while the response is still the user's message", () => {
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1"), user("u2"), spokenLine("v1")],
      isRunning: true,
    });
    expect(statusOf(inputs, "a1")).toEqual({ type: "complete" });
    expect(statusOf(inputs, "v1")).toEqual({ type: "complete" });
  });

  test("nothing runs while this page's send awaits its reply", () => {
    // The display may not show the sent message yet, or at all.
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1")],
      isRunning: true,
      awaitingReplyToSend: true,
    });
    expect(statusOf(inputs, "a1")).toEqual({ type: "complete" });
  });

  test("a reply continued without a new user message keeps running", () => {
    // A tool answer or an automatic follow-up continues the same reply.
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1")],
      isRunning: true,
    });
    expect(statusOf(inputs, "a1")).toEqual({ type: "running" });
    expect(
      statusOf({ ...inputs, sendingMessageId: "u2" }, "a1"),
      "a sending id the messages don't hold leaves the response where it is",
    ).toEqual({ type: "running" });
  });

  test("a failed reply keeps its failure past a trailing note", () => {
    const inputs = inputsOf({
      messages: [user("u1"), assistant("a1"), note("n1")],
      failedMessageId: "a1",
    });
    expect(statusOf(inputs, "a1")).toEqual({
      type: "incomplete",
      reason: "error",
    });
  });
});

describe("a Stop before any reply", () => {
  const stoppedOf = (inputs: BridgeViewInputs) =>
    conversationViewOf(inputs).messages.filter(
      (message) =>
        message.role === "assistant" &&
        message.status.type === "incomplete" &&
        message.status.reason === "cancelled",
    );

  test("ends in an empty cancelled reply after everything else", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [user("u1"), assistant("a1"), user("u2")],
        stoppedMessageId: "u2",
      }),
    );
    expect(view.messages.map(({ id }) => id)).toEqual([
      "u1",
      "a1",
      "u2",
      "u2:stopped",
    ]);
    expect(view.messages.at(-1)).toEqual({
      id: "u2:stopped",
      role: "assistant",
      parts: [],
      status: { type: "incomplete", reason: "cancelled" },
    });
  });

  test("keeps the same message while the stop holds", () => {
    const messages = [user("u1")];
    const first = conversationViewOf(
      inputsOf({ messages, stoppedMessageId: "u1" }),
    );
    const second = conversationViewOf(
      inputsOf({ messages, stoppedMessageId: "u1" }),
    );
    expect(second.messages.at(-1)).toBe(first.messages.at(-1));
  });

  test("goes once a reply arrives, a new message is sent or the conversation is cleared", () => {
    // A reply arriving after the Stop is the response.
    expect(
      stoppedOf(
        inputsOf({
          messages: [user("u1"), assistant("a1")],
          stoppedMessageId: "u1",
        }),
      ),
    ).toEqual([]);
    // A new send drops the anchor; were it kept, a later message still ends it.
    expect(stoppedOf(inputsOf({ messages: [user("u1"), user("u2")] }))).toEqual(
      [],
    );
    expect(
      stoppedOf(
        inputsOf({
          messages: [user("u1"), user("u2")],
          stoppedMessageId: "u1",
        }),
      ),
    ).toEqual([]);
    // Clear empties the transcript.
    expect(
      stoppedOf(inputsOf({ messages: [], stoppedMessageId: "u1" })),
    ).toEqual([]);
  });

  test("still ends the turn when a spoken line or note follows the user's message", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [
          user("u1"),
          {
            id: "v1",
            role: "assistant",
            metadata: { source: "voice" },
            parts: [
              {
                type: "data-voiceAgentReply",
                data: { text: "I'll check", state: "done" },
              },
            ],
          },
        ],
        stoppedMessageId: "u1",
      }),
    );
    expect(view.messages.map(({ id }) => id)).toEqual([
      "u1",
      "v1",
      "u1:stopped",
    ]);
  });
});

describe("the bridge's send states", () => {
  test("a user message not yet admitted is sending", () => {
    expect(
      sendStateOf(
        inputsOf({ messages: [user("u1")], sendingMessageId: "u1" }),
        "u1",
      ),
    ).toBe("sending");
  });

  test("a user message kept after a failed send is unconfirmed", () => {
    expect(
      sendStateOf(
        inputsOf({ messages: [user("u1")], unconfirmedMessageId: "u1" }),
        "u1",
      ),
    ).toBe("unconfirmed");
  });

  test("an admitted user message has no send state", () => {
    expect(sendStateOf(inputsOf({ messages: [user("u1")] }), "u1")).toBe(
      undefined,
    );
  });

  test("a user message keeps its text, file and data parts and nothing else", () => {
    const parts: PetrinautAiMessage["parts"] = [
      { type: "text", text: "Hello" },
      { type: "file", mediaType: "text/plain", url: "data:," },
      { type: "data-voiceAgentReply", data: "Hi" },
      { type: "reasoning", text: "Thinking" },
      {
        type: "dynamic-tool",
        toolName: "readNet",
        toolCallId: "t1",
        state: "input-available",
        input: {},
      },
    ];
    const [message] = conversationViewOf(
      inputsOf({ messages: [{ id: "u1", role: "user", parts }] }),
    ).messages;
    expect(message?.parts).toEqual(parts.slice(0, 3));
  });
});

describe("the bridge's view fields", () => {
  test("stopPending, mayStop and the notice come from the controller", () => {
    const view = conversationViewOf(
      inputsOf({
        isRunning: true,
        stopPending: true,
        notice: new Error("The stream was lost."),
      }),
    );
    expect(view.stopPending).toBe(true);
    expect(view.mayStop).toBe(true);
    expect(view.notice).toEqual({
      source: panelNoticeSource,
      message: "The stream was lost.",
    });
    expect(conversationViewOf(inputsOf({})).mayStop).toBe(false);
  });

  test("the notice is one object while it is the same failure, and a new one for a new failure with the same message", () => {
    const failure = new Error("The stream was lost.");
    const { notice } = conversationViewOf(inputsOf({ notice: failure }));
    expect(
      conversationViewOf(inputsOf({ messages: [user("u1")], notice: failure }))
        .notice,
    ).toBe(notice);
    expect(
      conversationViewOf(
        inputsOf({ notice: new Error("The stream was lost.") }),
      ).notice,
    ).not.toBe(notice);
  });

  test("outOfDate follows the host's staleness", () => {
    expect(conversationViewOf(inputsOf({ outOfDate: true })).outOfDate).toBe(
      true,
    );
    expect(conversationViewOf(inputsOf({ outOfDate: false })).outOfDate).toBe(
      false,
    );
  });
});

describe("the bridge's browser calls", () => {
  const callMessage = (state: "input-available" | "output-available") =>
    assistant("a1", undefined, [
      state === "input-available"
        ? {
            type: "dynamic-tool",
            toolName: "deletePlace",
            toolCallId: "t1",
            state,
            input: {},
          }
        : {
            type: "dynamic-tool",
            toolName: "deletePlace",
            toolCallId: "t1",
            state,
            input: {},
            output: {},
          },
    ]);
  const approvalsOf = (
    options: readonly ("allow-once" | "allow-always" | "reject-once")[],
  ): BridgeViewInputs["calls"] => ({
    isBrowserTool: (toolName) => toolName === "deletePlace",
    waiting: new Set(["t1"]),
    deliveredHere: () => true,
    approvals: {
      pending: new Set(["t1"]),
      approvalState: () => "awaiting",
      refusedByPerson: () => false,
      optionsFor: () => options,
    },
  });

  test("a pending approval awaits consent with Always allow where the policy allows it", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [callMessage("input-available")],
        calls: approvalsOf(["allow-once", "allow-always", "reject-once"]),
      }),
    );
    expect(view.calls.t1).toEqual({
      status: "awaiting-consent",
      approval: { options: ["allow-once", "allow-always", "reject-once"] },
    });
  });

  test("a pending approval offers no Always allow where the policy withholds it", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [callMessage("input-available")],
        calls: approvalsOf(["allow-once", "reject-once"]),
      }),
    );
    expect(view.calls.t1).toEqual({
      status: "awaiting-consent",
      approval: { options: ["allow-once", "reject-once"] },
    });
  });

  const pastTheGate = (
    state: "refused" | null,
    { byPerson = false } = {},
  ): BridgeViewInputs["calls"] => ({
    ...noCalls,
    isBrowserTool: (toolName) => toolName === "deletePlace",
    approvals: {
      pending: new Set(),
      approvalState: (toolCallId) => (toolCallId === "t1" ? state : null),
      refusedByPerson: (toolCallId) => toolCallId === "t1" && byPerson,
      optionsFor: () => ["allow-once", "reject-once"],
    },
  });

  test("a denied call is ended with the person's refusal, though the refusal is stored as output", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [callMessage("output-available")],
        calls: pastTheGate("refused", { byPerson: true }),
      }),
    );
    expect(view.calls.t1).toEqual({ status: "ended", approved: false });
  });

  test("a call stopped before anyone answered is ended without a refusal", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [callMessage("output-available")],
        calls: pastTheGate("refused"),
      }),
    );
    expect(view.calls.t1).toEqual({ status: "ended" });
  });

  test("a call past the gate unrefused says nothing about consent, since the coordinator can't tell allowed from never asked", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [callMessage("output-available")],
        calls: pastTheGate(null),
      }),
    );
    expect(view.calls.t1).toEqual({ status: "done" });
  });

  test("a call with no approval gate says nothing about consent", () => {
    const view = conversationViewOf(
      inputsOf({
        messages: [callMessage("output-available")],
        calls: {
          ...noCalls,
          isBrowserTool: (toolName) => toolName === "deletePlace",
        },
      }),
    );
    expect(view.calls.t1).toEqual({ status: "done" });
  });

  test("an issued call waits, then runs, then is done", () => {
    const calls = {
      ...noCalls,
      isBrowserTool: (toolName: string) => toolName === "deletePlace",
    };
    expect(
      conversationViewOf(
        inputsOf({
          messages: [callMessage("input-available")],
          calls: { ...calls, waiting: new Set(["t1"]) },
        }),
      ).calls.t1,
    ).toEqual({ status: "waiting" });
    expect(
      conversationViewOf(
        inputsOf({ messages: [callMessage("input-available")], calls }),
      ).calls.t1,
    ).toEqual({ status: "running" });
    expect(
      conversationViewOf(
        inputsOf({ messages: [callMessage("output-available")], calls }),
      ).calls.t1,
    ).toEqual({ status: "done" });
    expect(
      conversationViewOf(
        inputsOf({
          messages: [callMessage("input-available")],
          calls: { ...calls, deliveredHere: () => false },
        }),
      ).calls.t1,
      "an unsettled call not delivered to this page gets no entry, never held-elsewhere",
    ).toBeUndefined();
  });
});

describe("the bridge's actions", () => {
  const handlersOf = (running: boolean) => {
    const handlers = {
      isRunning: () => running,
      refuseBusySend: vi.fn(),
      submitTypedText: vi.fn(),
      stop: vi.fn(),
      resolveApproval: vi.fn(),
      retrySend: vi.fn(),
      dismissNotice: vi.fn(),
    } satisfies BridgeHandlers;
    return handlers;
  };

  test("send is refused while a reply runs", () => {
    const handlers = handlersOf(true);
    createConversationActions(() => handlers).send({ text: "Again" });
    expect(handlers.submitTypedText).not.toHaveBeenCalled();
    expect(handlers.refuseBusySend).toHaveBeenCalledOnce();
  });

  test("send goes the typed composer's path while idle", () => {
    const handlers = handlersOf(false);
    createConversationActions(() => handlers).send({ text: "Hello" });
    expect(handlers.submitTypedText).toHaveBeenCalledWith("Hello");
    expect(handlers.refuseBusySend).not.toHaveBeenCalled();
  });

  test("approval answers reach the coordinator as they were given", () => {
    const handlers = handlersOf(false);
    const actions = createConversationActions(() => handlers);
    actions.respondToApproval({ toolCallId: "t1", kind: "allow-always" });
    actions.respondToApproval({ toolCallId: "t2", kind: "allow-once" });
    actions.respondToApproval({ toolCallId: "t3", kind: "reject-once" });
    expect(handlers.resolveApproval.mock.calls).toEqual([
      ["t1", "allow-always"],
      ["t2", "allow-once"],
      ["t3", "reject-once"],
    ]);
  });
});

describe("the bridge's source", () => {
  const handlers: BridgeHandlers = {
    isRunning: () => false,
    refuseBusySend: () => {},
    submitTypedText: () => {},
    stop: () => {},
    resolveApproval: () => {},
    retrySend: () => {},
    dismissNotice: () => {},
  };

  test("getView returns the same object while nothing it shows changes", () => {
    const messages = [user("u1"), assistant("a1")];
    const store = createConversationSourceStore(
      () => handlers,
      conversationViewOf(inputsOf({ messages })),
    );
    const first = store.source.getView();
    // A new render rebuilds the inputs, the message array and the error.
    store.update(
      conversationViewOf(inputsOf({ messages: [...messages], notice: null })),
    );
    expect(store.source.getView()).toBe(first);

    store.update(conversationViewOf(inputsOf({ messages, stopPending: true })));
    const second = store.source.getView();
    expect(second).not.toBe(first);
    expect(second.stopPending).toBe(true);
    expect(
      second.messages[0],
      "an unchanged message keeps its envelope, so its conversion stays cached",
    ).toBe(first.messages[0]);
  });

  test("a new failure with the same message is a new view", () => {
    const store = createConversationSourceStore(
      () => handlers,
      conversationViewOf(inputsOf({ notice: new Error("Busy.") })),
    );
    const first = store.source.getView();
    store.update(conversationViewOf(inputsOf({ notice: new Error("Busy.") })));
    expect(store.source.getView()).not.toBe(first);
  });

  test("publish tells subscribers once per new view", () => {
    const store = createConversationSourceStore(
      () => handlers,
      conversationViewOf(inputsOf({})),
    );
    const listener = vi.fn();
    store.source.subscribe(listener);
    store.publish();
    expect(listener).not.toHaveBeenCalled();
    store.update(conversationViewOf(inputsOf({ isRunning: true })));
    store.publish();
    store.publish();
    expect(listener).toHaveBeenCalledOnce();
  });
});

describe("the chat's raw messages", () => {
  test("types a raw browser tool output as the tool's own or the envelope, so a typed read unwraps it", () => {
    const part: Extract<
      PetrinautAiMessage["parts"][number],
      { type: "tool-createExperiment" }
    > = {
      type: "tool-createExperiment",
      toolCallId: "experiment-1",
      state: "output-available",
      input: {
        name: "Population",
        scenarioId: "scenario",
        scenarioParameterValues: {},
        runCount: 8,
        seed: 1,
        dt: 1,
        maxTime: 10,
        metricIds: ["count"],
        execution: { mode: "simulate" },
      },
      output: {
        brunchBrowserResult: true,
        output: {
          status: "complete",
          experimentId: "experiment",
          name: "Population",
          runsCompleted: 8,
          metrics: [],
        },
      },
    };

    // @ts-expect-error A raw output may be the envelope, which has no experimentId.
    expect(part.output.experimentId).toBeUndefined();
    expect(browserToolOutput(part.output).experimentId).toBe("experiment");
  });
});
