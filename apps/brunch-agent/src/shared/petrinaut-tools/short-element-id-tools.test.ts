import { describe, expect, test, vi } from "vitest";

import { heldIdRefusal } from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";
import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import {
  asyncCanonicalPetrinautTools,
  shortIdToolJsonSchemaOf,
} from "./petrinaut-construction.ts";

import type { BrowserToolExecutor } from "../conversation/browser-tool-executor.ts";
import type { FlueLogger } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";
import type { PetrinautAiToolName } from "@hashintel/petrinaut-core/ai";

const placeId = "804f5a1e-0000-4000-8000-000000000001";
const transitionId = "622c0d3a-0000-4000-8000-000000000002";

const net = {
  places: [
    { id: placeId, name: "Queue", colorId: null, dynamicsEnabled: false },
  ],
  transitions: [
    {
      id: transitionId,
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

/** A conversation that read the net, then made the call under test. */
const historyWith = (toolCallId: string): FlueConversationSnapshot =>
  ({
    messages: [
      {
        id: "a1",
        role: "assistant",
        purpose: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolCallId: "read",
            toolName: "readNetStructure",
            state: "output-available",
            input: {},
            output: {
              brunchBrowserResult: true,
              output: { title: "Net", definition: net },
              metadata: { documentRevision: { before: "r1" } },
            },
          },
          {
            type: "dynamic-tool",
            toolCallId,
            toolName: "addArc",
            state: "input-available",
            input: {},
          },
        ],
      },
    ],
  }) as unknown as FlueConversationSnapshot;

const log = () => ({
  info: vi.fn<FlueLogger["info"]>(),
  warn: vi.fn<FlueLogger["warn"]>(),
  error: vi.fn<FlueLogger["error"]>(),
});

/**
 * Runs one canonical tool as Flue does: its input's own validator judges the
 * model's arguments, and `run` receives what it returns.
 */
const runTool = async (toolName: PetrinautAiToolName, written: unknown) => {
  const issued: Parameters<BrowserToolExecutor>[0][] = [];
  const execute: BrowserToolExecutor = async (call) => {
    issued.push(call);
    return { output: { applied: true } };
  };
  const [tool] = asyncCanonicalPetrinautTools(execute, {
    toolNames: [toolName],
    history: async () => historyWith("call"),
  });
  if (!tool) throw new Error("No tool mounted.");
  const validated = await tool.input["~standard"].validate(written);
  if (validated.issues)
    return { issues: validated.issues, issued, output: undefined };
  const result = await tool.run({
    // The mounted list types each tool's data as every catalogue tool's
    // parsed input; a short-ID tool's run takes the call as written.
    data: validated.value as never,
    toolCallId: "call",
    log: log(),
  });
  return {
    issues: undefined,
    issued,
    output:
      typeof result === "object" && "output" in result
        ? result.output
        : undefined,
  };
};

describe("a canonical tool taking short element IDs", () => {
  test("issues a call written with short IDs as stored IDs, with what they resolved to", async () => {
    const { issued, output } = await runTool("addArc", {
      transitionId: "622c",
      arcDirection: "input",
      placeId: "804f",
      weight: 1,
    });
    const resolvedElementIds = { "622c": transitionId, "804f": placeId };
    expect(issued).toEqual([
      {
        toolName: "addArc",
        toolCallId: "call",
        signal: undefined,
        input: petrinautAiTools.addArc.inputSchema.parse({
          transitionId,
          arcDirection: "input",
          placeId,
          weight: 1,
        }),
        resolvedElementIds,
      },
    ]);
    expect(output).toEqual({
      brunchBrowserResult: true,
      output: { applied: true },
      resolvedElementIds,
    });
  });

  test("issues a call written with full or invented IDs as it does without short IDs", async () => {
    const written = {
      transitionId,
      arcDirection: "input",
      placeId: "invented-place",
      weight: 1,
    };
    const { issued, output } = await runTool("addArc", written);
    expect(issued).toEqual([
      {
        toolName: "addArc",
        toolCallId: "call",
        signal: undefined,
        input: petrinautAiTools.addArc.inputSchema.parse(written),
      },
    ]);
    expect(issued[0]?.input).toMatchObject({
      placeId: toPetrinautId("invented-place"),
    });
    expect(output).toEqual({
      brunchBrowserResult: true,
      output: { applied: true },
    });
  });

  test("returns a malformed call's issues as Petrinaut's schema judges it, and issues nothing", async () => {
    const written = { transitionId: "622c", arcDirection: "input", weight: 1 };
    const { issues, issued } = await runTool("addArc", written);
    const expected =
      await petrinautAiTools.addArc.inputSchema["~standard"].validate(written);
    expect(issues).toEqual(expected.issues);
    expect(issues?.length).toBeGreaterThan(0);
    expect(issued).toEqual([]);
  });

  test("refuses, before issuing, a create whose ID is an element's short ID", async () => {
    await expect(
      runTool("addPlace", {
        id: "804f",
        name: "Other",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      }),
    ).rejects.toThrow(
      'The ID 804f is already held by the place "Queue". Give the new element an ID of its own.',
    );
  });

  test.each([
    {
      shape: "a type's element",
      toolName: "addType" as const,
      written: {
        id: "parcel",
        name: "Parcel",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [{ elementId: "804f", name: "weight", type: "real" }],
      },
    },
    {
      shape: "an element added to a type",
      toolName: "addTypeElement" as const,
      written: {
        typeId: "parcel",
        element: { elementId: "804f", name: "weight", type: "real" },
      },
    },
    {
      shape: "a component's place",
      toolName: "addComponent" as const,
      written: {
        id: "depot",
        name: "Depot",
        places: [
          {
            id: "804f",
            name: "Dock",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    },
    {
      shape: "an element of a component's type",
      toolName: "addComponent" as const,
      written: {
        id: "depot",
        name: "Depot",
        places: [],
        transitions: [],
        types: [
          {
            id: "crate",
            name: "Crate",
            iconSlug: "circle",
            displayColor: "#000000",
            elements: [{ elementId: "804f", name: "size", type: "real" }],
          },
        ],
        differentialEquations: [],
        parameters: [],
      },
    },
  ])(
    "refuses, before issuing, $shape whose ID is an element's short ID",
    async ({ toolName, written }) => {
      const issued: unknown[] = [];
      await expect(
        runTool(toolName, written).then((result) => {
          issued.push(...result.issued);
          return result;
        }),
      ).rejects.toThrow(
        'The ID 804f is already held by the place "Queue". Give the new element an ID of its own.',
      );
      expect(issued).toEqual([]);
    },
  );

  test("refuses with the message the document gives for the same ID and holder", async () => {
    await expect(
      runTool("addPlace", {
        id: "804f",
        name: "Other",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      }),
    ).rejects.toThrow(
      heldIdRefusal({ id: "804f", storedId: placeId, net: net as never }),
    );
  });

  test("leaves a nested create's ID as written", async () => {
    const { issued } = await runTool("addType", {
      id: "parcel",
      name: "Parcel",
      iconSlug: "circle",
      displayColor: "#000000",
      elements: [{ elementId: "weight", name: "weight", type: "real" }],
    });
    expect(issued[0]?.input).toMatchObject({
      id: toPetrinautId("parcel"),
      elements: [{ elementId: toPetrinautId("weight") }],
    });
  });

  test("leaves a create's own ID as written", async () => {
    const { issued } = await runTool("addPlace", {
      id: "new-place",
      name: "Other",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    });
    expect(issued[0]?.input).toMatchObject({ id: toPetrinautId("new-place") });
    expect(issued[0]?.resolvedElementIds).toBeUndefined();
  });
});

describe("the model-facing schema of a canonical tool taking short element IDs", () => {
  const idSentence =
    "Stable identifier for an SDCPN entity, a UUID. Use unique IDs within the net. Any other string is converted to a stable UUID, so the same string always names the same entity.";
  const referenceSentence =
    "An existing SDCPN entity's short ID: the first characters of its UUID, as tool results and net reads show it (at least 4, enough to be unique in the net). For an entity created in this same step, the ID you gave it.";

  /** Every string in a JSON value, with its path. */
  const stringsOf = (
    value: unknown,
    path: readonly string[] = [],
  ): [string, string][] => {
    if (typeof value === "string") return [[path.join("/"), value]];
    if (typeof value !== "object" || value === null) return [];
    return Object.entries(value).flatMap(([key, item]) =>
      stringsOf(item, [...path, key]),
    );
  };

  test("differs from Petrinaut's only in the reworded reference descriptions", () => {
    let reworded = 0;
    let keptCreates = 0;
    for (const toolName of Object.keys(
      petrinautAiTools,
    ) as PetrinautAiToolName[]) {
      const unchanged = petrinautAiTools[toolName].inputSchema[
        "~standard"
      ].jsonSchema.input({ target: "draft-2020-12" });
      const shown = shortIdToolJsonSchemaOf(toolName);
      const before = stringsOf(unchanged);
      const after = new Map(stringsOf(shown));
      expect(after.size).toBe(before.length);
      for (const [path, text] of before) {
        const now = after.get(path);
        if (now === text) {
          if (text === idSentence) keptCreates += 1;
          continue;
        }
        // A description that told the model to write a UUID, in Petrinaut's
        // ID sentence or other words.
        expect({
          toolName,
          path,
          mentionsUuid: /uuid/iu.test(text),
          now,
        }).toEqual({
          toolName,
          path,
          mentionsUuid: true,
          now: referenceSentence,
        });
        reworded += 1;
      }
      expect(JSON.stringify(Object.keys(shown))).toBe(
        JSON.stringify(Object.keys(unchanged)),
      );
    }
    expect(reworded).toBeGreaterThan(0);
    expect(keptCreates).toBeGreaterThan(0);
    expect(
      (
        shortIdToolJsonSchemaOf("addPlace").properties as Record<
          string,
          { description?: string }
        >
      ).id?.description,
    ).toBe(idSentence);
  });
});

describe("the model-facing schema against the rule it replaced", () => {
  const idSentence =
    "Stable identifier for an SDCPN entity, a UUID. Use unique IDs within the net. Any other string is converted to a stable UUID, so the same string always names the same entity.";
  const referenceSentence =
    "An existing SDCPN entity's short ID: the first characters of its UUID, as tool results and net reads show it (at least 4, enough to be unique in the net). For an entity created in this same step, the ID you gave it.";

  /**
   * The JSON Schema the branch showed before nested created IDs were told
   * from references: every ID description reworded but an `add` tool's own
   * top-level `id`.
   */
  const shownBefore = (
    toolName: PetrinautAiToolName,
    value: unknown,
    path: readonly string[] = [],
  ): unknown => {
    if (Array.isArray(value))
      return value.map((item, index) =>
        shownBefore(toolName, item, [...path, `${index}`]),
      );
    if (typeof value === "object" && value !== null)
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          shownBefore(toolName, item, [...path, key]),
        ]),
      );
    const isCreateId =
      toolName.startsWith("add") &&
      path.join("/") === "properties/id/description";
    return value === idSentence && !isCreateId ? referenceSentence : value;
  };

  /** Every path where two JSON values differ. */
  const differences = (
    before: unknown,
    after: unknown,
    path: readonly string[] = [],
  ): string[] => {
    if (
      typeof before === "object" &&
      before !== null &&
      typeof after === "object" &&
      after !== null
    ) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
      return [...keys].flatMap((key) =>
        differences(
          (before as Record<string, unknown>)[key],
          (after as Record<string, unknown>)[key],
          [...path, key],
        ),
      );
    }
    return before === after ? [] : [path.join("/")];
  };

  test("differs only where a nested create's ID now keeps Petrinaut's description, and where a component reference tells the model to write a UUID in other words", () => {
    const changed: Record<string, string[]> = {};
    for (const toolName of Object.keys(
      petrinautAiTools,
    ) as PetrinautAiToolName[]) {
      const unchanged = petrinautAiTools[toolName].inputSchema[
        "~standard"
      ].jsonSchema.input({ target: "draft-2020-12" });
      const paths = differences(
        shownBefore(toolName, unchanged),
        shortIdToolJsonSchemaOf(toolName),
      );
      if (paths.length > 0) changed[toolName] = paths;
    }
    expect(changed).toEqual({
      addComponent: [
        "properties/places/items/properties/id/description",
        "properties/transitions/items/properties/id/description",
        "properties/types/items/properties/id/description",
        "properties/differentialEquations/items/properties/id/description",
        "properties/parameters/items/properties/id/description",
        "properties/componentInstances/items/properties/id/description",
        "properties/componentInstances/items/properties/component/anyOf/0/properties/id/description",
        "properties/componentInstances/items/properties/implementation/anyOf/0/properties/id/description",
        "properties/fusions/items/properties/id/description",
      ],
      addComponentInstance: [
        "properties/component/anyOf/0/properties/id/description",
        "properties/implementation/anyOf/0/properties/id/description",
      ],
      updateComponentInstance: [
        "properties/update/properties/component/anyOf/0/properties/id/description",
        "properties/update/properties/implementation/anyOf/0/anyOf/0/properties/id/description",
      ],
    });
    const component = shortIdToolJsonSchemaOf("addComponent") as {
      properties: Record<
        string,
        { items: { properties: { id: { description: string } } } }
      >;
    };
    expect(component.properties.places?.items.properties.id.description).toBe(
      idSentence,
    );
  });
});

describe("mounting every canonical tool with short element IDs", () => {
  test("reads each tool's ID positions without throwing", () => {
    expect(() =>
      asyncCanonicalPetrinautTools(async () => ({ output: null }), {
        history: async () => historyWith("call"),
      }),
    ).not.toThrow();
  });
});
