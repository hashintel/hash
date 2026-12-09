import { type FlueLogger } from "@flue/runtime";
import { expect, test, vi } from "vitest";

import {
  brunchTools,
  type LedgerHistory,
  parseNetChangeInput,
} from "@hashintel/brunch-agent";

import { projectBrunchContext } from "../context-projection.ts";
import { createNetChangeTool, netChangeToolInputSchema } from "./net-change.ts";

import type { BrowserToolExecutor } from "../conversation/browser-tool-executor.ts";

const addPlace = (id: string, name: string) => [
  "addPlace",
  {
    id,
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];
const addTransition = (id: string, name: string) => [
  "addTransition",
  {
    id,
    name,
    inputArcs: [],
    outputArcs: [],
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
    targetComponentId: null,
  },
];

const accountCommit = {
  type: "dynamic-tool",
  toolName: brunchTools.ledgerCommit,
  toolCallId: "account",
  state: "output-available",
  input: {
    entries: [
      [
        "entity/create",
        {
          name: "Desk",
          kind: "location",
          origin: "stated",
          status: "confirmed",
        },
      ],
      [
        "claim/create",
        {
          text: "Clerks serve the queue at one desk.",
          entities: ["$0"],
          origin: "stated",
          status: "confirmed",
        },
      ],
    ],
  },
  output: {
    status: "recorded",
    commitId: "account",
    revision: 1,
    ids: ["e1", "c1"],
  },
};

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});

/**
 * One `net_change` call run as the agent runs it, after the account commit,
 * with the browser stubbed by `settle`.
 */
const runCall = async (
  input: unknown,
  settle: (call: Parameters<BrowserToolExecutor>[0]) => unknown,
) => {
  const data = parseNetChangeInput(input);
  const history: LedgerHistory = {
    messages: [
      { id: "user-1", role: "user", parts: [] },
      {
        id: "assistant-1",
        role: "assistant",
        parts: [
          accountCommit,
          {
            type: "dynamic-tool",
            toolName: brunchTools.netChange,
            toolCallId: "change-1",
            state: "input-available",
            input,
          },
        ],
      },
    ],
  };
  const execute = vi.fn<BrowserToolExecutor>(async (call) => ({
    output: settle(call) as never,
    metadata: {
      documentRevision: { before: "rev-a", after: "rev-b" },
      readBack: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    },
  }));
  const tool = createNetChangeTool({
    execute,
    readHistory: async () => history,
  });
  const result = await tool.run({ data, toolCallId: "change-1", log: log() });
  if (typeof result !== "object") throw new Error("Expected an envelope.");
  // What the model reads of the result, as the context projection renders it.
  const [projected] = projectBrunchContext([
    {
      id: "result",
      message: {
        role: "toolResult",
        toolCallId: "change-1",
        toolName: brunchTools.netChange,
        isError: false,
        content: [{ type: "text", text: JSON.stringify(result.output) }],
      },
    },
  ]);
  const seen =
    projected?.message.role === "toolResult"
      ? projected.message.content.flatMap((part) =>
          part.type === "text" ? [JSON.parse(part.text) as unknown] : [],
        )[0]
      : undefined;
  return { result, execute, seen };
};

const applied = { status: "applied", title: "Applied" };

test("a call whose reasons cite an unknown claim is refused with the Ledger's refusal, and nothing is sent to the browser", async () => {
  const { result, execute, seen } = await runCall(
    {
      changes: [addPlace("queue", "Queue")],
      reflections: [
        { text: "Why.", netElements: [{ id: "$m0" }], claims: ["c9"] },
      ],
    },
    () => ({ changes: [applied] }),
  );
  expect(execute).not.toHaveBeenCalled();
  expect(result).toMatchObject({ terminate: false });
  expect(seen).toEqual({
    changes: [{ status: "not-attempted" }],
    ledger: expect.objectContaining({
      status: "refused",
      applied: false,
      code: "unknown-address",
    }) as unknown,
  });
});

test("a reflection naming a change the call does not hold is refused, and nothing is sent", async () => {
  const { execute, seen } = await runCall(
    {
      changes: [addPlace("queue", "Queue")],
      reflections: [{ text: "Why.", netElements: [{ id: "$m3" }] }],
    },
    () => ({ changes: [applied] }),
  );
  expect(execute).not.toHaveBeenCalled();
  expect(seen).toMatchObject({
    ledger: {
      status: "refused",
      message: expect.stringContaining("$m3") as unknown,
    },
  });
});

test("a reflection naming a change the call does not hold is refused with unknown-address", async () => {
  const { seen } = await runCall(
    {
      changes: [addPlace("queue", "Queue")],
      reflections: [{ text: "Why.", netElements: [{ id: "$m3" }] }],
    },
    () => ({ changes: [applied] }),
  );
  expect(seen).toMatchObject({ ledger: { code: "unknown-address" } });
});

test("a clean call applies its changes, records its reasons, and the model sees each outcome and the receipt's IDs", async () => {
  const input = {
    changes: [addPlace("queue", "Queue"), addTransition("serve", "Serve")],
    reflections: [
      {
        text: "Work waits here.",
        netElements: [{ id: "$m0" }],
        claims: ["c1"],
      },
      {
        text: "A clerk serves.",
        netElements: [{ id: "$m1" }],
        entities: ["e1"],
      },
    ],
  };
  const { result, execute, seen } = await runCall(input, () => ({
    changes: [applied, applied],
  }));
  expect(execute).toHaveBeenCalledOnce();
  expect(execute.mock.calls[0]?.[0]).toMatchObject({
    toolName: brunchTools.netChange,
    toolCallId: "change-1",
  });
  expect(result.output).toMatchObject({
    brunchBrowserResult: true,
    metadata: { documentRevision: { before: "rev-a", after: "rev-b" } },
  });
  expect(seen).toMatchObject({
    output: {
      changes: [applied, applied],
      ledger: { status: "recorded", revision: 2, ids: ["r1", "r2"] },
    },
    // The latest change shows the net as it stands, so the next is not stale.
    netAfterChanges: expect.any(Object) as unknown,
  });
});

test("a call whose second change fails records only the reasons whose changes all applied, and names the rest with why", async () => {
  const { seen } = await runCall(
    {
      changes: [
        addPlace("queue", "Queue"),
        addTransition("serve", "Serve"),
        addPlace("buffer", "Buffer"),
      ],
      reflections: [
        {
          text: "Work waits here.",
          netElements: [{ id: "$m0" }],
          claims: ["c1"],
        },
        {
          text: "A clerk serves.",
          netElements: [{ id: "$m1" }],
          entities: ["e1"],
        },
        { text: "Overflow.", netElements: [{ id: "$m2" }], claims: ["c1"] },
      ],
    },
    () => ({
      changes: [
        applied,
        { status: "failed", reason: "Name taken." },
        { status: "not-attempted" },
      ],
    }),
  );
  expect(seen).toMatchObject({
    output: {
      ledger: {
        status: "recorded",
        ids: ["r1"],
        notRecorded: [
          { reflection: 1, reason: "$m1 failed: Name taken." },
          { reflection: 2, reason: "$m2 was not attempted." },
        ],
      },
    },
  });
});

test("a call the person denies records nothing and passes the denial on", async () => {
  const { seen } = await runCall(
    {
      changes: [["removePlace", { placeId: "queue", targetComponentId: null }]],
      reflections: [
        { text: "Gone.", netElements: [{ id: "$m0" }], claims: ["c1"] },
      ],
    },
    () => ({ applied: false, reason: "Denied." }),
  );
  expect(seen).toMatchObject({ output: { applied: false, reason: "Denied." } });
});

test("a call without reasons leaves the Ledger alone", async () => {
  const { seen } = await runCall(
    { changes: [addPlace("queue", "Queue")] },
    () => ({
      changes: [applied],
    }),
  );
  expect(seen).toMatchObject({ output: { changes: [applied] } });
  expect(JSON.stringify(seen)).not.toContain('"ledger"');
});

test("a change its own tool's schema refuses refuses the whole call, with the path into changes", () => {
  const validated = netChangeToolInputSchema["~standard"].validate({
    changes: [addPlace("queue", "Queue"), addPlace("lower", "lower")],
  });
  expect(validated).toMatchObject({
    issues: [
      {
        path: ["changes", 1, 1, "name"],
        message: expect.stringContaining("addPlace") as unknown,
      },
    ],
  });
});
