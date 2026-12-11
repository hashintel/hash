/** @vitest-environment jsdom */
import { describe, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { createTestEditorApi } from "../chat/testing/create-test-editor-api";
import {
  createCanonicalPetrinautHostTools,
  handHostToolResultMetadata,
  issuedCanonicalCallsFromHistory,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
  netReadOutput,
} from "./brunch-petrinaut-tools";
import { documentRevisionOf } from "./shared/document-revision";

import type { PetrinautAiAutomaticToolExecuteParams } from "../chat/ai-automatic-tool";
import type { EditRefusal } from "@hashintel/petrinaut/ui/plugin";

vi.hoisted(() => {
  window.matchMedia = (media) => ({
    media,
    matches: false,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
});
const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const place = {
  id: "queue",
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  targetComponentId: null,
};
const setup = (
  replay = EMPTY_CANONICAL_PETRINAUT_REPLAY,
  refusal: () => EditRefusal | null = () => null,
  initial: SDCPN = emptyNet,
) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({
      id: "document",
      initial: structuredClone(initial),
      capabilities: { disabledExtensions: [] },
    }),
  });
  // The plugin's refusal-aware edits over the same instance the handle backs.
  const api = createTestEditorApi(instance, { refusal });
  const { edit } = api.document;
  const adapter = createCanonicalPetrinautHostTools({
    handle: instance.handle,
    readTitle: () => "Untitled",
    replayReadiness: { status: "ready", replay },
  });
  const tool = (name: string) => {
    const found = adapter.tools.find(
      (candidate) => candidate.toolName === name,
    );
    if (!found) throw new Error(`Missing ${name}`);
    return found;
  };
  const params = (
    rawInput: unknown,
    toolCallId: string,
  ): PetrinautAiAutomaticToolExecuteParams => ({
    input: rawInput,
    toolCallId,
    handle: instance.handle,
    edit,
    document: api.document,
    experiments: api.experiments,
    readDiagnosticsContext: async () => "No diagnostics",
    signal: new AbortController().signal,
  });
  const revision = () => {
    const definition = instance.handle.doc();
    if (!definition) throw new Error("The test document is unavailable.");
    return documentRevisionOf(definition);
  };
  return { adapter, edit, instance, tool, params, revision };
};

describe("canonical browser revision attribution", () => {
  test("adds the fields a host tool handed its call to the revision fields, which keep their own values, once", () => {
    const { adapter, tool, params } = setup();
    adapter.mapClientToolInput({
      toolName: "getLatestNetDefinition",
      toolCallId: "handed",
      input: {},
    });
    const output = tool("getLatestNetDefinition").execute(params({}, "handed"));
    handHostToolResultMetadata("handed", {
      run: { format: "test" },
      documentRevision: { before: "forged" },
      readBack: { forged: true },
    });
    const expected = {
      documentRevision: { before: documentRevisionOf(emptyNet) },
      run: { format: "test" },
    };
    expect(adapter.clientToolResultMetadataFor("handed", output)).toEqual(
      expected,
    );
    // Built once per call; the handed fields aren't kept for another builder.
    expect(adapter.clientToolResultMetadataFor("handed", output)).toEqual(
      expected,
    );
    const other = setup().adapter;
    expect(
      other.clientToolResultMetadataFor("handed", output),
    ).not.toHaveProperty("run");
  });
  test("the builder deletes a call's handed fields on every path", () => {
    const { adapter, tool, params } = setup();
    /** Whether `toolCallId`'s handed fields are still waiting for a builder. */
    const waiting = (toolCallId: string) =>
      "run" in (setup().adapter.clientToolResultMetadataFor(toolCallId) ?? {});

    // A call whose metadata is built.
    adapter.mapClientToolInput({
      toolName: "getLatestNetDefinition",
      toolCallId: "built",
      input: {},
    });
    const output = tool("getLatestNetDefinition").execute(params({}, "built"));
    handHostToolResultMetadata("built", { run: { format: "test" } });
    adapter.clientToolResultMetadataFor("built", output);
    expect(waiting("built")).toBe(false);

    // A call whose metadata was built already returns it as it was.
    handHostToolResultMetadata("built", { run: { format: "late" } });
    expect(adapter.clientToolResultMetadataFor("built", output)).toMatchObject({
      run: { format: "test" },
    });
    expect(waiting("built")).toBe(false);

    // A call whose tool records no revision builds no metadata.
    adapter.mapClientToolInput({
      toolName: brunchTools.appSaveNet,
      toolCallId: "save",
      input: {},
    });
    handHostToolResultMetadata("save", { run: { format: "test" } });
    expect(adapter.clientToolResultMetadataFor("save", {})).toBeUndefined();
    expect(waiting("save")).toBe(false);
  });
  test("returns the canonical read unchanged with the revision it observed", () => {
    const { adapter, tool, params } = setup();
    const output = tool("getLatestNetDefinition").execute(params({}, "read"));
    expect(output).toMatchObject({ title: "Untitled", definition: emptyNet });
    expect(adapter.clientToolResultMetadataFor("read", output)).toEqual({
      documentRevision: { before: documentRevisionOf(emptyNet) },
    });
  });
  test("stamps an applied mutation with its new revision and leaves a no-op at its prior revision", () => {
    const { adapter, edit, tool, params, revision } = setup();
    const before = revision();
    adapter.mapClientToolInput({
      toolName: "addPlace",
      toolCallId: "create",
      input: place,
    });
    const applied = tool("addPlace").execute(params(place, "create"));
    expect(applied).not.toMatchObject({ applied: false });
    const after = revision();
    expect(after).not.toBe(before);
    expect(adapter.clientToolResultMetadataFor("create", applied)).toEqual({
      documentRevision: { before, after },
      readBack: {
        ...emptyNet,
        places: [
          {
            id: toPetrinautId("queue"),
            name: "Queue",
            colorId: null,
            dynamicsEnabled: false,
          },
        ],
      },
    });
    adapter.mapClientToolInput({
      toolName: "addPlace",
      toolCallId: "noop",
      input: place,
    });
    const noop = tool("addPlace").execute({
      ...params(place, "noop"),
      // An edit the editor accepts that leaves the document as it was.
      edit: {
        ...edit,
        addPlace: () => ({ applied: true, value: undefined }),
      },
    });
    expect(noop).toMatchObject({ applied: false });
    expect(adapter.clientToolResultMetadataFor("noop", noop)).toEqual({
      documentRevision: { before: after },
    });
  });
  test("reports a read-only refusal as the call's output and leaves the document at its prior revision", () => {
    const { adapter, instance, tool, params, revision } = setup(
      EMPTY_CANONICAL_PETRINAUT_REPLAY,
      () => ({ kind: "host-readonly" }),
    );
    const before = revision();
    adapter.mapClientToolInput({
      toolName: "addPlace",
      toolCallId: "refused",
      input: place,
    });
    const refused = tool("addPlace").execute(params(place, "refused"));
    expect(refused).toMatchObject({ applied: false, blocked: "host-readonly" });
    expect(instance.handle.doc()?.places).toEqual([]);
    expect(adapter.clientToolResultMetadataFor("refused", refused)).toEqual({
      documentRevision: { before },
    });
    // The refused call was attempted: a replay returns its output, never a retry.
    expect(tool("addPlace").execute(params(place, "refused"))).toBe(refused);
  });
  test("history blocks an uncertain write rather than retrying it", async () => {
    const snapshot = {
      messages: [
        {
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "addPlace",
              toolCallId: "attempted",
              state: "input-available",
              input: place,
            },
          ],
        },
      ],
    } as never;
    const replay = await issuedCanonicalCallsFromHistory({ snapshot });
    const { instance, tool, params } = setup(replay);
    expect(() => tool("addPlace").execute(params(place, "attempted"))).toThrow(
      /already attempted/u,
    );
    expect(instance.handle.doc()?.places).toEqual([]);
  });
  test("history returns a recorded diagnostics result rather than reading live diagnostics", async () => {
    const snapshot = {
      messages: [
        {
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "getNetCompilationErrors",
              toolCallId: "diagnosed",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: "Recorded diagnostics",
              },
            },
          ],
        },
      ],
    } as never;
    const replay = await issuedCanonicalCallsFromHistory({ snapshot });
    const { tool, params } = setup(replay);
    const readDiagnosticsContext = vi.fn(async () => "Live diagnostics");
    expect(
      await tool("getNetCompilationErrors").execute({
        ...params({}, "diagnosed"),
        readDiagnosticsContext,
      }),
    ).toBe("Recorded diagnostics");
    expect(readDiagnosticsContext).not.toHaveBeenCalled();
  });
});

describe("net freshness", () => {
  test("the readers return filtered views and record the revision they observed", () => {
    const { adapter, instance, tool, params, revision } = setup();
    instance.mutations.addPlace(place);
    const before = revision();
    const outline = tool("readNetOutline").execute(params({}, "outline"));
    expect(outline).toMatchObject({
      title: "Untitled",
      definition: { places: [expect.not.objectContaining({ x: 0 })] },
    });
    expect(adapter.clientToolResultMetadataFor("outline", outline)).toEqual({
      documentRevision: { before },
    });
    expect(() =>
      tool("readNetStructure").inputParser.parse({ extra: 1 }),
    ).toThrow();
  });

  test("a change is accepted after the model's revision only through Brunch's own settled changes", () => {
    const { adapter, instance, tool, params, revision } = setup();
    const seen = revision();
    expect(adapter.acceptsRevision(seen)).toBe(true);
    adapter.mapClientToolInput({
      toolName: "addPlace",
      toolCallId: "create",
      input: place,
    });
    const applied = tool("addPlace").execute(params(place, "create"));
    adapter.clientToolResultMetadataFor("create", applied);
    // A later call in the same proposal still names the revision the model saw.
    expect(adapter.acceptsRevision(seen)).toBe(true);
    instance.mutations.addPlace({ ...place, id: "hand", name: "Hand" });
    expect(adapter.acceptsRevision(seen)).toBe(false);
    expect(adapter.acceptsRevision(revision())).toBe(true);
  });

  test("moving an element by hand leaves the model's view current", () => {
    const { adapter, instance, revision } = setup();
    instance.mutations.addPlace(place);
    const seen = revision();
    instance.mutations.updatePlacePosition({
      placeId: toPetrinautId("queue"),
      position: { x: 120, y: 80 },
      targetComponentId: null,
    });
    expect(instance.handle.doc()?.places[0]).toMatchObject({ x: 120, y: 80 });
    expect(adapter.acceptsRevision(seen)).toBe(true);
  });

  test.each<{
    part: string;
    change: (definition: SDCPN) => void;
  }>([
    {
      part: "descriptions",
      change: (definition) => {
        Object.assign(definition, {
          description: "An updated explanation of the operation.",
        });
      },
    },
    {
      part: "appearance",
      change: (definition) => {
        for (const netPlace of definition.places) {
          netPlace.visualizerCode = "return 'Updated appearance';";
        }
      },
    },
    {
      part: "metadata",
      change: (definition) => {
        Object.assign(definition, {
          metadata: { lastSavedTime: "2026-10-24T01:00:00.000Z" },
        });
      },
    },
  ])("changing $part by hand leaves the model's view current", ({ change }) => {
    const { adapter, instance, revision } = setup();
    instance.mutations.addPlace(place);
    const before = instance.handle.doc();
    const seen = revision();
    instance.handle.change(change);
    expect(instance.handle.doc()).not.toEqual(before);
    expect(adapter.acceptsRevision(seen)).toBe(true);
  });

  test("renaming an element by hand makes the model's view stale", () => {
    const { adapter, instance, revision } = setup();
    instance.mutations.addPlace(place);
    const seen = revision();
    instance.mutations.updatePlace({
      placeId: toPetrinautId("queue"),
      update: { name: "RenamedQueue" },
      targetComponentId: null,
    });
    expect(adapter.acceptsRevision(seen)).toBe(false);
  });

  test("the chain survives a reload through the settled revisions in history", () => {
    const replay = {
      calls: new Map([
        [
          "create",
          {
            toolName: "addPlace",
            input: place,
            output: {},
            metadata: {
              documentRevision: {
                before: "r-seen",
                after: documentRevisionOf(emptyNet),
              },
            },
          },
        ],
      ]),
    };
    const { adapter } = setup(replay);
    expect(adapter.acceptsRevision("r-seen")).toBe(true);
    expect(adapter.acceptsRevision("r-other")).toBe(false);
  });
});

describe("a read of the net", () => {
  const read = (libraries: readonly string[]) => {
    const instance = createPetrinaut({
      document: createJsonDocHandle({
        id: "document",
        initial: structuredClone(emptyNet),
      }),
      resolveImport: (id) => ({
        id,
        name: "Logistics",
        components: [
          { id: "scale", name: "Scale", ports: [{ id: "in", name: "In" }] },
        ],
      }),
      libraries,
    });
    return netReadOutput({
      handle: instance.handle,
      title: "Line",
      detail: "full",
      imports: instance.imports.get(),
    });
  };

  test("lists the libraries on offer with their components, for the agent to place", () => {
    expect(read(["@hashintel/logistics"])).toMatchObject({
      title: "Line",
      imports: [
        {
          id: "@hashintel/logistics",
          status: "resolved",
          name: "Logistics",
          components: [
            {
              id: "scale",
              interface: true,
              ports: [{ id: toPetrinautId("in"), name: "In" }],
            },
          ],
        },
      ],
    });
  });

  test("says nothing of imports where there are none", () => {
    expect(read([])).not.toHaveProperty("imports");
  });
});

/**
 * Petrinaut converts an ID the model writes to a UUID, the same one every
 * time, and refuses an action that gives an ID the document already holds to
 * another object, of any kind and in any of its nets.
 */
describe("IDs the model writes", () => {
  const transition = {
    id: "queue",
    name: "Serve",
    inputArcs: [],
    outputArcs: [],
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: "",
    x: 0,
    y: 0,
    targetComponentId: null,
  };
  const component = {
    id: toPetrinautId("line"),
    name: "Line",
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
  };

  const sharing = (other: string) =>
    `The ID \`${toPetrinautId("queue")}\` would name place \`Queue\` of the net and ${other}. Every object of a document has its own ID.`;

  test.each([
    [
      "a transition",
      "addTransition",
      transition,
      sharing("transition `Serve` of the net"),
    ],
    [
      "a second place",
      "addPlace",
      { ...place, name: "Backlog" },
      sharing("place `Backlog` of the net"),
    ],
    [
      "a second place written with the UUID",
      "addPlace",
      { ...place, id: toPetrinautId("queue"), name: "Backlog" },
      sharing("place `Backlog` of the net"),
    ],
    [
      "a place of a component",
      "addPlace",
      { ...place, name: "Backlog", targetComponentId: component.id },
      sharing("place `Backlog` of component Line"),
    ],
  ] as const)(
    "%s written with the ID of a place is refused, and the place keeps it",
    (_, toolName, input, refusal) => {
      const { adapter, instance, tool, params } = setup(
        EMPTY_CANONICAL_PETRINAUT_REPLAY,
        () => null,
        { ...emptyNet, components: [component] },
      );
      adapter.mapClientToolInput({
        toolName: "addPlace",
        toolCallId: "place",
        input: place,
      });
      expect(
        tool("addPlace").execute(params(place, "place")),
      ).not.toMatchObject({ applied: false });
      adapter.mapClientToolInput({ toolName, toolCallId: "second", input });
      expect(() => tool(toolName).execute(params(input, "second"))).toThrow(
        refusal,
      );
      const net = instance.handle.doc();
      expect(net?.places.map(({ id }) => id)).toEqual([toPetrinautId("queue")]);
      expect(net?.transitions).toEqual([]);
      expect(net?.components?.[0]?.places).toEqual([]);
    },
  );
});
