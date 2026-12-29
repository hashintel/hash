/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { preloadMarkdown } from "../chat/markdown";
import { Thread } from "../chat/thread";
import { ThreadRuntimeProvider } from "../thread-runtime";
import { BrunchTranscriptHost, BrunchTranscriptPiece } from "./transcript-host";

import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type {
  ThreadSource,
  ThreadView,
  ViewMessage,
  ViewMessagePart,
  ViewUserPart,
} from "../../thread/view";
import type { WorkFold } from "../chat/thread/work";

/** Renders of a reply's work fold, by the reply's message id. */
const foldRenders = vi.hoisted(() => new Map<string, number>());

vi.mock("../chat/thread/work", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../chat/thread/work")>();
  const { useAuiState } = await import("@assistant-ui/react");
  return {
    ...actual,
    WorkFold: (props: ComponentProps<typeof WorkFold>) => {
      const messageId = useAuiState((state) => state.message.id);
      foldRenders.set(messageId, (foldRenders.get(messageId) ?? 0) + 1);
      return <actual.WorkFold {...props} />;
    },
  };
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));

// jsdom has no ResizeObserver, which the thread's viewport measures with.
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
});

afterEach(() => {
  cleanup();
  foldRenders.clear();
});

const viewCache = new WeakMap<PetrinautAiMessage, ViewMessage>();

const toViewMessage = (
  message: PetrinautAiMessage,
  isRunning: boolean,
  isLast: boolean,
): ViewMessage => {
  const status =
    isRunning && isLast
      ? ({ type: "running" } as const)
      : ({ type: "complete" } as const);
  const cached = viewCache.get(message);
  if (
    cached !== undefined &&
    (cached.role !== "assistant" || cached.status.type === status.type)
  ) {
    return cached;
  }
  const built: ViewMessage =
    message.role === "assistant"
      ? {
          id: message.id,
          role: "assistant",
          status,
          parts: message.parts as readonly ViewMessagePart[],
        }
      : message.role === "system"
        ? {
            id: message.id,
            role: "system",
            parts: message.parts.filter((part) => part.type === "text"),
          }
        : {
            id: message.id,
            role: "user",
            parts: message.parts as readonly ViewUserPart[],
          };
  viewCache.set(message, built);
  return built;
};

const viewOf = (
  messages: readonly PetrinautAiMessage[],
  isRunning: boolean,
): ThreadView => ({
  messages: messages.map((message, index) =>
    toViewMessage(message, isRunning, index === messages.length - 1),
  ),
  isRunning,
  stopPending: false,
  mayStop: isRunning,
  calls: {},
  outOfDate: false,
  notice: undefined,
});

const createTestSource = (initial: ThreadView) => {
  const listeners = new Set<() => void>();
  let current = initial;
  const source: ThreadSource = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getView: () => current,
    actions: {
      send: () => {},
      stop: () => {},
      respondToApproval: () => {},
      retrySend: () => {},
      reconnect: () => {},
      dismissNotice: () => {},
    },
  };
  return {
    source,
    publish: (next: ThreadView) => {
      if (current === next) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
};

/** The panel's shape: one list of messages feeds the source and the host's pieces. */
const Harness = ({
  messages,
  isRunning,
  renderSystemMessage,
}: {
  messages: readonly PetrinautAiMessage[];
  isRunning: boolean;
  renderSystemMessage?: (message: PetrinautAiMessage) => ReactNode;
}) => {
  const [store] = useState(() => createTestSource(viewOf(messages, isRunning)));
  useLayoutEffect(() => {
    store.publish(viewOf(messages, isRunning));
  }, [store, messages, isRunning]);
  return (
    <ThreadRuntimeProvider source={store.source}>
      <BrunchTranscriptHost
        messages={messages}
        renderSystemMessage={renderSystemMessage}
      >
        <Thread HostPiece={BrunchTranscriptPiece} />
      </BrunchTranscriptHost>
    </ThreadRuntimeProvider>
  );
};

const finished: PetrinautAiMessage[] = [
  {
    id: "u1",
    role: "user",
    parts: [{ type: "text", text: "Model the clinic" }],
  },
  {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "reasoning", text: "Counting the rooms", state: "done" },
      { type: "text", text: "Three rooms.", state: "done" },
    ],
  },
  { id: "u2", role: "user", parts: [{ type: "text", text: "And the staff?" }] },
];

const streaming = (text: string): PetrinautAiMessage => ({
  id: "a2",
  role: "assistant",
  parts: [
    { type: "reasoning", text: "Counting the staff", state: "done" },
    { type: "text", text, state: "streaming" },
  ],
});

test("a finished message's work fold doesn't render while a later reply streams", () => {
  const { rerender } = render(
    <Harness messages={[...finished, streaming("Four")]} isRunning />,
  );
  expect(screen.getByText("Three rooms.")).not.toBeNull();
  const settledBefore = foldRenders.get("a1") ?? 0;
  const streamingBefore = foldRenders.get("a2") ?? 0;
  expect(settledBefore).toBeGreaterThan(0);

  for (const text of [
    "Four nurses",
    "Four nurses and",
    "Four nurses and two",
  ]) {
    act(() => {
      rerender(<Harness messages={[...finished, streaming(text)]} isRunning />);
    });
  }

  expect(screen.getByText("Four nurses and two")).not.toBeNull();
  expect((foldRenders.get("a1") ?? 0) - settledBefore).toBe(0);
  expect(
    foldRenders.get("a2") ?? 0,
    "The streaming reply's fold rendered, so the count above is live.",
  ).toBeGreaterThan(streamingBefore);
});

test("a host without a note of its own keeps a note's text parts a line apart", () => {
  render(
    <Harness
      messages={[
        {
          id: "n1",
          role: "system",
          parts: [
            { type: "text", text: "Short interview" },
            { type: "text", text: "Ask less" },
          ],
        },
      ]}
      isRunning={false}
    />,
  );
  const text = screen.getByRole("note").lastElementChild;
  expect(text?.textContent).toBe("Short interview\nAsk less");
  expect(text?.className).toContain("pre-line");
});

test("a note follows a change of the host's renderer alone", () => {
  const note: PetrinautAiMessage[] = [
    { id: "n1", role: "system", parts: [{ type: "text", text: "Short" }] },
  ];
  const { rerender } = render(
    <Harness
      messages={note}
      isRunning={false}
      renderSystemMessage={() => <span>Drawn by the first renderer</span>}
    />,
  );
  expect(screen.getByRole("note").textContent).toBe(
    "Drawn by the first renderer",
  );
  rerender(
    <Harness
      messages={note}
      isRunning={false}
      renderSystemMessage={() => <span>Drawn by the second renderer</span>}
    />,
  );
  expect(screen.getByRole("note").textContent).toBe(
    "Drawn by the second renderer",
  );
  rerender(<Harness messages={note} isRunning={false} />);
  expect(screen.getByRole("note").textContent).toBe("Short");
});

const conversation = (
  replyState: "streaming" | "done",
): PetrinautAiMessage[] => [
  {
    id: "question",
    role: "user",
    parts: [{ type: "text", text: "What matters most?" }],
  },
  {
    id: "reply",
    role: "assistant",
    parts: [{ type: "text", text: "**bold", state: replyState }],
  },
];

const reply = (container: HTMLElement) =>
  container.querySelector('[data-answer="brunch"]');

test("a reply repairs unfinished Markdown while it streams and shows its literal text once settled", () => {
  const { container, rerender } = render(
    <Harness messages={conversation("streaming")} isRunning />,
  );

  expect(reply(container)?.querySelector("strong")?.textContent).toBe("bold");
  expect(reply(container)?.textContent).toBe("bold");

  rerender(<Harness messages={conversation("done")} isRunning={false} />);

  expect(reply(container)?.querySelector("strong")).toBeNull();
  expect(reply(container)?.textContent).toBe("**bold");
});
