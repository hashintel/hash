/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { ConversationRuntimeProvider } from "../../conversation-runtime";
import { Thread } from "../thread";

import type {
  ConversationSource,
  ConversationView,
} from "../../../client/conversation/conversation-view";

// Installed before `react-dom` loads, so React reports each commit to it.
const renders = await vi.hoisted(async () =>
  (await import("../testing/render-counter")).installRenderCounter(),
);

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

afterEach(cleanup);

const answered: ConversationView = {
  messages: [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Go" }] },
    {
      id: "a1",
      role: "assistant",
      status: { type: "complete" },
      parts: [{ type: "text", text: "Done.", state: "done" }],
    },
  ],
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls: {},
  outOfDate: false,
  notice: undefined,
};

test("going out of date and back draws no finished message again", () => {
  let current = answered;
  const listeners = new Set<() => void>();
  const source: ConversationSource = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getView: () => current,
    actions: {
      send: vi.fn(),
      stop: vi.fn(),
      respondToApproval: vi.fn(),
      retrySend: vi.fn(),
      dismissNotice: vi.fn(),
    },
  };
  const setView = (next: ConversationView) =>
    act(() => {
      current = next;
      for (const listener of listeners) listener();
    });
  const components = [
    "UserMessage",
    "AssistantMessage",
    "AnswerText",
    "ModelMarkdown",
  ];
  renders.watch(components, ["u1", "a1"]);
  render(
    <ConversationRuntimeProvider source={source}>
      <Thread />
    </ConversationRuntimeProvider>,
  );
  expect(renders.rendersOf("UserMessage", "u1")).toBeGreaterThan(0);
  expect(renders.rendersOf("AnswerText", "a1")).toBeGreaterThan(0);

  renders.reset();
  setView({ ...answered, outOfDate: true });
  expect(screen.getByRole("status")).not.toBeNull();
  setView(answered);
  expect(screen.queryByRole("status")).toBeNull();
  for (const [component, id] of [
    ["UserMessage", "u1"],
    ["AssistantMessage", "a1"],
    ["AnswerText", "a1"],
    ["ModelMarkdown", "a1"],
  ] as const) {
    expect(renders.rendersOf(component, id), `${component} of ${id}`).toBe(0);
  }
});
