// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { Markdown } from "./markdown";
import { markdownPlainTextStyle } from "./markdown-style";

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

test("a Markdown renderer that fails to load is tried once and leaves every reply plain for the page", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const reply = "A **bold** step.\n\n- one\n- two";
  const reasoning = "**Planning**\n\nThinking it through.";

  const { container, unmount } = render(
    <>
      <Markdown isStreaming>{reply}</Markdown>
      <Markdown isStreaming>{reasoning}</Markdown>
    </>,
  );
  await waitFor(() => expect(consoleError).toHaveBeenCalled());
  await settle();

  const blocks = [...container.children];
  expect(blocks.map((block) => block.className)).toEqual([
    markdownPlainTextStyle,
    markdownPlainTextStyle,
  ]);
  expect(blocks.map((block) => block.textContent)).toEqual([reply, reasoning]);
  expect(container.querySelector("strong, li")).toBeNull();
  unmount();

  // A later reply tries no further load and stays plain.
  const later = render(<Markdown>{"Another **reply**"}</Markdown>);
  await settle();
  expect(later.container.textContent).toBe("Another **reply**");
  expect(later.container.querySelector("strong")).toBeNull();

  expect(loadAttempts.count).toBe(1);
  expect(consoleError).toHaveBeenCalledTimes(1);
  expect(consoleError.mock.calls[0]?.[0]).toBe(
    "The Markdown renderer failed to load",
  );

  consoleError.mockRestore();
});
