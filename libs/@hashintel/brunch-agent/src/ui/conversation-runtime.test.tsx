/** @vitest-environment jsdom */
import {
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  type ToolCallMessagePartComponent,
} from "@assistant-ui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  ConversationRuntimeProvider,
  useConversationExtras,
} from "./conversation-runtime";

import type {
  ConversationActions,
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

const fixedSource = (): ConversationSource => {
  const actions: ConversationActions = {
    send: vi.fn(),
    stop: vi.fn(),
    respondToApproval: vi.fn(),
    retrySend: vi.fn(),
    dismissNotice: vi.fn(),
  };
  return { subscribe: () => () => {}, getView: () => view, actions };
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
    { ...view, actions: source.actions },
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
