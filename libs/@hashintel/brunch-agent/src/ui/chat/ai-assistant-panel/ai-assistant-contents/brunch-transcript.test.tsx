/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { ConversationRuntimeProvider } from "../../../conversation-runtime";
import { Thread } from "../../thread";
import {
  conversationViewOf,
  createConversationSourceStore,
  type BridgeViewInputs,
} from "../use-panel-conversation/conversation-source";
import {
  BrunchTranscriptHost,
  BrunchTranscriptPiece,
} from "./brunch-transcript";

import type { PetrinautAiMessage } from "../types";
import type { BrunchWorkStatus } from "./brunch-transcript/brunch-work-fold";

/** Renders of the Activity fold, by its status. */
const foldRenders = vi.hoisted(() => new Map<string, number>());

vi.mock("./brunch-transcript/brunch-work-fold", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("./brunch-transcript/brunch-work-fold")
    >();
  return {
    ...actual,
    BrunchWorkFold: (props: {
      status: BrunchWorkStatus;
      preserveOpen?: boolean;
      children: ReactNode;
    }) => {
      foldRenders.set(props.status, (foldRenders.get(props.status) ?? 0) + 1);
      return <actual.BrunchWorkFold {...props} />;
    },
  };
});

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

const noInteractiveTools = [] as const;
const noHiddenTools: ReadonlySet<string> = new Set();
const noHandlers = {};

const inputsOf = (
  messages: readonly PetrinautAiMessage[],
  isRunning: boolean,
): BridgeViewInputs => ({
  messages,
  isRunning,
  stoppedMessageId: null,
  noReplyMessageId: null,
  failedMessageId: null,
  sendingMessageId: null,
  unconfirmedMessageId: null,
  stopPending: false,
  calls: {
    isBrowserTool: () => false,
    waiting: new Set(),
    deliveredHere: () => false,
    approvals: undefined,
  },
  outOfDate: false,
  notice: undefined,
});

/** The panel's shape: one list of messages feeds the bridge and the host's pieces. */
const Harness = ({
  messages,
  isRunning,
  renderSystemMessage,
}: {
  messages: readonly PetrinautAiMessage[];
  isRunning: boolean;
  renderSystemMessage?: (message: PetrinautAiMessage) => ReactNode;
}) => {
  // The source takes its view while this renders, as the panel's bridge does.
  "use no memo";
  const [store] = useState(() =>
    createConversationSourceStore(
      () => ({
        isRunning: () => isRunning,
        refuseBusySend: () => {},
        submitTypedText: () => {},
        stop: () => {},
        resolveApproval: () => {},
        retrySend: () => {},
        dismissNotice: () => {},
      }),
      conversationViewOf(inputsOf(messages, isRunning)),
    ),
  );
  store.update(conversationViewOf(inputsOf(messages, isRunning)));
  useLayoutEffect(() => store.publish());
  return (
    <ConversationRuntimeProvider source={store.source}>
      <BrunchTranscriptHost
        messages={messages}
        interactiveTools={noInteractiveTools}
        hiddenToolNames={noHiddenTools}
        renderSystemMessage={renderSystemMessage}
        handlers={noHandlers}
      >
        <Thread HostPiece={BrunchTranscriptPiece} />
      </BrunchTranscriptHost>
    </ConversationRuntimeProvider>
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

test("a finished message's host-drawn fold doesn't render while a later reply streams", () => {
  const { rerender } = render(
    <Harness messages={[...finished, streaming("Four")]} isRunning />,
  );
  expect(screen.getByText("Three rooms.")).not.toBeNull();
  const settledBefore = foldRenders.get("settled") ?? 0;
  const streamingBefore = foldRenders.get("streaming") ?? 0;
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
  expect((foldRenders.get("settled") ?? 0) - settledBefore).toBe(0);
  expect(
    foldRenders.get("streaming") ?? 0,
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
