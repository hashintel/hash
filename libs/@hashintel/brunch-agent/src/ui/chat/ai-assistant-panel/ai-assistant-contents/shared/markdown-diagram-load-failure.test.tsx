// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  createTestEditorApi,
  TestEditorApi,
} from "../../../testing/create-test-editor-api";
import { Markdown, preloadMarkdown } from "./markdown";

const loadAttempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("pele/lazy", () => {
  loadAttempts.count += 1;
  throw new Error("chunk failed to load");
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 50);
  });

test("a renderer that fails to load is tried once, reported once, and leaves diagrams as plain code for the page", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const api = createTestEditorApi(undefined, { capture });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <TestEditorApi api={api}>{children}</TestEditorApi>
  );
  const first = "flowchart TD\n  A --> B";
  const second = "sequenceDiagram\n  Alice->>Bob: Hi";

  const { container, unmount } = render(
    <Markdown>{`${fence(first)}\n\n${fence(second)}`}</Markdown>,
    { wrapper },
  );
  await waitFor(() =>
    expect(container.querySelectorAll("[data-diagram='off']")).toHaveLength(2),
  );

  const codes = [...container.querySelectorAll("pre > code")];
  expect(codes.map((code) => code.textContent)).toEqual([
    `${first}\n`,
    `${second}\n`,
  ]);
  expect(container.querySelector("svg")).toBeNull();
  expect(container.textContent).not.toMatch(/error|failed|Drawing diagram/i);
  unmount();

  // A later reply, streaming a diagram that changes twice, tries no further load.
  const streamed = render(
    <Markdown isStreaming>{fence("flowchart TD")}</Markdown>,
    { wrapper },
  );
  streamed.rerender(
    <Markdown isStreaming>{fence("flowchart TD\n  A --> B")}</Markdown>,
  );
  streamed.rerender(<Markdown>{fence("flowchart TD\n  A --> C")}</Markdown>);
  await settle();
  expect(streamed.container.querySelector("pre > code")?.textContent).toBe(
    "flowchart TD\n  A --> C\n",
  );
  expect(streamed.container.textContent).not.toMatch(/error|failed/i);

  expect(loadAttempts.count).toBe(1);
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.any(Error), {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "diagrams" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
});
