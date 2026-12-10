import { toJsonSchema } from "@valibot/to-json-schema";
import { describe, expect, test, vi } from "vitest";

import { brunchTools, generatedArcId } from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import { shortElementIdsIn } from "../../shared/conversation/short-element-ids.ts";
import { createQueryBasisTool } from "./query-basis.ts";

import type { FlueLogger } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";
const served = "9a1b7c2d-0000-4000-8000-000000000003";
const buffer = toPetrinautId("buffer");

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const net = {
  places: [
    place(queue, "Queue"),
    place(served, "Served"),
    place(buffer, "Buffer"),
  ],
  transitions: [
    {
      id: serve,
      name: "Serve",
      inputArcs: [{ placeId: queue, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: served, weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
};

const browser = {
  binding: { conversationId: "conversation", documentId: "document" },
};

/**
 * A conversation that read the net, renamed the queue by its short ID, and
 * committed a reflection naming the queue by its short ID, each with what the
 * short ID resolved to recorded beside its result.
 */
const snapshot = {
  v: 1,
  conversationId: "conversation",
  offset: "1",
  settlements: [],
  messages: [
    {
      id: "user-1",
      role: "user",
      purpose: "user",
      display: "visible",
      parts: [{ type: "text", text: "Cases wait, then are served." }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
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
        {
          type: "dynamic-tool",
          toolCallId: "rename-queue",
          toolName: "updatePlace",
          state: "output-available",
          input: { placeId: "804f", update: { name: "Queue" } },
          output: {
            brunchBrowserResult: true,
            output: { applied: true },
            metadata: {
              documentRevision: { before: "r1", after: "r2" },
              readBack: net,
            },
            resolvedElementIds: { "804f": queue },
          },
        },
        {
          type: "dynamic-tool",
          toolCallId: "commit-1",
          toolName: brunchTools.ledgerCommit,
          state: "output-available",
          input: {
            entries: [
              [
                "reflection/create",
                {
                  text: "Cases wait in the queue until served.",
                  netElements: [{ id: "804f" }],
                },
              ],
            ],
          },
          output: {
            status: "recorded",
            commitId: "commit-1",
            revision: 1,
            ids: ["r1"],
            resolvedElementIds: { "804f": queue },
          },
        },
      ],
    },
  ],
} as unknown as FlueConversationSnapshot;

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});

type Tool = ReturnType<typeof createQueryBasisTool>;
type Selector = Parameters<Tool["run"]>[0]["data"]["selector"];

/** The Petrinaut agent's `query_basis`, which takes short IDs. */
const shortIdTool = createQueryBasisTool({
  browser,
  history: async () => snapshot,
  shortElementIdsOf: shortElementIdsIn,
});

/** A `query_basis` mounted without short element IDs, under the HASH agent's name. */
const fullIdTool = createQueryBasisTool({
  browser,
  history: async () => snapshot,
  name: brunchTools.ledgerQueryBasis,
});

const ask = async (tool: Tool, selector: Selector) => {
  const result = await tool.run({
    data: { selector },
    toolCallId: "query-1",
    log: log(),
  });
  return typeof result === "object" && "output" in result
    ? result.output
    : undefined;
};

const foundId = (output: unknown) =>
  (output as { target?: { id: string } } | undefined)?.target?.id;

describe("query_basis on a model that names elements by short ID", () => {
  test("finds an element by its short ID, with its changes and the reflections naming it", async () => {
    expect(await ask(shortIdTool, { kind: "place", id: "804f" })).toMatchObject(
      {
        disposition: "basis-declared",
        target: { id: queue, name: "Queue" },
        changes: [{ toolCallId: "rename-queue" }],
        basis: { reflections: [{ id: "r1" }] },
      },
    );
  });

  test("finds an element by its full ID, an invented ID or its name as before", async () => {
    expect(foundId(await ask(shortIdTool, { kind: "place", id: queue }))).toBe(
      queue,
    );
    expect(
      foundId(await ask(shortIdTool, { kind: "place", name: "Queue" })),
    ).toBe(queue);
    expect(
      foundId(await ask(shortIdTool, { kind: "place", id: "buffer" })),
    ).toBe(buffer);
  });

  test("finds an arc by its transition's and place's short IDs", async () => {
    expect(
      await ask(shortIdTool, {
        kind: "arc",
        transitionId: "622c",
        arcDirection: "input",
        placeId: "804f",
      }),
    ).toMatchObject({
      disposition: "basis-absent",
      target: {
        id: generatedArcId({
          transitionId: serve,
          arcDirection: "input",
          placeId: queue,
        }),
      },
    });
  });

  test("returns stored IDs, which the context projection shows as short IDs", async () => {
    expect(
      JSON.stringify(await ask(shortIdTool, { kind: "place", id: "804f" })),
    ).not.toContain('"804f"');
  });
});

describe("query_basis on a net read whose stored ID is not a UUID", () => {
  test("finds that element by the ID written whole", async () => {
    // A net read comes from the browser, so its IDs can be anything; one
    // that is not a UUID has no short ID and is written whole.
    const forged = "waiting-not-a-uuid";
    const forgedSnapshot = {
      ...snapshot,
      messages: [
        {
          id: "assistant-1",
          role: "assistant",
          purpose: "assistant",
          display: "visible",
          parts: [
            {
              type: "dynamic-tool",
              toolCallId: "read-1",
              toolName: "readNetStructure",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: {
                  title: "Bank",
                  definition: {
                    ...net,
                    places: [...net.places, place(forged, "Waiting")],
                  },
                },
                metadata: { documentRevision: { before: "r1" } },
              },
            },
          ],
        },
      ],
    } as unknown as FlueConversationSnapshot;
    const tool = createQueryBasisTool({
      browser,
      history: async () => forgedSnapshot,
      shortElementIdsOf: shortElementIdsIn,
    });
    expect(await ask(tool, { kind: "place", id: forged })).toMatchObject({
      target: { id: forged, name: "Waiting" },
    });
    expect(foundId(await ask(tool, { kind: "place", id: "804f" }))).toBe(queue);
  });
});

describe("a query_basis mounted without short element IDs", () => {
  test("reads an ID as written, as it did before short IDs", async () => {
    expect(await ask(fullIdTool, { kind: "place", id: "804f" })).toMatchObject({
      disposition: "not-found",
    });
    expect(await ask(fullIdTool, { kind: "place", id: queue })).toMatchObject({
      disposition: "basis-declared",
      target: { id: queue },
    });
  });
});

describe("query_basis's model-facing schema", () => {
  test("differs with and without short element IDs only in the three ID fields' descriptions", () => {
    const shown = (tool: Tool) => JSON.stringify(toJsonSchema(tool.input));
    const sentence = "short ID, as results show it.";
    expect(shown(fullIdTool)).toBe(
      shown(shortIdTool)
        .replace(`The element's ${sentence}`, "The element's ID.")
        .replace(
          `For an arc: its transition's ${sentence}`,
          "For an arc: its transition's ID.",
        )
        .replace(
          `For an arc: its place's ${sentence}`,
          "For an arc: its place's ID.",
        ),
    );
    expect(shown(fullIdTool)).not.toContain("short ID");
    expect(shown(fullIdTool)).toContain('"description":"The element\'s ID."');
  });
});
