/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { source } from "../../../thread/testing/source";
import { ThreadRuntimeProvider } from "../../thread-runtime";
import { Thread } from "../thread";

import type { ThreadView } from "../../../thread/view";

// Installed before `react-dom` loads, so React reports each commit to it.
const renders = await vi.hoisted(async () =>
  (await import("../../testing/render-counter")).installRenderCounter(),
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

const answered: ThreadView = {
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
  const settable = source(answered);
  const setView = (next: ThreadView) => act(() => settable.set(next));
  const components = [
    "UserMessage",
    "AssistantMessage",
    "AnswerText",
    "Markdown",
  ];
  renders.watch(components, ["u1", "a1"]);
  render(
    <ThreadRuntimeProvider source={settable}>
      <Thread />
    </ThreadRuntimeProvider>,
  );
  expect(renders.rendersOf("UserMessage", "u1")).toBeGreaterThan(0);
  expect(renders.rendersOf("AnswerText", "a1")).toBeGreaterThan(0);

  renders.reset();
  setView({ ...answered, outOfDate: "reconnecting" });
  expect(screen.getByRole("status")).not.toBeNull();
  setView(answered);
  expect(screen.queryByRole("status")).toBeNull();
  for (const [component, id] of [
    ["UserMessage", "u1"],
    ["AssistantMessage", "a1"],
    ["AnswerText", "a1"],
    ["Markdown", "a1"],
  ] as const) {
    expect(renders.rendersOf(component, id), `${component} of ${id}`).toBe(0);
  }
});

test("says it is reconnecting while it reconnects, that it can no longer follow the conversation once that failed, and nothing once current", () => {
  const settable = source(answered);
  const setView = (next: ThreadView) => act(() => settable.set(next));
  render(
    <ThreadRuntimeProvider source={settable}>
      <Thread />
    </ThreadRuntimeProvider>,
  );
  const shown = () => screen.queryByRole("status")?.textContent;

  setView({ ...answered, outOfDate: "reconnecting" });
  expect(shown()).toBe("Reconnecting. Showing the last messages received.");
  setView({ ...answered, outOfDate: "failed" });
  expect(shown()).toBe(
    "Brunch can no longer follow this conversation. Showing the last messages received.",
  );
  setView(answered);
  expect(shown()).toBeUndefined();
});
