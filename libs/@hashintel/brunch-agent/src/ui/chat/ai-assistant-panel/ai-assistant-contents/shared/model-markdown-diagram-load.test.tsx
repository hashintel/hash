// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { ModelMarkdown } from "./model-markdown";

import type * as PeleLazy from "pele/lazy";

const peleLoads = vi.hoisted(() => ({ count: 0 }));

vi.mock("pele/lazy", async (importOriginal) => {
  peleLoads.count += 1;
  return importOriginal<typeof PeleLazy>();
});

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

afterEach(cleanup);

test("Pele loads only once a reply has a mermaid block", async () => {
  const { container, rerender } = render(
    <ModelMarkdown>
      {"# Plan\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |"}
    </ModelMarkdown>,
  );
  await waitFor(() =>
    expect(container.querySelector("pre > code span[style]")).not.toBeNull(),
  );
  expect(peleLoads.count).toBe(0);

  rerender(
    <ModelMarkdown>{"```mermaid\nflowchart TD\n  A --> B\n```"}</ModelMarkdown>,
  );
  await waitFor(() =>
    expect(
      container.querySelector("[data-diagram='drawn'] > svg"),
    ).not.toBeNull(),
  );
  expect(peleLoads.count).toBe(1);
});
