// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "./markdown";

import type * as PeleLazy from "pele/lazy";

const drawAttempts = vi.hoisted(() => ({ count: 0 }));

// Pele loads, but loading a diagram type's own code fails.
vi.mock("pele/lazy", async (importOriginal) => {
  const actual = await importOriginal<typeof PeleLazy>();
  return {
    ...actual,
    renderAsync: () => {
      drawAttempts.count += 1;
      return Promise.reject(new Error("chunk failed to load"));
    },
  };
});

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(preloadMarkdown);
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

test("a diagram type that fails to load turns diagrams off for the page", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  const { container, rerender } = render(
    <Markdown>{fence("flowchart TD\n  A --> B")}</Markdown>,
  );
  await waitFor(() =>
    expect(container.querySelector("[data-diagram='off']")).not.toBeNull(),
  );
  expect(container.textContent).not.toMatch(/error|failed/i);

  rerender(<Markdown>{fence("flowchart TD\n  A --> C")}</Markdown>);
  await waitFor(() =>
    expect(container.querySelector("pre > code")?.textContent).toBe(
      "flowchart TD\n  A --> C\n",
    ),
  );
  expect(container.querySelector("[data-diagram='off']")).not.toBeNull();

  expect(drawAttempts.count).toBe(1);
  expect(consoleError).toHaveBeenCalledTimes(1);

  consoleError.mockRestore();
});
