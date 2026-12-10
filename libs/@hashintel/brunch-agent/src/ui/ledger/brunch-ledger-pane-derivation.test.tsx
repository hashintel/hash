/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { BrunchLedgerPane } from "./brunch-ledger-pane";

import type { LedgerHistoryMessage } from "@hashintel/brunch-agent";

const derivations = vi.hoisted(() => ({ count: 0 }));

vi.mock("@hashintel/brunch-agent", async (importOriginal) => {
  const library =
    await importOriginal<typeof import("@hashintel/brunch-agent")>();
  return {
    ...library,
    recordedNetChanges: (
      ...args: Parameters<typeof library.recordedNetChanges>
    ) => {
      derivations.count += 1;
      return library.recordedNetChanges(...args);
    },
  };
});

afterEach(cleanup);

const net = (places: { id: string; name: string }[]) => ({
  places: places.map((place) => ({ ...place, colorId: null })),
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

const history = (parts: readonly unknown[]): LedgerHistoryMessage[] => [
  {
    id: "user-1",
    role: "user",
    purpose: "user",
    parts: [{ type: "text", text: "Add a queue." }],
  },
  { id: "assistant-1", role: "assistant", purpose: "assistant", parts },
];

const settledChange = {
  type: "dynamic-tool",
  toolName: "addPlace",
  toolCallId: "add-queue",
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { applied: true, title: "addPlace" },
    metadata: {
      documentRevision: { before: "r1", after: "r2" },
      readBack: net([{ id: "queue", name: "Queue" }]),
    },
  },
};

test("a reply streaming text into history derives the recorded changes once, and again when a result settles", () => {
  const reply = "I added a queue where cases wait.".split(" ");
  const { rerender } = render(
    <BrunchLedgerPane messages={history([settledChange])} />,
  );
  const afterFirst = derivations.count;
  // Each streamed delta gives a new history array, as the conversation's observation does.
  for (const [index] of reply.entries())
    rerender(
      <BrunchLedgerPane
        messages={history([
          settledChange,
          {
            type: "text",
            text: reply.slice(0, index + 1).join(" "),
            state: "streaming",
          },
        ])}
      />,
    );
  expect(afterFirst).toBe(1);
  expect(derivations.count).toBe(1);
  rerender(
    <BrunchLedgerPane
      messages={history([
        settledChange,
        { type: "text", text: reply.join(" "), state: "done" },
        { ...settledChange, toolCallId: "add-desk" },
      ])}
    />,
  );
  expect(derivations.count).toBe(2);
});
