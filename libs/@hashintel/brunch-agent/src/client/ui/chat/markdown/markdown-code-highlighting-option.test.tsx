// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "../markdown";
import { MarkdownCodeHighlightingContext } from "./markdown-code-block";

import type * as CodeHighlighter from "./code-highlighter";

const highlighterLoads = vi.hoisted(() => ({ count: 0 }));

vi.mock("./code-highlighter", async (importOriginal) => {
  highlighterLoads.count += 1;
  return importOriginal<typeof CodeHighlighter>();
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const markdown = "```ts\nconst a = 1;\n```";

// In order: the first test needs the highlighter never to have loaded.
test("with highlighting off, code draws plain and the highlighter never loads", async () => {
  const { container } = render(<Markdown>{markdown}</Markdown>);
  // Give a load the chance to start and land.
  await new Promise((resolve) => {
    setTimeout(resolve, 50);
  });

  const code = container.querySelector("pre > code");
  expect(code?.textContent).toBe("const a = 1;\n");
  expect(code?.querySelector("span")).toBeNull();
  expect(highlighterLoads.count).toBe(0);
});

test("with highlighting on, code is highlighted", async () => {
  const { container } = render(
    <MarkdownCodeHighlightingContext value>
      <Markdown>{markdown}</Markdown>
    </MarkdownCodeHighlightingContext>,
  );

  await waitFor(() =>
    expect(container.querySelector("pre > code span[style]")).not.toBeNull(),
  );
  expect(highlighterLoads.count).toBe(1);
});
