// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { Markdown, preloadMarkdown } from "../markdown";

import type * as PeleLazy from "pele/lazy";

const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
};

const gates = vi.hoisted(() => ({
  failing: undefined as { open: () => void; opened: Promise<void> } | undefined,
  loading: undefined as { open: () => void; opened: Promise<void> } | undefined,
}));
const typeLoads = vi.hoisted(() => ({ started: 0 }));

// The sequence diagram type loads; every other type's load fails.
vi.mock("pele/lazy", async (importOriginal) => {
  const actual = await importOriginal<typeof PeleLazy>();
  return {
    ...actual,
    load: async (type: Parameters<typeof actual.load>[0]) => {
      typeLoads.started += 1;
      if (typeof type === "string" && type.includes("sequence")) {
        await gates.loading?.opened;
        return actual.load(type);
      }
      await gates.failing?.opened;
      throw new Error("chunk failed to load");
    },
  };
});

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

test("a diagram whose type loads after another type's load failed draws as code", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  gates.failing = gate();
  gates.loading = gate();

  const { container } = render(
    <Markdown>
      {`${fence("flowchart TD\n  A --> B")}\n\n${fence(
        "sequenceDiagram\n  Alice->>Bob: Hi",
      )}`}
    </Markdown>,
  );
  await waitFor(() => expect(typeLoads.started).toBe(2));

  gates.failing.open();
  await waitFor(() =>
    expect(container.querySelectorAll("[data-diagram='off']")).toHaveLength(1),
  );

  gates.loading.open();
  await waitFor(() =>
    expect(container.querySelectorAll("[data-diagram='off']")).toHaveLength(2),
  );
  expect(container.querySelector("svg")).toBeNull();
  expect(consoleError).toHaveBeenCalledOnce();

  consoleError.mockRestore();
});
