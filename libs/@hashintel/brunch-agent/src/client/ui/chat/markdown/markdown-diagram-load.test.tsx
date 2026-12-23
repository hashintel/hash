// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "../markdown";
import { MarkdownCodeHighlightingContext } from "./markdown-code-block";

import type * as PeleLazy from "pele/lazy";
import type { ReactNode } from "react";

const peleLoads = vi.hoisted(() => ({ count: 0 }));

vi.mock("pele/lazy", async (importOriginal) => {
  peleLoads.count += 1;
  return importOriginal<typeof PeleLazy>();
});

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const HighlightingOn = ({ children }: { children: ReactNode }) => (
  <MarkdownCodeHighlightingContext value>
    {children}
  </MarkdownCodeHighlightingContext>
);

test("Pele loads only once a reply has a mermaid block", async () => {
  // Highlighting on, so the code block loads the highlighter but not Pele.
  const { container, rerender } = render(
    <Markdown>
      {"# Plan\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |"}
    </Markdown>,
    { wrapper: HighlightingOn },
  );
  await waitFor(() =>
    expect(container.querySelector("pre > code span[style]")).not.toBeNull(),
  );
  expect(peleLoads.count).toBe(0);

  rerender(<Markdown>{"```mermaid\nflowchart TD\n  A --> B\n```"}</Markdown>);
  await waitFor(() =>
    expect(
      container.querySelector("[data-diagram='drawn'] > svg"),
    ).not.toBeNull(),
  );
  expect(peleLoads.count).toBe(1);
});
