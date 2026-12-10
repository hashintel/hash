import * as v from "valibot";
import { describe, expect, test, vi } from "vitest";

import {
  addressNamesElement,
  brunchTools,
  foldCommits,
  ledgerAppendOutputSchema,
  ledgerAppendSchema,
  netElementLookupOf,
  type NetStructure,
} from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import { createBrunchContextProjection } from "../../shared/context-projection.ts";
import { latestNetDefinition } from "../../shared/conversation/net-changes.ts";
import { shortElementIdsIn } from "../../shared/conversation/short-element-ids.ts";
import {
  createLedgerCommitTool,
  droppedKindsNote,
  ledgerCommitInputSchemaWith,
  unmatchedAddressesNote,
} from "./ledger-tools.ts";
import { queryBasis } from "./query-basis.ts";

import type { FlueLogger, ToolStep } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";

const net = {
  places: [{ id: queue, name: "Queue", colorId: null, dynamicsEnabled: false }],
  transitions: [
    {
      id: serve,
      name: "Serve",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
};

type Address = { id: string; kind?: string };

/** A conversation that read the net, then committed a reflection on its elements. */
const conversationCommitting = (addresses: readonly Address[]) => {
  const commitPart: Record<string, unknown> = {
    type: "dynamic-tool",
    toolCallId: "commit-1",
    toolName: brunchTools.ledgerCommit,
    state: "input-available",
    input: {
      entries: [
        [
          "reflection/create",
          {
            text: "Customers wait in the queue until a clerk serves them.",
            netElements: addresses,
          },
        ],
      ],
      endTurn: true,
    },
  };
  const snapshot = {
    messages: [
      {
        id: "turn-1",
        role: "user",
        purpose: "user",
        parts: [
          { type: "text", text: "Customers queue, then a clerk serves them." },
        ],
      },
      {
        id: "response-1",
        role: "assistant",
        purpose: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "read-1",
            toolName: "readNetStructure",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: { title: "Bank", definition: net },
              metadata: { documentRevision: { before: "r1" } },
            },
          },
          { type: "text", text: "The queue feeds the clerk." },
          commitPart,
        ],
      },
    ],
  } as unknown as FlueConversationSnapshot;
  return { snapshot, commitPart };
};

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});

const step: ToolStep = { do: async (_name, fn) => await fn() };

/** Runs the website agent's commit tool on the call as written, and records its receipt. */
const commit = async (addresses: readonly Address[]) => {
  const { snapshot, commitPart } = conversationCommitting(addresses);
  const tool = createLedgerCommitTool(
    async () => snapshot,
    ledgerAppendSchema,
    {
      shortElementIdsOf: shortElementIdsIn,
    },
  );
  const validated = await tool.input["~standard"].validate(commitPart.input);
  if (validated.issues) throw new Error(JSON.stringify(validated.issues));
  const result = await tool.run({
    data: validated.value,
    toolCallId: "commit-1",
    log: log(),
    step,
  });
  const receipt = v.parse(
    ledgerAppendOutputSchema,
    typeof result === "object" && "output" in result
      ? result.output
      : undefined,
  );
  commitPart.state = "output-available";
  commitPart.output = receipt;
  return { snapshot, receipt };
};

const foldedAddresses = (snapshot: FlueConversationSnapshot) =>
  foldCommits(snapshot).state.reflections.flatMap(
    (reflection) => reflection.netElements ?? [],
  );

describe("a commit naming net elements by short ID", () => {
  test("folds to stored IDs, with the receipt carrying what they resolved to and the model's view of it not", async () => {
    const { snapshot, receipt } = await commit([
      { id: "804f" },
      { id: "622c" },
    ]);
    expect(receipt).toMatchObject({
      status: "recorded",
      resolvedElementIds: { "804f": queue, "622c": serve },
    });
    expect(foldedAddresses(snapshot)).toEqual([{ id: queue }, { id: serve }]);

    const [shown] = createBrunchContextProjection()([
      {
        id: "result",
        message: {
          role: "toolResult",
          toolCallId: "commit-1",
          toolName: brunchTools.ledgerCommit,
          isError: false,
          content: [{ type: "text", text: JSON.stringify(receipt) }],
        },
      },
    ]);
    expect(JSON.stringify(shown)).not.toContain("resolvedElementIds");
    expect(JSON.stringify(shown)).toContain('\\"commitId\\":\\"commit-1\\"');
  });

  test("still folds when its addresses are full IDs or carry a kind", async () => {
    const full = await commit([
      { id: queue },
      { id: "622c", kind: "transition" },
    ]);
    expect(full.receipt).toMatchObject({
      resolvedElementIds: { "622c": serve },
    });
    expect(foldedAddresses(full.snapshot)).toEqual([
      { id: queue },
      { id: serve },
    ]);
    const none = await commit([{ id: queue }]);
    expect(none.receipt).not.toHaveProperty("resolvedElementIds");
    expect(foldedAddresses(none.snapshot)).toEqual([{ id: queue }]);
  });

  test("is found by the element in query_basis and in the Ledger pane's lookup", async () => {
    const { snapshot } = await commit([{ id: "804f" }]);
    const basis = queryBasis({
      snapshot,
      browser: {
        binding: { conversationId: "conversation", documentId: "document" },
      },
      query: { kind: "place", id: queue },
    });
    expect(basis.disposition).toBe("basis-declared");

    const lookup = netElementLookupOf(net as unknown as NetStructure);
    const [address] = foldedAddresses(snapshot);
    expect(address).toBeDefined();
    expect(
      address !== undefined &&
        addressNamesElement(lookup, address, { kind: "place", id: queue }),
    ).toBe(true);
  });
});

describe("ledger_commit's model-facing schema for short element IDs", () => {
  test("differs from the unchanged one only in the address ID's description", () => {
    const shown = (shortElementIds: boolean) =>
      JSON.stringify(
        ledgerCommitInputSchemaWith({
          appendSchema: ledgerAppendSchema,
          shortElementIds,
        })["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
      );
    const before =
      "The ID you gave the element when you created it, or for an element you did not create the ID from an inspection; never a display name or Ledger entity ID.";
    const after =
      "The element's short ID, as results show it, or for one created in this step the ID you gave it; never a display name or Ledger entity ID.";
    expect(shown(false)).toContain(before);
    expect(shown(true)).not.toContain(before);
    expect(shown(true)).toBe(shown(false).replaceAll(before, after));
  });
});

describe("a commit's receipt on addresses that name nothing", () => {
  const buffer = toPetrinautId("buffer");
  const read = (definition: unknown, toolCallId = "read-1") => ({
    type: "dynamic-tool",
    toolCallId,
    toolName: "readNetStructure",
    state: "output-available",
    input: {},
    output: {
      brunchBrowserResult: true,
      output: { title: "Bank", definition },
      metadata: { documentRevision: { before: "r1" } },
    },
  });
  const withBuffer = {
    ...net,
    places: [
      ...net.places,
      { id: buffer, name: "Buffer", colorId: null, dynamicsEnabled: false },
    ],
  };

  /** Runs the website agent's commit tool after `parts`, with the latest net view as the Petrinaut agent reads it. */
  const commitAfter = async (
    addresses: readonly Address[],
    parts: readonly unknown[] = [read(withBuffer)],
  ) => {
    const commitPart: Record<string, unknown> = {
      type: "dynamic-tool",
      toolCallId: "commit-1",
      toolName: brunchTools.ledgerCommit,
      state: "input-available",
      input: {
        entries: [
          [
            "reflection/create",
            {
              text: "Customers wait in the queue until a clerk serves them.",
              netElements: addresses,
            },
          ],
        ],
        endTurn: true,
      },
    };
    const snapshot = {
      messages: [
        {
          id: "turn-1",
          role: "user",
          purpose: "user",
          parts: [{ type: "text", text: "Customers queue." }],
        },
        {
          id: "response-1",
          role: "assistant",
          purpose: "assistant",
          parts: [...parts, { type: "text", text: "Noted." }, commitPart],
        },
      ],
    } as unknown as FlueConversationSnapshot;
    const tool = createLedgerCommitTool(
      async () => snapshot,
      ledgerAppendSchema,
      {
        shortElementIdsOf: shortElementIdsIn,
        latestNetOf: (history) => latestNetDefinition(history)?.definition,
      },
    );
    const validated = await tool.input["~standard"].validate(commitPart.input);
    if (validated.issues) throw new Error(JSON.stringify(validated.issues));
    const result = await tool.run({
      data: validated.value,
      toolCallId: "commit-1",
      log: log(),
      step,
    });
    const receipt = v.parse(
      ledgerAppendOutputSchema,
      typeof result === "object" && "output" in result
        ? result.output
        : undefined,
    );
    expect(receipt.status).toBe("recorded");
    commitPart.state = "output-available";
    commitPart.output = receipt;
    return { snapshot, receipt };
  };

  const noteOn = async (
    addresses: readonly Address[],
    parts?: readonly unknown[],
  ) => {
    const { receipt } = await commitAfter(addresses, parts);
    return receipt.status === "recorded" ? (receipt.notes ?? []) : [];
  };

  test("notes an address that names no element of the latest net view, and records the commit", async () => {
    expect(await noteOn([{ id: "804f" }, { id: "dead" }])).toEqual([
      unmatchedAddressesNote(["dead"]),
    ]);
  });

  test("notes nothing for an address by short ID, full ID or invented ID that names an element", async () => {
    expect(
      await noteOn([{ id: "804f" }, { id: serve }, { id: "buffer" }]),
    ).toEqual([]);
  });

  test("records an address naming a stored ID that is not a UUID as written, and notes nothing", async () => {
    // A net read comes from the browser, so its IDs can be anything; one
    // that is not a UUID has no short ID and is written whole.
    const forged = "counter-not-a-uuid";
    const { snapshot, receipt } = await commitAfter(
      [{ id: forged }, { id: "804f" }],
      [
        read({
          ...net,
          places: [
            ...net.places,
            {
              id: forged,
              name: "Counter",
              colorId: null,
              dynamicsEnabled: false,
            },
          ],
        }),
      ],
    );
    expect(receipt).toMatchObject({ resolvedElementIds: { "804f": queue } });
    expect(receipt).not.toHaveProperty("notes");
    expect(
      receipt.status === "recorded" ? receipt.resolvedElementIds : undefined,
    ).not.toHaveProperty(forged);
    expect(foldedAddresses(snapshot)).toEqual([{ id: forged }, { id: queue }]);
  });

  test("notes an address naming an element the conversation removed", async () => {
    const removed = {
      type: "dynamic-tool",
      toolCallId: "remove-queue",
      toolName: "removePlace",
      state: "output-available",
      input: { placeId: "804f" },
      output: {
        brunchBrowserResult: true,
        output: { applied: true },
        metadata: {
          documentRevision: { before: "r1", after: "r2" },
          readBack: { ...net, places: [] },
        },
        resolvedElementIds: { "804f": queue },
      },
    };
    expect(await noteOn([{ id: "804f" }], [read(net), removed])).toEqual([
      unmatchedAddressesNote(["804f"]),
    ]);
  });

  test("notes nothing without a net view", async () => {
    expect(await noteOn([{ id: "dead" }], [])).toEqual([]);
  });

  test("notes nothing for an element a call of the same response creates", async () => {
    const creating = {
      type: "dynamic-tool",
      toolCallId: "add-counter",
      toolName: "addPlace",
      state: "input-available",
      input: {
        id: "counter",
        name: "Counter",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    };
    expect(await noteOn([{ id: "counter" }], [read(net), creating])).toEqual(
      [],
    );
  });

  test("sits beside the note on dropped kinds", async () => {
    expect(await noteOn([{ id: "dead", kind: "place" }])).toEqual([
      droppedKindsNote(1),
      unmatchedAddressesNote(["dead"]),
    ]);
  });
});
