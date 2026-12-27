// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  createTestEditorApi,
  TestEditorApi,
} from "../../../testing/create-test-editor-api";
import { Markdown, preloadMarkdown } from "./markdown";

import type * as PeleLazy from "pele/lazy";

const drawAttempts = vi.hoisted(() => ({ count: 0 }));

// Pele and the diagram type load, but drawing fails with Pele's own fault.
vi.mock("pele/lazy", async (importOriginal) => {
  const actual = await importOriginal<typeof PeleLazy>();
  return {
    ...actual,
    render: () => {
      drawAttempts.count += 1;
      throw new TypeError("renderer crashed");
    },
  };
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

test("a diagram that fails to draw for a reason other than its source turns diagrams off for the page, reported once", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const api = createTestEditorApi(undefined, { capture });

  const { container, rerender } = render(
    <Markdown>{`${fence("flowchart TD\n  A --> B")}\n\n${fence("flowchart TD\n  C --> D")}`}</Markdown>,
    {
      wrapper: ({ children }) => (
        <TestEditorApi api={api}>{children}</TestEditorApi>
      ),
    },
  );
  await waitFor(() =>
    expect(container.querySelectorAll("[data-diagram='off']")).toHaveLength(2),
  );
  expect(container.textContent).not.toMatch(/error|failed|crashed/i);

  rerender(<Markdown>{fence("flowchart TD\n  A --> C")}</Markdown>);
  await waitFor(() =>
    expect(container.querySelector("pre > code")?.textContent).toBe(
      "flowchart TD\n  A --> C\n",
    ),
  );

  expect(drawAttempts.count).toBeGreaterThan(0);
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.any(TypeError), {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "diagrams" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
});
