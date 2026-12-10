import { describe, expect, test, vi } from "vitest";

import {
  hashPetrinautTools,
  type HashPetrinautToolName,
  hashProcessEditorId,
} from "@hashintel/brunch-agent";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import { createHashPetrinautTools } from "./hash-petrinaut-tools.ts";

import type { BrowserToolExecutor } from "../../../shared/conversation/browser-tool-executor.ts";
import type { FlueLogger } from "@flue/runtime";
import type { FlueConversationSnapshot } from "@flue/sdk";

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";
const done = "804f9b2c-0000-4000-8000-000000000003";

const net = {
  places: [
    { id: queue, name: "Queue", colorId: null, dynamicsEnabled: false },
    { id: done, name: "Done", colorId: null, dynamicsEnabled: false },
  ],
  transitions: [
    {
      id: serve,
      name: "Serve",
      inputArcs: [{ placeId: queue, weight: 1, type: "standard" }],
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

/** A HASH conversation that read the net with `petrinaut_get_net`. */
const history = async (): Promise<FlueConversationSnapshot> =>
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
            toolName: "petrinaut_get_net",
            state: "output-available",
            input: { editor_id: hashProcessEditorId, detail: "structure" },
            output: {
              brunchBrowserResult: true,
              output: { title: "Bank", definition: net, extensions: {} },
              metadata: { documentRevision: { before: "r1" } },
            },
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

const editor = { editor_id: hashProcessEditorId };

/**
 * Runs one of HASH's tools as Flue does, with the browser stubbed at the
 * executor: its input's own validator judges the model's arguments, and
 * `run` receives what it returns.
 */
const runTool = async (
  toolName: HashPetrinautToolName,
  written: unknown,
  readHistory = vi.fn<typeof history>(history),
) => {
  const issued: Parameters<BrowserToolExecutor>[0][] = [];
  const execute: BrowserToolExecutor = async (call) => {
    issued.push(call);
    return { output: { applied: true } };
  };
  const tool = createHashPetrinautTools(execute, {
    history: readHistory,
  }).find(({ name }) => name === toolName);
  if (!tool) throw new Error(`${toolName} is not mounted.`);
  const validated = await tool.input["~standard"].validate(written);
  if (validated.issues) throw new Error(JSON.stringify(validated.issues));
  const result = await tool.run({
    data: validated.value as never,
    toolCallId: "call",
    log: log(),
  });
  return {
    issued,
    output:
      typeof result === "object" && "output" in result
        ? result.output
        : undefined,
  };
};

describe("HASH's Petrinaut tools taking short element IDs", () => {
  test.each([
    {
      toolName: "petrinaut_create_arc" as const,
      written: {
        ...editor,
        transitionId: "622c",
        arcDirection: "output",
        placeId: "804f9",
        weight: 1,
      },
      stored: {
        ...editor,
        transitionId: serve,
        arcDirection: "output",
        placeId: done,
        weight: 1,
      },
      resolved: { "622c": serve, "804f9": done },
    },
    {
      toolName: "petrinaut_create_transition" as const,
      written: {
        ...editor,
        id: "release",
        name: "Release",
        inputArcs: [{ placeId: "804f9", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "804f", weight: 1 }],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
      stored: {
        ...editor,
        id: "release",
        name: "Release",
        inputArcs: [{ placeId: done, weight: 1, type: "standard" }],
        outputArcs: [{ placeId: queue, weight: 1 }],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
      resolved: { "804f9": done, "804f": queue },
    },
    {
      toolName: "petrinaut_update_place" as const,
      written: {
        ...editor,
        placeId: "804f",
        update: { name: "Line" },
        position: { x: 10, y: 20 },
      },
      stored: {
        ...editor,
        placeId: queue,
        update: { name: "Line" },
        position: { x: 10, y: 20 },
      },
      resolved: { "804f": queue },
    },
    {
      toolName: "petrinaut_update_arc" as const,
      written: {
        ...editor,
        transitionId: "622c",
        arcDirection: "input",
        placeId: "804f",
        newPlaceId: "804f9",
        weight: 2,
      },
      stored: {
        ...editor,
        transitionId: serve,
        arcDirection: "input",
        placeId: queue,
        newPlaceId: done,
        weight: 2,
      },
      resolved: { "622c": serve, "804f": queue, "804f9": done },
    },
    {
      toolName: "petrinaut_remove_place" as const,
      written: { ...editor, placeId: "804f9" },
      stored: { ...editor, placeId: done },
      resolved: { "804f9": done },
    },
    {
      toolName: "petrinaut_create_scenario" as const,
      written: {
        ...editor,
        id: "busy",
        name: "Busy",
        scenarioParameters: [],
        initialState: { type: "per_place", content: { "804f": "10" } },
      },
      stored: {
        ...editor,
        id: "busy",
        name: "Busy",
        scenarioParameters: [],
        initialState: { type: "per_place", content: { [queue]: "10" } },
      },
      resolved: { "804f": queue },
    },
  ])(
    "$toolName issues a call written with short IDs as stored IDs, with what they resolved to",
    async ({ toolName, written, stored, resolved }) => {
      const { issued, output } = await runTool(toolName, written);
      const { inputSchema } = hashPetrinautTools[toolName];
      expect(issued).toEqual([
        {
          toolName,
          toolCallId: "call",
          signal: undefined,
          input: inputSchema.parse(stored),
          resolvedElementIds: resolved,
        },
      ]);
      expect(output).toEqual({
        brunchBrowserResult: true,
        output: { applied: true },
        resolvedElementIds: resolved,
      });
    },
  );

  test("a merged update's canonical calls each name the stored IDs", async () => {
    const { issued } = await runTool("petrinaut_update_arc", {
      ...editor,
      transitionId: "622c",
      arcDirection: "input",
      placeId: "804f",
      newPlaceId: "804f9",
      weight: 2,
    });
    const [call] = issued;
    if (!call) throw new Error("Nothing was issued.");
    expect(
      hashPetrinautTools.petrinaut_update_arc.parseCall(call.input).calls,
    ).toMatchObject([
      {
        toolName: "updateArcPlace",
        input: { transitionId: serve, oldPlaceId: queue, newPlaceId: done },
      },
      {
        toolName: "updateArcWeight",
        input: { transitionId: serve, placeId: done, weight: 2 },
      },
    ]);
  });

  test("issues a call written with full or invented IDs as it does without short IDs", async () => {
    const written = { ...editor, placeId: "invented-place" };
    const { issued, output } = await runTool("petrinaut_remove_place", written);
    expect(issued).toEqual([
      {
        toolName: "petrinaut_remove_place",
        toolCallId: "call",
        signal: undefined,
        input:
          hashPetrinautTools.petrinaut_remove_place.inputSchema.parse(written),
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

  test.each([
    {
      shape: "a place",
      toolName: "petrinaut_create_place" as const,
      written: {
        ...editor,
        id: "804f",
        name: "Other",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
    },
    {
      shape: "a type's element",
      toolName: "petrinaut_create_type" as const,
      written: {
        ...editor,
        id: "parcel",
        name: "Parcel",
        iconSlug: "circle",
        displayColor: "#000000",
        elements: [{ elementId: "804f", name: "weight", type: "real" }],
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

  test("refuses a call naming another editor before reading history or issuing it", async () => {
    const readHistory = vi.fn<typeof history>(history);
    await expect(
      runTool(
        "petrinaut_remove_place",
        { editor_id: "another-editor", placeId: "804f" },
        readHistory,
      ),
    ).rejects.toThrow(
      `Not started: editor_id "another-editor" names no open editor; the open editor is "${hashProcessEditorId}".`,
    );
    expect(readHistory).not.toHaveBeenCalled();
  });

  test("issues a tool with no ID position as written, with no map", async () => {
    const { issued } = await runTool("petrinaut_get_net", {
      ...editor,
      detail: "outline",
    });
    expect(issued).toEqual([
      {
        toolName: "petrinaut_get_net",
        toolCallId: "call",
        signal: undefined,
        input: { ...editor, detail: "outline" },
      },
    ]);
  });
});

describe("the model-facing schema of HASH's Petrinaut tools taking short element IDs", () => {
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

  /** Sets the string at a `/`-joined path of a JSON value. */
  const setAt = (document: unknown, path: string, text: string) => {
    const keys = path.split("/");
    const last = keys.pop();
    let node = document as Record<string, unknown>;
    for (const key of keys) node = node[key] as Record<string, unknown>;
    if (last !== undefined) node[last] = text;
  };

  test("differs from each tool's unchanged schema only in the reworded reference descriptions", () => {
    const tools = createHashPetrinautTools(async () => ({ output: null }), {
      history,
    });
    expect(tools.map(({ name }) => name).sort()).toEqual(
      Object.keys(hashPetrinautTools).sort(),
    );
    const reworded: Record<string, number> = {};
    let keptCreates = 0;
    for (const tool of tools) {
      const toolName = tool.name as HashPetrinautToolName;
      const unchanged = hashPetrinautTools[toolName].inputSchema[
        "~standard"
      ].jsonSchema.input({ target: "draft-2020-12" });
      const shown = (
        tool.input as unknown as {
          "~standard": {
            jsonSchema: { input: (options: { target: string }) => unknown };
          };
        }
      )["~standard"].jsonSchema.input({ target: "draft-2020-12" });
      const before = stringsOf(unchanged);
      const after = new Map(stringsOf(shown));
      expect(after.size).toBe(before.length);
      const restored: [string, string][] = [];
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
        restored.push([path, text]);
        reworded[toolName] = (reworded[toolName] ?? 0) + 1;
      }
      // Nothing else differs: with Petrinaut's descriptions put back, it is the
      // same document.
      const document = JSON.parse(JSON.stringify(shown)) as unknown;
      for (const [path, text] of restored) setAt(document, path, text);
      expect(document).toEqual(unchanged);
    }
    expect(Object.keys(reworded).length).toBeGreaterThan(30);
    expect(keptCreates).toBeGreaterThan(0);
    expect(reworded.petrinaut_get_net).toBeUndefined();
  });
});
