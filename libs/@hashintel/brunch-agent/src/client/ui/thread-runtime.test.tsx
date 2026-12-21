/** @vitest-environment jsdom */
import {
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  type ThreadMessage,
  type Toolkit,
  type ToolApprovalResponse,
  type ToolCallMessagePartComponent,
} from "@assistant-ui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { useThreadExtras } from "./shared/thread-extras";
import { ThreadRuntimeProvider } from "./thread-runtime";

import type {
  ApprovalOptionKind,
  ThreadActions,
  ThreadSource,
  ThreadView,
} from "../thread/view";

afterEach(cleanup);

const view: ThreadView = {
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

const actionsSpy = (): ThreadActions => ({
  send: vi.fn(),
  stop: vi.fn(),
  respondToApproval: vi.fn(),
  retrySend: vi.fn(),
  dismissNotice: vi.fn(),
});

const fixedSource = (fixedView: ThreadView = view): ThreadSource => ({
  subscribe: () => () => {},
  getView: () => fixedView,
  actions: actionsSpy(),
});

const settableSource = (initial: ThreadView) => {
  let current = initial;
  const listeners = new Set<() => void>();
  const source: ThreadSource = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getView: () => current,
    actions: actionsSpy(),
  };
  const setView = (next: ThreadView) => {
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
      useThreadExtras((extras) => extras),
      useAuiState((state) => state.thread.capabilities.cancel),
    );
    return null;
  };

  render(
    <ThreadRuntimeProvider
      source={source}
      toolkit={{ setNetTitle: { type: "backend", render: ApprovalCard } }}
    >
      <Reader read={onRead} />
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ThreadRuntimeProvider>,
  );

  expect(onRead).toHaveBeenLastCalledWith(
    { stopPending: false, outOfDate: false, notice: undefined },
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
 * Renders a card that answers the call, then, if `whenAnswered` is given,
 * changes the source's view with it without notifying, so the answer goes
 * through the handler assistant-ui installed for the rendered view.
 */
const answer = async (
  response: ToolApprovalResponse,
  options: readonly ApprovalOptionKind[],
  whenAnswered?: (rendered: ThreadView) => ThreadView,
) => {
  let current: ThreadView = {
    ...view,
    calls: { t1: { status: "awaiting-consent", approval: { options } } },
  };
  const source: ThreadSource = {
    subscribe: () => () => {},
    getView: () => current,
    actions: actionsSpy(),
  };
  const onError = vi.fn<(message: string) => void>();
  render(
    <ThreadRuntimeProvider
      source={source}
      toolkit={{
        setNetTitle: { type: "backend", render: answerCard(response, onError) },
      }}
    >
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ThreadRuntimeProvider>,
  );
  if (whenAnswered !== undefined) {
    current = whenAnswered(current);
  }
  await act(async () => {
    screen.getByRole("button", { name: "Answer" }).click();
  });
  return { respondToApproval: source.actions.respondToApproval, onError };
};

const allOptions = ["allow-once", "allow-always", "reject-once"] as const;

const cancelledOf = (threadView: ThreadView): ThreadView => ({
  ...threadView,
  isRunning: false,
  messages: threadView.messages.map((message) =>
    message.role === "assistant"
      ? { ...message, status: { type: "incomplete", reason: "cancelled" } }
      : message,
  ),
});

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
      (rendered) => ({
        ...rendered,
        calls: {
          t1: {
            status: "awaiting-consent",
            approval: { options: ["allow-once", "reject-once"] },
          },
        },
      }),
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
      (rendered) => ({ ...rendered, calls: { t1: { status: "done" } } }),
    );
    expect(onError.mock.lastCall?.[0]).toBe(
      'Tool call "t1" was answered with option "allow-once" and approved: true, but no tool call has that approval pending',
    );
    expect(respondToApproval).not.toHaveBeenCalled();
  });

  test("an answer to a call whose message was stopped after the card rendered throws and reaches no source", async () => {
    const { respondToApproval, onError } = await answer(
      { approved: true, optionId: "allow-once" },
      allOptions,
      cancelledOf,
    );
    expect(onError.mock.lastCall?.[0]).toBe(
      'Tool call "t1" was answered with option "allow-once" and approved: true, but no tool call has that approval pending',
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

test("a cancelled message whose entry still awaits consent shows no approval, and an answer through its part throws", async () => {
  const source = fixedSource(cancelledOf(view));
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
    <ThreadRuntimeProvider
      source={source}
      toolkit={{
        setNetTitle: {
          type: "backend",
          render: answerCard({ approved: true }, onError),
        },
      }}
    >
      <Reader read={(message) => seen.push(message)} />
      <ThreadPrimitive.Messages
        components={{ AssistantMessage: Message, UserMessage: Message }}
      />
    </ThreadRuntimeProvider>,
  );
  expect(seen.at(-1)?.content[0]).not.toHaveProperty("approval");

  await act(async () => {
    screen.getByRole("button", { name: "Answer" }).click();
  });
  expect(onError).toHaveBeenCalledWith("Tool call has no pending approval");
  expect(source.actions.respondToApproval).not.toHaveBeenCalled();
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

/**
 * Renders with a view that may stop, then gives the source `mayStopAtStop`
 * without telling its subscribers, so the runtime still holds the handler from
 * the render when Stop is pressed: the gap before it takes a new adapter.
 */
const stopAfterViewChange = async (mayStopAtStop: boolean) => {
  let current: ThreadView = { ...view, mayStop: true };
  const source: ThreadSource = {
    subscribe: () => () => {},
    getView: () => current,
    actions: actionsSpy(),
  };
  const onCanCancel = vi.fn<(canCancel: boolean) => void>();
  render(
    <ThreadRuntimeProvider source={source}>
      <Canceller read={onCanCancel} />
    </ThreadRuntimeProvider>,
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
    <ThreadRuntimeProvider source={source}>
      <Sender />
    </ThreadRuntimeProvider>,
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
    <ThreadRuntimeProvider source={source}>
      <Sender />
    </ThreadRuntimeProvider>,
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
    <ThreadRuntimeProvider source={source}>
      <Reader read={(message) => seen.push(message)} />
    </ThreadRuntimeProvider>,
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

describe("a toolkit", () => {
  const decisionView: ThreadView = {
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
      <ThreadRuntimeProvider
        source={fixedSource(decisionView)}
        toolkit={toolkit}
        onAddToolResult={onAddToolResult}
      >
        <ThreadPrimitive.Messages
          components={{ AssistantMessage: Message, UserMessage: Message }}
        />
      </ThreadRuntimeProvider>,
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
      <ThreadRuntimeProvider
        source={fixedSource(decisionView)}
        toolkit={toolkit}
      >
        <Reader read={(aui) => auis.push(aui)} />
      </ThreadRuntimeProvider>,
    );
    // Registered in an effect, so read once the provider has mounted.
    expect(auis.at(-1)?.modelContext().getModelContext().tools).toEqual({
      decide: { type: "backend" },
    });
  });
});
