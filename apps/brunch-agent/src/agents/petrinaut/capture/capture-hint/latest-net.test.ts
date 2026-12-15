import { describe, expect, test } from "vitest";

import { latestNetDefinition } from "../../../../shared/conversation/net-changes.ts";
import { latestNetIn } from "./latest-net.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const netOf = (name: string) => ({
  places: [
    { id: "p1", name, colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
});

const read = (toolCallId: string, definition: unknown) => ({
  type: "dynamic-tool",
  toolName: "getLatestNetDefinition",
  toolCallId,
  state: "output-available",
  input: {},
  output: {
    brunchBrowserResult: true,
    output: { title: "Net", definition },
    metadata: { documentRevision: { before: "revision-1" } },
  },
});

const change = (toolCallId: string, readBack?: unknown) => ({
  type: "dynamic-tool",
  toolName: "addPlace",
  toolCallId,
  state: "output-available",
  input: { name: "Tank" },
  output: {
    brunchBrowserResult: true,
    output: { applied: true },
    metadata: {
      documentRevision: { before: "revision-1", after: "revision-2" },
      ...(readBack === undefined ? {} : { readBack }),
    },
  },
});

const historyOf = (...parts: unknown[][]) =>
  ({
    messages: parts.map((messageParts, index) => ({
      id: `a${index}`,
      role: "assistant",
      purpose: "assistant",
      parts: messageParts,
    })),
  }) as unknown as FlueConversationSnapshot;

describe("latestNetIn", () => {
  test.each([
    ["no net", historyOf([{ type: "text", text: "Hello." }])],
    ["one read", historyOf([read("r1", netOf("Tank"))])],
    [
      "a later read",
      historyOf([read("r1", netOf("Tank"))], [read("r2", netOf("Pump"))]),
    ],
    [
      "a change carrying its read-back after a read",
      historyOf([read("r1", netOf("Tank"))], [change("c1", netOf("Pump"))]),
    ],
    [
      "a change without a read-back after a read",
      historyOf([read("r1", netOf("Tank"))], [change("c1")]),
    ],
    [
      "a later part in the same message",
      historyOf([read("r1", netOf("Tank")), read("r2", netOf("Pump"))]),
    ],
    [
      "a read whose output has no definition",
      historyOf([read("r1", netOf("Tank"))], [read("r2", undefined)]),
    ],
    [
      "a result that is not settled",
      historyOf(
        [read("r1", netOf("Tank"))],
        [{ ...read("r2", netOf("Pump")), state: "input-available" }],
      ),
    ],
  ])("finds the net latestNetDefinition finds: %s", (_label, history) => {
    expect(latestNetIn(history)?.net).toEqual(
      latestNetDefinition(history)?.definition,
    );
  });

  test("stops at the latest net, reading no result before it", () => {
    const earlier = read("r1", netOf("Tank"));
    Object.defineProperty(earlier, "output", {
      get: () => {
        throw new Error("An earlier result was read.");
      },
    });
    expect(
      latestNetIn(historyOf([earlier], [read("r2", netOf("Pump"))])),
    ).toEqual({ net: netOf("Pump"), complete: true });
  });

  const outline = (
    toolCallId: string,
    definition: unknown,
    revision: string,
  ) => ({
    ...read(toolCallId, definition),
    toolName: "readNetOutline",
    output: {
      brunchBrowserResult: true,
      output: { title: "Net", definition },
      metadata: { documentRevision: { before: revision } },
    },
  });

  test.each([
    [
      "a change's read-back, then an outline at the revision it made",
      historyOf(
        [change("c1", netOf("Pump"))],
        [outline("o1", netOf("Pump"), "revision-2")],
      ),
      { net: netOf("Pump"), complete: true },
    ],
    [
      "a change's read-back, then an outline at another revision",
      historyOf(
        [change("c1", netOf("Pump"))],
        [outline("o1", netOf("Tank"), "revision-3")],
      ),
      { net: netOf("Tank"), complete: false },
    ],
    [
      "outlines at two revisions after a read at one of them",
      historyOf(
        [read("r1", netOf("Pump"))],
        [outline("o1", netOf("Tank"), "revision-2")],
        [outline("o2", netOf("Pump"), "revision-1")],
      ),
      { net: netOf("Pump"), complete: false },
    ],
    [
      "an outline alone",
      historyOf([outline("o1", netOf("Tank"), "revision-1")]),
      { net: netOf("Tank"), complete: false },
    ],
  ])("passes over outline reads: %s", (_label, history, expected) => {
    expect(latestNetIn(history)).toEqual(expected);
  });
});
