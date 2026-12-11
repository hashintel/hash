/** @vitest-environment jsdom */
import {
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type DataMessagePartComponent,
  type RespondToToolApprovalOptions,
  type ThreadMessage,
  type Toolkit,
  type ToolApprovalResponse,
  type ToolCallMessagePartComponent,
} from "@assistant-ui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  ConversationRuntimeProvider,
  useConversationExtras,
  type ConversationExtras,
} from "./conversation-runtime";

import type {
  ApprovalOptionKind,
  ConversationActions,
  ConversationMessage,
  ConversationSource,
  ConversationView,
} from "../client/conversation/conversation-view";

afterEach(cleanup);

const view: ConversationView = {
  messages: [
    {
      id: "a1",
      role: "assistant",
      status: { type: "running" },
      parts: [
        {
          type: "tool-setNetTitle",
          toolCallId: "t1",
          state: "input-available",
          input: { title: "Net" },
        },
      ],
    },
  ],
  isRunning: true,
  stopPending: false,
  mayStop: false,
  calls: {
    t1: {
      status: "awaiting-consent",
      approval: { options: ["allow-once", "allow-always", "reject-once"] },
    },
  },
  outOfDate: false,
  notice: undefined,
};

const actionsSpy = (): ConversationActions => ({
  send: vi.fn(),
  stop: vi.fn(),
  respondToApproval: vi.fn(),
  retrySend: vi.fn(),
  dismissNotice: vi.fn(),
});

const fixedSource = (
  fixedView: ConversationView = view,
): ConversationSource => ({
  subscribe: () => () => {},
  getView: () => fixedView,
  actions: actionsSpy(),
});

const settableSource = (initial: ConversationView) => {
  let current = initial;
  const listeners = new Set<() => void>();
  const source: ConversationSource = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getView: () => current,
    actions: actionsSpy(),
  };
  const setView = (next: ConversationView) => {
    current = next;
    for (const listener of listeners) {
      listener();
    }
  };
  return { source, setView };
};

const ApprovalCard: ToolCallMessagePartComponent = ({ respondToApproval }) => (
  <button
    type="button"
    onClick={() => {
      void respondToApproval({ approved: true, optionId: "allow-always" });
    }}
  >
    Always allow
  </button>
);

const Message = () => <MessagePrimitive.Parts />;

test("wires the source's view and actions into the runtime", async () => {
  const source = fixedSource();
  const onRead = vi.fn<(extras: unknown, canCancel: boolean) => void>();
  const Reader = ({
    read,
  }: {
    read: (extras: unknown, canCancel: boolean) => void;
  }) => {
    read(
      useConversationExtras((extras) => extras),
      useAuiState((state) => state.thread.capabilities.cancel),
    );
    return null;
  };

  render(
    <ConversationRuntimeProvider
      source={source}
      blocks={[{ kind: "tool", toolName: "setNetTitle", render: ApprovalCard }]}
    >
      <Reader read={onRead} />
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ConversationRuntimeProvider>,
  );

  expect(onRead).toHaveBeenLastCalledWith(
    {
      calls: view.calls,
      stopPending: false,
      outOfDate: false,
      notice: undefined,
      retrySend: source.actions.retrySend,
      dismissNotice: source.actions.dismissNotice,
    },
    false,
  );

  await act(async () => {
    screen.getByRole("button", { name: "Always allow" }).click();
  });
  expect(source.actions.respondToApproval).toHaveBeenCalledWith({
    toolCallId: "t1",
    kind: "allow-always",
  });
});

test("extras hold only what the runtime does not expose, and keep their identity until that changes", () => {
  const { source, setView } = settableSource(view);
  const seen: ConversationExtras[] = [];
  const Reader = ({ read }: { read: (extras: ConversationExtras) => void }) => {
    read(useConversationExtras((extras) => extras));
    return null;
  };

  render(
    <ConversationRuntimeProvider source={source}>
      <Reader read={(extras) => seen.push(extras)} />
    </ConversationRuntimeProvider>,
  );
  const before = seen.at(-1);
  for (const key of [
    "messages",
    "isRunning",
    "mayStop",
    "send",
    "stop",
    "respondToApproval",
    "actions",
  ]) {
    expect(before).not.toHaveProperty(key);
  }

  act(() => {
    setView({ ...view, messages: [], isRunning: false, mayStop: true });
  });
  expect(seen.at(-1)).toBe(before);

  act(() => {
    setView({ ...view, stopPending: true });
  });
  expect(seen.at(-1)).not.toBe(before);
  expect(seen.at(-1)?.stopPending).toBe(true);
});

const readsOnlyExtras = (extras: ConversationExtras) => [
  // @ts-expect-error the runtime already exposes the messages
  extras.messages,
  // @ts-expect-error the runtime already exposes whether a reply runs
  extras.isRunning,
  // @ts-expect-error the runtime's cancel capability says whether a reply may stop
  extras.mayStop,
  // @ts-expect-error a send goes through the composer
  extras.send,
  // @ts-expect-error a stop goes through the thread's cancel
  extras.stop,
  // @ts-expect-error an approval answer goes through the tool part
  extras.respondToApproval,
];
void readsOnlyExtras;

const BareApprovalCard: ToolCallMessagePartComponent = ({
  respondToApproval,
}) => (
  <>
    <button
      type="button"
      onClick={() => {
        void respondToApproval({ approved: true });
      }}
    >
      Approve
    </button>
    <button
      type="button"
      onClick={() => {
        void respondToApproval({ approved: false });
      }}
    >
      Deny
    </button>
  </>
);

test("an approval without an option id falls back to allow-once or reject-once", async () => {
  const source = fixedSource();
  render(
    <ConversationRuntimeProvider
      source={source}
      blocks={[
        { kind: "tool", toolName: "setNetTitle", render: BareApprovalCard },
      ]}
    >
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ConversationRuntimeProvider>,
  );

  await act(async () => {
    screen.getByRole("button", { name: "Approve" }).click();
  });
  expect(source.actions.respondToApproval).toHaveBeenLastCalledWith({
    toolCallId: "t1",
    kind: "allow-once",
  });

  await act(async () => {
    screen.getByRole("button", { name: "Deny" }).click();
  });
  expect(source.actions.respondToApproval).toHaveBeenLastCalledWith({
    toolCallId: "t1",
    kind: "reject-once",
  });
});

const answerCard = (
  response: ToolApprovalResponse,
  onError: (message: string) => void,
): ToolCallMessagePartComponent => {
  const AnswerCard: ToolCallMessagePartComponent = ({ respondToApproval }) => (
    <button
      type="button"
      onClick={() => {
        void (async () => {
          try {
            await respondToApproval(response);
          } catch (error) {
            onError(error instanceof Error ? error.message : String(error));
          }
        })();
      }}
    >
      Answer
    </button>
  );
  return AnswerCard;
};

/**
 * Renders a card that answers the call, then, if `callsWhenAnswered` is given,
 * changes the source's view to them without notifying, so the answer goes
 * through the handler assistant-ui installed for the rendered view.
 */
const answer = async (
  response: ToolApprovalResponse,
  options: readonly ApprovalOptionKind[],
  callsWhenAnswered?: ConversationView["calls"],
) => {
  let current: ConversationView = {
    ...view,
    calls: { t1: { status: "awaiting-consent", approval: { options } } },
  };
  const source: ConversationSource = {
    subscribe: () => () => {},
    getView: () => current,
    actions: actionsSpy(),
  };
  const onError = vi.fn<(message: string) => void>();
  render(
    <ConversationRuntimeProvider
      source={source}
      blocks={[
        {
          kind: "tool",
          toolName: "setNetTitle",
          render: answerCard(response, onError),
        },
      ]}
    >
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ConversationRuntimeProvider>,
  );
  if (callsWhenAnswered !== undefined) {
    current = { ...current, calls: callsWhenAnswered };
  }
  await act(async () => {
    screen.getByRole("button", { name: "Answer" }).click();
  });
  return { respondToApproval: source.actions.respondToApproval, onError };
};

const allOptions = ["allow-once", "allow-always", "reject-once"] as const;

describe("an approval answer is checked against what the call offers", () => {
  test("a refusal that names an allowing option throws and reaches no source", async () => {
    const { respondToApproval, onError } = await answer(
      { approved: false, optionId: "allow-always" },
      allOptions,
    );
    expect(onError.mock.lastCall?.[0]).toContain(
      'answered with option "allow-always" and approved: false, but that option decides approved: true; it offers ["allow-once","allow-always","reject-once"]',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  test("an option withdrawn after the card rendered throws and reaches no source", async () => {
    const { respondToApproval, onError } = await answer(
      { approved: true, optionId: "allow-always" },
      allOptions,
      {
        t1: {
          status: "awaiting-consent",
          approval: { options: ["allow-once", "reject-once"] },
        },
      },
    );
    expect(onError.mock.lastCall?.[0]).toBe(
      'Tool call "t1" was answered with option "allow-always" and approved: true, but it offers only ["allow-once","reject-once"]',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  test("an answer to a call that ended after the card rendered throws and reaches no source", async () => {
    const { respondToApproval, onError } = await answer(
      { approved: true, optionId: "allow-once" },
      allOptions,
      { t1: { status: "done" } },
    );
    expect(onError.mock.lastCall?.[0]).toBe(
      'Tool call "t1" was answered with option "allow-once" and approved: true, but no tool call carries that approval',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  test("a bare approval on a call that does not offer allow-once throws and reaches no source", async () => {
    const { respondToApproval, onError } = await answer({ approved: true }, [
      "allow-always",
      "reject-once",
    ]);
    expect(onError.mock.lastCall?.[0]).toBe(
      'Tool call "t1" was answered with no option and approved: true, which stands for "allow-once", but it offers only ["allow-always","reject-once"]',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  test.each([
    { approved: true, optionId: "allow-once" },
    { approved: true, optionId: "allow-always" },
    { approved: false, optionId: "reject-once" },
  ] as const)(
    "a consistent answer $optionId reaches the source with its kind",
    async (response) => {
      const { respondToApproval, onError } = await answer(response, allOptions);
      expect(onError).not.toHaveBeenCalled();
      expect(respondToApproval).toHaveBeenCalledWith({
        toolCallId: "t1",
        kind: response.optionId,
      });
    },
  );

  test.each([
    { approved: true, kind: "allow-once" },
    { approved: false, kind: "reject-once" },
  ] as const)(
    "a bare answer of $approved reaches the source as $kind",
    async ({ approved, kind }) => {
      const { respondToApproval, onError } = await answer(
        { approved },
        allOptions,
      );
      expect(onError).not.toHaveBeenCalled();
      expect(respondToApproval).toHaveBeenCalledWith({
        toolCallId: "t1",
        kind,
      });
    },
  );
});

/**
 * The thread-level answer that assistant-ui's own part runtime calls after its
 * check. No public API reaches it, so the test reads the thread runtime's core
 * binding, which assistant-ui leaves out of `ThreadRuntime`'s type.
 */
type ThreadCoreBinding = {
  getState: () => {
    respondToToolApproval: (
      options: RespondToToolApprovalOptions,
    ) => Promise<void>;
  };
};

/**
 * Answers through the thread, not through a part: the external store's core
 * passes an answer to the provider's handler without the part's check, so the
 * handler's own check is all that stands between it and the source.
 */
const respondThroughThread = async (
  aui: ReturnType<typeof useAui>,
  response: RespondToToolApprovalOptions,
) => {
  const runtime = aui.thread().__internal_getRuntime?.();
  if (runtime === undefined || !("__internal_threadBinding" in runtime)) {
    throw new Error("expected the thread runtime's core binding");
  }
  await (runtime.__internal_threadBinding as ThreadCoreBinding)
    .getState()
    .respondToToolApproval(response);
};

const ThreadAnswerer = ({
  response,
  onError,
}: {
  response: RespondToToolApprovalOptions;
  onError: (message: string) => void;
}) => {
  const aui = useAui();
  return (
    <button
      type="button"
      onClick={() => {
        respondThroughThread(aui, response).catch((error: unknown) => {
          onError(error instanceof Error ? error.message : String(error));
        });
      }}
    >
      Answer through the thread
    </button>
  );
};

const answerThroughThread = async (
  threadView: ConversationView,
  response: RespondToToolApprovalOptions,
  hiddenToolNames?: ReadonlySet<string>,
) => {
  const source = fixedSource(threadView);
  const onError = vi.fn<(message: string) => void>();
  render(
    <ConversationRuntimeProvider
      source={source}
      hiddenToolNames={hiddenToolNames}
    >
      <ThreadAnswerer response={response} onError={onError} />
    </ConversationRuntimeProvider>,
  );
  await act(async () => {
    screen.getByRole("button", { name: "Answer through the thread" }).click();
  });
  return { respondToApproval: source.actions.respondToApproval, onError };
};

describe("an approval answer is taken only where the thread shows one pending", () => {
  const cancelledView: ConversationView = {
    ...view,
    isRunning: false,
    messages: view.messages.map((message) =>
      message.role === "assistant"
        ? { ...message, status: { type: "incomplete", reason: "cancelled" } }
        : message,
    ),
  };

  test("a cancelled message whose entry still awaits consent shows no approval, and an answer through its part throws", async () => {
    const source = fixedSource(cancelledView);
    const onError = vi.fn<(message: string) => void>();
    const Reader = ({
      read,
    }: {
      read: (message: ThreadMessage | undefined) => void;
    }) => {
      read(useAuiState((state) => state.thread.messages[0]));
      return null;
    };
    const seen: (ThreadMessage | undefined)[] = [];
    render(
      <ConversationRuntimeProvider
        source={source}
        blocks={[
          {
            kind: "tool",
            toolName: "setNetTitle",
            render: answerCard({ approved: true }, onError),
          },
        ]}
      >
        <Reader read={(message) => seen.push(message)} />
        <ThreadPrimitive.Messages
          components={{ AssistantMessage: Message, UserMessage: Message }}
        />
      </ConversationRuntimeProvider>,
    );
    expect(seen.at(-1)?.content[0]).not.toHaveProperty("approval");

    await act(async () => {
      screen.getByRole("button", { name: "Answer" }).click();
    });
    expect(onError).toHaveBeenCalledWith("Tool call has no pending approval");
    expect(source.actions.respondToApproval).not.toHaveBeenCalled();
  });

  test("an option the call does not offer throws and reaches no source", async () => {
    const { respondToApproval, onError } = await answer(
      { approved: true, optionId: "allow-always" },
      ["allow-once", "reject-once"],
    );
    expect(onError).toHaveBeenCalledWith(
      'Tool approval has no option with id "allow-always"',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  // assistant-ui's external store hands a thread-level answer to the handler
  // without the part's check, so the handler checks the part itself.
  test.each([
    {
      calls: { t1: { status: "done" } },
      reason: "no tool call carries that approval",
      cancelled: false,
    },
    {
      calls: { t1: { status: "running", approved: true } },
      reason: "its approval is not pending",
      cancelled: false,
    },
    {
      calls: {
        t1: {
          status: "awaiting-consent",
          approval: { options: ["allow-once", "reject-once"] },
        },
      },
      reason: "no tool call carries that approval",
      cancelled: true,
    },
  ] as const)(
    "an answer through the thread reaches the handler, which refuses it where $reason",
    async ({ calls, reason, cancelled }) => {
      const { respondToApproval, onError } = await answerThroughThread(
        { ...(cancelled ? cancelledView : view), calls },
        { approvalId: "t1", approved: true, optionId: "allow-once" },
      );
      expect(onError).toHaveBeenCalledWith(
        `Tool call "t1" was answered with option "allow-once" and approved: true, but ${reason}`,
      );
      expect(respondToApproval).not.toHaveBeenCalled();
    },
  );

  test("an answer to a part's own approval reaches the source under the call's id, as a plain decision", async () => {
    const [message] = view.messages;
    const [part] = message?.parts ?? [];
    if (message?.role !== "assistant" || part?.type !== "tool-setNetTitle") {
      throw new Error("expected the fixture's assistant message and tool part");
    }
    const source = fixedSource({
      ...view,
      messages: [
        {
          ...message,
          parts: [
            {
              type: part.type,
              toolCallId: "t1",
              state: "approval-requested",
              input: { title: "Net" },
              approval: { id: "ap1" },
            },
          ],
        },
      ],
      calls: {},
    });
    const onError = vi.fn<(message: string) => void>();
    render(
      <ConversationRuntimeProvider
        source={source}
        blocks={[
          {
            kind: "tool",
            toolName: "setNetTitle",
            render: answerCard({ approved: true }, onError),
          },
        ]}
      >
        <ThreadPrimitive.Messages
          components={{ AssistantMessage: Message, UserMessage: Message }}
        />
      </ConversationRuntimeProvider>,
    );

    await act(async () => {
      screen.getByRole("button", { name: "Answer" }).click();
    });
    expect(onError).not.toHaveBeenCalled();
    expect(source.actions.respondToApproval).toHaveBeenCalledWith({
      toolCallId: "t1",
      kind: "allow-once",
    });
  });

  test("an answer for a hidden tool's approval is refused, as the thread shows no such call", async () => {
    const { respondToApproval, onError } = await answerThroughThread(
      view,
      { approvalId: "t1", approved: true, optionId: "allow-once" },
      new Set(["setNetTitle"]),
    );
    expect(onError).toHaveBeenCalledWith(
      'Tool call "t1" was answered with option "allow-once" and approved: true, but no tool call carries that approval',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  test("an answer through the thread for a pending approval reaches the source", async () => {
    const { respondToApproval, onError } = await answerThroughThread(view, {
      approvalId: "t1",
      approved: true,
      optionId: "allow-always",
    });
    expect(onError).not.toHaveBeenCalled();
    expect(respondToApproval).toHaveBeenCalledWith({
      toolCallId: "t1",
      kind: "allow-always",
    });
  });
});

const Canceller = ({ read }: { read: (canCancel: boolean) => void }) => {
  const aui = useAui();
  read(useAuiState((state) => state.thread.capabilities.cancel));
  return (
    <button type="button" onClick={() => aui.thread().cancelRun()}>
      Stop
    </button>
  );
};

test("a view that may stop lets the thread cancel through actions.stop", async () => {
  const source = fixedSource({ ...view, mayStop: true });
  const onCanCancel = vi.fn<(canCancel: boolean) => void>();

  render(
    <ConversationRuntimeProvider source={source}>
      <Canceller read={onCanCancel} />
    </ConversationRuntimeProvider>,
  );

  expect(onCanCancel).toHaveBeenLastCalledWith(true);
  await act(async () => {
    screen.getByRole("button", { name: "Stop" }).click();
  });
  expect(source.actions.stop).toHaveBeenCalledTimes(1);
});

/**
 * Renders with a view that may stop, then gives the source `mayStopAtStop`
 * without telling its subscribers, so the runtime still holds the handler from
 * the render when Stop is pressed: the gap before it takes a new adapter.
 */
const stopAfterViewChange = async (mayStopAtStop: boolean) => {
  let current: ConversationView = { ...view, mayStop: true };
  const source: ConversationSource = {
    subscribe: () => () => {},
    getView: () => current,
    actions: actionsSpy(),
  };
  const onCanCancel = vi.fn<(canCancel: boolean) => void>();
  render(
    <ConversationRuntimeProvider source={source}>
      <Canceller read={onCanCancel} />
    </ConversationRuntimeProvider>,
  );
  expect(onCanCancel).toHaveBeenLastCalledWith(true);
  current = { ...current, mayStop: mayStopAtStop };
  await act(async () => {
    screen.getByRole("button", { name: "Stop" }).click();
  });
  return source.actions.stop;
};

describe("a Stop reads whether this page may stop when it is pressed", () => {
  test("a view that no longer may stop by then does not reach actions.stop", async () => {
    const stop = await stopAfterViewChange(false);
    expect(stop).not.toHaveBeenCalled();
  });

  test("a view that still may stop reaches actions.stop once", async () => {
    const stop = await stopAfterViewChange(true);
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

const Sender = () => {
  const aui = useAui();
  return (
    <button
      type="button"
      onClick={() => {
        aui.composer().setText("Hello");
        aui.composer().send();
      }}
    >
      Send
    </button>
  );
};

test("sending from the composer reaches actions.send with its text", async () => {
  const source = fixedSource({
    ...view,
    messages: [],
    calls: {},
    isRunning: false,
  });

  render(
    <ConversationRuntimeProvider source={source}>
      <Sender />
    </ConversationRuntimeProvider>,
  );

  await act(async () => {
    screen.getByRole("button", { name: "Send" }).click();
  });
  expect(source.actions.send).toHaveBeenCalledWith({ text: "Hello" });
});

test("a composer send while a reply runs does not reach actions.send", async () => {
  const source = fixedSource({
    ...view,
    messages: [],
    calls: {},
    isRunning: true,
  });

  render(
    <ConversationRuntimeProvider source={source}>
      <Sender />
    </ConversationRuntimeProvider>,
  );

  await act(async () => {
    screen.getByRole("button", { name: "Send" }).click();
  });
  expect(source.actions.send).not.toHaveBeenCalled();
});

test("a view change keeps an unchanged message's thread message and converts a changed one", () => {
  const { source, setView } = settableSource(view);
  const seen: (ThreadMessage | undefined)[] = [];
  const Reader = ({
    read,
  }: {
    read: (message: ThreadMessage | undefined) => void;
  }) => {
    read(useAuiState((state) => state.thread.messages[0]));
    return null;
  };

  render(
    <ConversationRuntimeProvider source={source}>
      <Reader read={(message) => seen.push(message)} />
    </ConversationRuntimeProvider>,
  );
  const before = seen.at(-1);
  expect(before).toBeDefined();

  act(() => {
    setView({
      ...view,
      notice: { source: "observe", message: "Reconnecting" },
    });
  });
  expect(seen.at(-1)).toBe(before);

  const [message] = view.messages;
  const [part] = message?.parts ?? [];
  if (message?.role !== "assistant" || part?.type !== "tool-setNetTitle") {
    throw new Error("expected the fixture's assistant message and tool part");
  }
  act(() => {
    setView({
      ...view,
      messages: [
        { ...message, parts: [{ ...part, input: { title: "Renamed" } }] },
      ],
    });
  });
  expect(seen.at(-1)?.content[0]).toMatchObject({
    type: "tool-call",
    args: { title: "Renamed" },
  });
});

const ChartBlock: DataMessagePartComponent = ({ data }) => {
  const [clicks, setClicks] = useState(0);
  return (
    <button type="button" onClick={() => setClicks(clicks + 1)}>
      {`${JSON.stringify(data)} clicked ${clicks}`}
    </button>
  );
};

test("a data block renders its part, updates with it and keeps its mount", () => {
  const chartMessage = (points: number[]): ConversationMessage => ({
    id: "a1",
    role: "assistant",
    status: { type: "running" },
    parts: [{ type: "data-chart", id: "c1", data: { points } }],
  });
  const { source, setView } = settableSource({
    ...view,
    messages: [chartMessage([1])],
    calls: {},
  });

  render(
    <ConversationRuntimeProvider
      source={source}
      blocks={[{ kind: "data", name: "chart", render: ChartBlock }]}
    >
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ConversationRuntimeProvider>,
  );

  act(() => {
    screen.getByRole("button", { name: '{"points":[1]} clicked 0' }).click();
  });
  screen.getByRole("button", { name: '{"points":[1]} clicked 1' });

  act(() => {
    setView({ ...view, messages: [chartMessage([1, 2])], calls: {} });
  });
  expect(
    screen.getByRole("button", { name: '{"points":[1,2]} clicked 1' }),
  ).toBeDefined();
});

describe("a toolkit", () => {
  const decisionView: ConversationView = {
    ...view,
    messages: [
      {
        id: "a1",
        role: "assistant",
        status: { type: "complete" },
        parts: [
          {
            type: "dynamic-tool",
            toolName: "decide",
            toolCallId: "d1",
            state: "input-available",
            input: { question: "Apply?" },
          },
        ],
      },
    ],
    isRunning: false,
    calls: {},
  };
  const toolkit: Toolkit = {
    decide: {
      type: "backend",
      render: ({ args, addResult }) => (
        <button type="button" onClick={() => addResult({ approved: true })}>
          {String(args.question)}
        </button>
      ),
    },
  };

  test("draws a call by its entry, and a result the entry adds reaches onAddToolResult", async () => {
    const onAddToolResult = vi.fn();
    render(
      <ConversationRuntimeProvider
        source={fixedSource(decisionView)}
        toolkit={toolkit}
        onAddToolResult={onAddToolResult}
      >
        <ThreadPrimitive.Messages
          components={{ AssistantMessage: Message, UserMessage: Message }}
        />
      </ConversationRuntimeProvider>,
    );
    await act(async () => {
      screen.getByRole("button", { name: "Apply?" }).click();
    });
    expect(onAddToolResult).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        toolCallId: "d1",
        toolName: "decide",
        result: { approved: true },
      }),
    );
  });

  test("describes no tool to a model and gives none a way to run", () => {
    const auis: ReturnType<typeof useAui>[] = [];
    const Reader = ({
      read,
    }: {
      read: (aui: ReturnType<typeof useAui>) => void;
    }) => {
      read(useAui());
      return null;
    };
    render(
      <ConversationRuntimeProvider
        source={fixedSource(decisionView)}
        toolkit={toolkit}
      >
        <Reader read={(aui) => auis.push(aui)} />
      </ConversationRuntimeProvider>,
    );
    // Registered in an effect, so read once the provider has mounted.
    expect(auis.at(-1)?.modelContext().getModelContext().tools).toEqual({
      decide: { type: "backend" },
    });
  });

  test("leaves a block registered for a name the toolkit has no entry for", () => {
    const Block: ToolCallMessagePartComponent = () => <span>block drawn</span>;
    render(
      <ConversationRuntimeProvider
        source={fixedSource()}
        toolkit={toolkit}
        blocks={[{ kind: "tool", toolName: "setNetTitle", render: Block }]}
      >
        <ThreadPrimitive.Messages
          components={{ AssistantMessage: Message, UserMessage: Message }}
        />
      </ConversationRuntimeProvider>,
    );
    expect(screen.getByText("block drawn")).toBeDefined();
  });
});
