// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "../markdown";

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

/** 25 characters that Pele's own limits let draw as 2.8 MB of SVG. */
const blowUp = 'packet-beta\n0-999999: "x"';

/** A large diagram a reply might hold: 30 nodes, with a decision every five. */
const largeFlowchart = [
  "flowchart TD",
  ...Array.from({ length: 30 }, (_, i) =>
    i % 5 === 4
      ? `  N${i}{"Step ${i} passed?"}\n  N${i} -->|yes| N${i + 1}\n  N${i} -->|no| N${Math.max(0, i - 3)}`
      : `  N${i}["Step ${i}: handle the order"] --> N${i + 1}`,
  ),
  '  N30(["Done"])',
].join("\n");

/** Every one of 30 nodes points at every one: 900 edges from 400 characters. */
const denseFlowchart = (() => {
  const nodes = Array.from({ length: 30 }, (_, i) => `N${i}`).join(" & ");
  return `flowchart TD\n  ${nodes} --> ${nodes}`;
})();

test.each([
  ["output", blowUp, /Diagram output is longer than the limit/],
  ["edge", denseFlowchart, /Edge limit exceeded/],
])(
  "a diagram over the %s cap never draws, and shows Pele's limit message once settled",
  async (_cap, source, message) => {
    const { container, rerender } = render(
      <Markdown isStreaming>{fence(source)}</Markdown>,
    );
    await waitFor(() =>
      expect(
        container.querySelector("[data-diagram='pending']"),
      ).not.toBeNull(),
    );
    // Give the draw time to finish; while streaming, no error shows.
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    expect(container.querySelector("[data-diagram='failed']")).toBeNull();

    rerender(<Markdown>{fence(source)}</Markdown>);
    await waitFor(() =>
      expect(container.querySelector("[data-diagram='failed']")).not.toBeNull(),
    );
    expect(container.textContent).toMatch(message);
    expect(container.querySelector("svg")).toBeNull();
  },
);

test("a large diagram a reply might hold still draws", async () => {
  const { container } = render(<Markdown>{fence(largeFlowchart)}</Markdown>);
  await waitFor(() =>
    expect(
      container.querySelector("[data-diagram='drawn'] > svg"),
    ).not.toBeNull(),
  );
  expect(container.textContent).toContain("Step 29 passed?");
});
