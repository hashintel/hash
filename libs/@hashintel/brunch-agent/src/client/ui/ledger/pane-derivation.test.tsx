/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { foldBrunchLedgerHistory } from "./history";
import { BrunchLedgerPane, type LedgerCanvas } from "./pane";

import type { LedgerHistoryMessage } from "@hashintel/brunch-agent";
import type { SDCPN } from "@hashintel/petrinaut-core";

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

/** The canvas beside the pane, one object for every render so only history changes. */
const canvas: LedgerCanvas = {
  net: net([]) as unknown as SDCPN,
  selection: [],
  select: () => {},
};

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
    <BrunchLedgerPane
      canvas={canvas}
      history={foldBrunchLedgerHistory(history([settledChange]))}
    />,
  );
  const afterFirst = derivations.count;
  // Each streamed delta gives a new history array, as the conversation's observation does.
  for (const [index] of reply.entries())
    rerender(
      <BrunchLedgerPane
        canvas={canvas}
        history={foldBrunchLedgerHistory(
          history([
            settledChange,
            {
              type: "text",
              text: reply.slice(0, index + 1).join(" "),
              state: "streaming",
            },
          ]),
        )}
      />,
    );
  expect(afterFirst).toBe(1);
  expect(derivations.count).toBe(1);
  rerender(
    <BrunchLedgerPane
      canvas={canvas}
      history={foldBrunchLedgerHistory(
        history([
          settledChange,
          { type: "text", text: reply.join(" "), state: "done" },
          { ...settledChange, toolCallId: "add-desk" },
        ]),
      )}
    />,
  );
  expect(derivations.count).toBe(2);
});

/** A read of a net with no definition: a change after it makes the derivation throw. */
const unreadNet = {
  type: "dynamic-tool",
  toolName: "getLatestNetDefinition",
  toolCallId: "read-net",
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { title: "Net", definition: {} },
    metadata: { documentRevision: { before: "r1" } },
  },
};

test("a history whose recorded changes cannot be derived logs the failure once, and tries again when a result settles", () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const before = derivations.count;
    const { rerender } = render(
      <BrunchLedgerPane
        canvas={canvas}
        history={foldBrunchLedgerHistory(history([unreadNet, settledChange]))}
      />,
    );
    rerender(
      <BrunchLedgerPane
        canvas={canvas}
        history={foldBrunchLedgerHistory(history([unreadNet, settledChange]))}
      />,
    );
    rerender(
      <BrunchLedgerPane
        canvas={canvas}
        history={foldBrunchLedgerHistory(
          history([
            unreadNet,
            settledChange,
            { type: "text", text: "I added", state: "streaming" },
          ]),
        )}
      />,
    );
    expect(derivations.count - before).toBe(1);
    expect(consoleError).toHaveBeenCalledTimes(1);
    rerender(
      <BrunchLedgerPane
        canvas={canvas}
        history={foldBrunchLedgerHistory(
          history([
            unreadNet,
            settledChange,
            { type: "text", text: "I added a queue.", state: "done" },
            { ...settledChange, toolCallId: "add-desk" },
          ]),
        )}
      />,
    );
    expect(derivations.count - before).toBe(2);
    expect(consoleError).toHaveBeenCalledTimes(2);
  } finally {
    consoleError.mockRestore();
  }
});
