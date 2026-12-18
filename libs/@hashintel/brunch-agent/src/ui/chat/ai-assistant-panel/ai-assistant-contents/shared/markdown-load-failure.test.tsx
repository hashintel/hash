// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import {
  createTestEditorApi,
  TestEditorApi,
} from "../../../testing/create-test-editor-api";
import { markdownPlainTextStyle } from "../../../thread/markdown-style";
import { Markdown } from "./markdown";

const loadAttempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("streamdown", () => {
  loadAttempts.count += 1;
  throw new Error("chunk failed to load");
});

afterEach(cleanup);

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 50);
  });

test("a Markdown renderer that fails to load is tried once, reported once, and leaves every reply plain for the page", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const api = createTestEditorApi(undefined, { capture });
  const reply = "A **bold** step.\n\n- one\n- two";
  const reasoning = "**Planning**\n\nThinking it through.";

  const { container, unmount } = render(
    <>
      <Markdown isStreaming>{reply}</Markdown>
      <Markdown isStreaming>{reasoning}</Markdown>
    </>,
    {
      wrapper: ({ children }) => (
        <TestEditorApi api={api}>{children}</TestEditorApi>
      ),
    },
  );
  await waitFor(() => expect(capture).toHaveBeenCalled());
  await settle();

  const blocks = [...container.children];
  expect(blocks.map((block) => block.className)).toEqual([
    markdownPlainTextStyle,
    markdownPlainTextStyle,
  ]);
  expect(blocks.map((block) => block.textContent)).toEqual([reply, reasoning]);
  expect(container.querySelector("strong, li")).toBeNull();
  unmount();

  // A later reply, streaming text that changes, tries no further load.
  const later = render(<Markdown isStreaming>{"Another"}</Markdown>, {
    wrapper: ({ children }) => (
      <TestEditorApi api={api}>{children}</TestEditorApi>
    ),
  });
  later.rerender(<Markdown isStreaming>{"Another **re"}</Markdown>);
  later.rerender(<Markdown>{"Another **reply**"}</Markdown>);
  await settle();
  expect(later.container.textContent).toBe("Another **reply**");
  expect(later.container.querySelector("strong")).toBeNull();

  expect(loadAttempts.count).toBe(1);
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.any(Error), {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "streamdown" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
});
