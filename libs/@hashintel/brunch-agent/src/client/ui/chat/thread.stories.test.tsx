/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  composerField,
  replaceComposerText,
} from "../../../testing/composer-field";
import { source } from "../../thread/testing/source";
import { SaveApprovalFlow, StreamedReplyAndStop } from "./thread.stories";

import type { ThreadView } from "../../thread/view";

// Aesop's actions log to its workbench, which a test doesn't mount.
vi.mock("@lunelson/aesop", () => ({ action: () => () => {} }));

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
  vi.useRealTimers();
});

const advance = (milliseconds: number) =>
  act(() => {
    vi.advanceTimersByTime(milliseconds);
  });
const button = (name: string) => screen.queryByRole("button", { name });

test("Allow on the save card gives way to the pending row, then the saved net", async () => {
  vi.useFakeTimers();
  render(<SaveApprovalFlow />);
  const card = () =>
    screen.queryByRole("region", { name: "Approve saving the net" });
  const row = () => document.querySelector("[data-tool-status]");
  expect(card()?.textContent).toContain("Save ‘Bakery’?");
  expect(button("Deny")).not.toBeNull();
  expect(row()).toBeNull();

  await act(async () => {
    button("Allow")?.click();
  });
  expect(card()).toBeNull();
  expect(row()?.getAttribute("data-tool-status")).toBe("pending");

  advance(300);
  expect(row()?.getAttribute("data-tool-status")).toBe("pending");
  advance(300);
  expect(row()?.getAttribute("data-tool-status")).toBe("ok");
  expect(row()?.closest("button")?.textContent).toContain("Saved the net");
});

test("a sent prompt streams a reply until a late Stop ends it", async () => {
  vi.useFakeTimers();
  render(<StreamedReplyAndStop />);
  const transcript = () => screen.getByTestId("ai-transcript").textContent;
  await replaceComposerText(composerField(), "Model the waiting room.");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  });
  expect(transcript()).toContain("Model the waiting room.");

  advance(3500);
  expect(transcript()).toContain("Here is the clinic");
  fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
  expect(button("Stop AI response")?.dataset.pending).toBe("true");

  advance(2000);
  expect(transcript()).toContain("Response stopped");
  expect(transcript()).not.toContain("Shall I add urgent patients next?");
  expect(button("Send message")).not.toBeNull();
});

test("two failures with the same words each publish, and the second stays", () => {
  const view: ThreadView = {
    messages: [],
    isRunning: false,
    stopPending: false,
    mayStop: false,
    calls: {},
    outOfDate: false,
    notice: undefined,
  };
  const notices = source(view);
  const listener = vi.fn();
  notices.subscribe(listener);
  const second = { message: "oops" };
  notices.set({ ...view, notice: { message: "oops" } });
  notices.set({ ...view, notice: second });
  expect(listener).toHaveBeenCalledTimes(2);
  expect(notices.getView().notice).toBe(second);
});
