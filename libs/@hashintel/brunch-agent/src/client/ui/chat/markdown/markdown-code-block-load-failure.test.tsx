// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  createTestEditorApi,
  TestEditorApi,
} from "../../testing/create-test-editor-api";
import { Markdown, preloadMarkdown } from "../markdown";
import { MarkdownCodeHighlightingContext } from "./markdown-code-block";

const loadAttempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("./code-highlighter", () => {
  loadAttempts.count += 1;
  throw new Error("chunk failed to load");
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 50);
  });

test("a highlighter that fails to load is tried once, reported once, and leaves code plain for the page", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const api = createTestEditorApi(undefined, { capture });
  const highlighted = (markdown: string) => (
    <TestEditorApi api={api}>
      <MarkdownCodeHighlightingContext value>
        <Markdown>{markdown}</Markdown>
      </MarkdownCodeHighlightingContext>
    </TestEditorApi>
  );

  const { container } = render(
    highlighted("```ts\nconst a = 1;\n```\n\n```py\nx = 1\n```"),
  );
  await waitFor(() => expect(capture).toHaveBeenCalled());
  await settle();

  const [ts, py] = container.querySelectorAll("pre > code");
  expect(ts?.textContent).toBe("const a = 1;\n");
  expect(ts?.querySelector("span")).toBeNull();
  expect(py?.textContent).toBe("x = 1\n");
  expect(py?.querySelector("span")).toBeNull();

  expect(loadAttempts.count).toBe(1);
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.any(Error), {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "highlighter" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
});
