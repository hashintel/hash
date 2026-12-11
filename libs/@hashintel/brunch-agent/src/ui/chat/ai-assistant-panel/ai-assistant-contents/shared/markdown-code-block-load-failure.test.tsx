// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "./markdown";
import { MarkdownCodeHighlightingContext } from "./markdown-code-block";

const loadAttempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("./code-highlighter", () => {
  loadAttempts.count += 1;
  throw new Error("chunk failed to load");
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(preloadMarkdown);
afterEach(cleanup);

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 50);
  });

test("a highlighter that fails to load is tried once and leaves code plain for the page", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const highlighted = (markdown: string, isStreaming = false) => (
    <MarkdownCodeHighlightingContext value>
      <Markdown isStreaming={isStreaming}>{markdown}</Markdown>
    </MarkdownCodeHighlightingContext>
  );

  const { container, unmount } = render(
    highlighted("```ts\nconst a = 1;\n```\n\n```py\nx = 1\n```"),
  );
  await waitFor(() => expect(consoleError).toHaveBeenCalled());
  await settle();

  const [ts, py] = container.querySelectorAll("pre > code");
  expect(ts?.textContent).toBe("const a = 1;\n");
  expect(ts?.querySelector("span")).toBeNull();
  expect(py?.textContent).toBe("x = 1\n");
  expect(py?.querySelector("span")).toBeNull();
  unmount();

  // A later reply, streaming a block that changes twice, tries no further load.
  const streamed = render(highlighted("```ts\nconst b", true));
  streamed.rerender(highlighted("```ts\nconst b = 2;", true));
  streamed.rerender(highlighted("```ts\nconst b = 2;\n```"));
  await settle();
  expect(streamed.container.querySelector("pre > code")?.textContent).toBe(
    "const b = 2;\n",
  );
  expect(streamed.container.querySelector("pre > code span")).toBeNull();

  expect(loadAttempts.count).toBe(1);
  expect(consoleError).toHaveBeenCalledTimes(1);
  expect(consoleError.mock.calls[0]?.[0]).toBe(
    "Code highlighting failed to load",
  );

  consoleError.mockRestore();
});
