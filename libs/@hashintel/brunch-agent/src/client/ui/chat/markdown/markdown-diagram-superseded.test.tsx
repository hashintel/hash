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
  pele: undefined as { open: () => void; opened: Promise<void> } | undefined,
  type: undefined as { open: () => void; opened: Promise<void> } | undefined,
}));
const rendered = vi.hoisted(() => ({ sources: [] as string[] }));
const typeLoads = vi.hoisted(() => ({ started: 0 }));

vi.mock("pele/lazy", async (importOriginal) => {
  const actual = await importOriginal<typeof PeleLazy>();
  await gates.pele?.opened;
  return {
    ...actual,
    load: async (type: Parameters<typeof actual.load>[0]) => {
      typeLoads.started += 1;
      await gates.type?.opened;
      return actual.load(type);
    },
    render: (...args: Parameters<typeof actual.render>) => {
      const [source] = args;
      if (typeof source === "string") {
        rendered.sources.push(source);
      }
      return actual.render(...args);
    },
  };
});

// jsdom has no canvas; Pele measures text with its own metrics instead.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;

const streamSources = (sources: string[]) => {
  const [first, ...rest] = sources;
  const { container, rerender } = render(
    <Markdown isStreaming>{fence(first ?? "")}</Markdown>,
  );
  for (const source of rest) {
    rerender(<Markdown isStreaming>{fence(source)}</Markdown>);
  }
  return { container, rerender };
};

test("a source replaced while Pele loads is never drawn; only the latest is", async () => {
  gates.pele = gate();
  gates.type = gate();
  const sources = [
    "flowchart TD\n  A",
    "flowchart TD\n  A --> B",
    "flowchart TD\n  A --> B\n  B --> C",
  ];
  const { container } = streamSources(sources);

  gates.pele.open();
  gates.type.open();
  await waitFor(() =>
    expect(
      container.querySelector("[data-diagram='drawn'] > svg"),
    ).not.toBeNull(),
  );
  expect(container.textContent).toContain("C");
  expect(rendered.sources).toEqual([`${sources.at(-1)}\n`]);
});

test("a source replaced while its diagram type loads is never drawn; only the latest is", async () => {
  // Pele has loaded; the sequence diagram type hasn't.
  gates.type = gate();
  rendered.sources.length = 0;
  const sources = [
    "sequenceDiagram\n  Alice->>Bob: Hi",
    "sequenceDiagram\n  Alice->>Bob: Hi\n  Bob->>Alice: Hello",
    "sequenceDiagram\n  Alice->>Bob: Hi\n  Bob->>Alice: Hello\n  Alice->>Carol: Bye",
  ];
  // Each source's draw reaches the type load before the next replaces it,
  // so only the check after the type load can stop it.
  typeLoads.started = 0;
  const reachesTypeLoad = (count: number) =>
    waitFor(() => expect(typeLoads.started).toBe(count));
  const { container, rerender } = render(
    <Markdown isStreaming>{fence(sources[0] ?? "")}</Markdown>,
  );
  await reachesTypeLoad(1);
  rerender(<Markdown isStreaming>{fence(sources[1] ?? "")}</Markdown>);
  await reachesTypeLoad(2);
  rerender(<Markdown isStreaming>{fence(sources[2] ?? "")}</Markdown>);
  await reachesTypeLoad(3);

  gates.type.open();
  await waitFor(() =>
    expect(
      container.querySelector("[data-diagram='drawn'] > svg"),
    ).not.toBeNull(),
  );
  expect(container.textContent).toContain("Carol");
  expect(rendered.sources).toEqual([`${sources.at(-1)}\n`]);
});
