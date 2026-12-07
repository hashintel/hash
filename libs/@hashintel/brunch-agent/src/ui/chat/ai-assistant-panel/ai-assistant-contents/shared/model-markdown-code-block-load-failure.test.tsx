// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { ModelMarkdown } from "./model-markdown";

const loadAttempts = vi.hoisted(() => ({ count: 0 }));

vi.mock("./code-highlighter", () => ({
  createCodeHighlighter: () => {
    loadAttempts.count += 1;
    return Promise.reject(new Error("chunk failed to load"));
  },
}));

afterEach(cleanup);

test("a code block stays plain text when highlighting fails to load", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

  const { container } = render(
    <ModelMarkdown>
      {"```ts\nconst a = 1;\n```\n\n```py\nx = 1\n```"}
    </ModelMarkdown>,
  );
  await waitFor(() => expect(consoleError).toHaveBeenCalled());

  const [ts, py] = container.querySelectorAll("pre > code");
  expect(ts?.textContent).toBe("const a = 1;\n");
  expect(ts?.querySelector("span")).toBeNull();
  expect(py?.textContent).toBe("x = 1\n");
  expect(loadAttempts.count).toBe(1);

  consoleError.mockRestore();
});
