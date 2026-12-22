/** @vitest-environment jsdom */
import { describe, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { applyPetrinautAiCommand } from "../chat/ai-assistant-panel/editor-commands";
import { createTestEditorApi } from "../chat/testing/create-test-editor-api";
import {
  createCanonicalPetrinautHostTools,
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
    handResultMetadata: () => {},
  });
  const revision = () => {
    const definition = instance.handle.doc();
    if (!definition) throw new Error("The test document is unavailable.");
    return documentRevisionOf(definition);
  };
  return { adapter, edit, instance, tool, params, revision };
};

describe("canonical browser revision attribution", () => {
  test("adds the fields a host tool handed its call to the revision fields, which keep their own values", () => {
    const { adapter, tool, params } = setup();
    adapter.mapClientToolInput({
      toolName: "getLatestNetDefinition",
      toolCallId: "handed",
      input: {},
    });
    const output = tool("getLatestNetDefinition").execute(params({}, "handed"));
    expect(
      adapter.clientToolResultMetadataFor("handed", output, {
        run: { format: "test" },
        documentRevision: { before: "forged" },
        readBack: { forged: true },
      }),
    ).toEqual({
      documentRevision: { before: documentRevisionOf(emptyNet) },
      run: { format: "test" },
    });
  });
  test("builds a call's metadata once, whatever fields a later build is handed", () => {
    const { adapter, tool, params } = setup();
    adapter.mapClientToolInput({
      toolName: "getLatestNetDefinition",
      toolCallId: "built",
      input: {},
    });
    const output = tool("getLatestNetDefinition").execute(params({}, "built"));
    const first = adapter.clientToolResultMetadataFor("built", output, {
      run: { format: "test" },
    });
    expect(first).toMatchObject({ run: { format: "test" } });
    expect(
      adapter.clientToolResultMetadataFor("built", output, {
        run: { format: "late" },
      }),
    ).toBe(first);
    expect(adapter.clientToolResultMetadataFor("built", output)).toBe(first);
  });
  test("a call whose tool records no revision builds no metadata, whatever it was handed", () => {
    const { adapter } = setup();
    adapter.mapClientToolInput({
      toolName: brunchTools.appSaveNet,
      toolCallId: "save",
      input: {},
    });
    expect(
      adapter.clientToolResultMetadataFor(
        "save",
        {},
        { run: { format: "test" } },
      ),
    ).toBeUndefined();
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

describe("whether the model built the net from empty, with nothing else since", () => {
  const addByModel = (
    { adapter, tool, params }: ReturnType<typeof setup>,
    toolCallId: string,
    added = place,
  ) => {
    adapter.mapClientToolInput({
      toolName: "addPlace",
      toolCallId,
      input: added,
    });
    const output = tool("addPlace").execute(params(added, toolCallId));
    adapter.clientToolResultMetadataFor(toolCallId, output);
    // As the page does once the call settles.
    adapter.forgetCall(toolCallId);
  };
  const moveQueue = (
    { instance }: ReturnType<typeof setup>,
    position: { x: number; y: number },
  ) =>
    instance.mutations.updatePlacePosition({
      placeId: toPetrinautId("queue"),
      position,
      targetComponentId: null,
    });
  /** The model's auto layout: `layout` stands for what it does to the document. */
  const layoutByModel = (
    net: ReturnType<typeof setup>,
    toolCallId: string,
    layout: () => void,
    output: unknown = { applied: true, title: "Auto-laid out 1 node" },
  ) => {
    net.adapter.mapClientToolInput({
      toolName: "applyAutoLayout",
      toolCallId,
      input: { askUserFirst: false },
    });
    layout();
    const metadata = net.adapter.clientToolResultMetadataFor(
      toolCallId,
      output,
    );
    net.adapter.forgetCall(toolCallId);
    return metadata;
  };
  const waiting = { ...place, id: "waiting", name: "Waiting" };
  /**
   * What the panel's own command reports for an auto layout that found every
   * node in place, run over a net with nothing to move.
   */
  const movedNothing = () =>
    applyPetrinautAiCommand({
      aiToolCall: {
        toolName: "applyAutoLayout",
        input: { askUserFirst: false },
      },
      applyAutoLayout: setup().edit.applyAutoLayout,
    });

  test("is true once the model builds the net from empty, with nothing since", () => {
    const net = setup();
    addByModel(net, "create");
    addByModel(net, "more", waiting);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(true);
  });

  test("is false after the person's own edit", () => {
    const net = setup();
    addByModel(net, "create");
    net.instance.mutations.addPlace({ ...place, id: "hand", name: "Hand" });
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("is false after the person only moves a node", () => {
    const net = setup();
    addByModel(net, "create");
    moveQueue(net, { x: 120, y: 80 });
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test.each<{
    part: string;
    change: (definition: SDCPN) => void;
  }>([
    {
      part: "a description",
      change: (definition) => {
        for (const netPlace of definition.places) {
          netPlace.description = "Customers waiting to be served.";
        }
      },
    },
    {
      part: "how a node looks",
      change: (definition) => {
        for (const netPlace of definition.places) {
          netPlace.showAsInitialState = true;
        }
      },
    },
  ])("is false after the person only changes $part", ({ change }) => {
    const net = setup();
    addByModel(net, "create");
    net.instance.handle.change(change);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("stays false when the model changes the net after the person has", () => {
    const net = setup();
    addByModel(net, "create");
    moveQueue(net, { x: 120, y: 80 });
    addByModel(net, "more", waiting);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("is false when the model changes a net it didn't start from empty", () => {
    const net = setup();
    net.instance.mutations.addPlace(place);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
    addByModel(net, "more", waiting);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("is true right after the model's own auto layout of a net it built, though the revision doesn't move", () => {
    const net = setup();
    addByModel(net, "create");
    const before = net.revision();
    expect(
      layoutByModel(net, "layout", () => moveQueue(net, { x: 300, y: 200 })),
    ).toEqual({ documentRevision: { before } });
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(true);
  });

  test("records the net as the model's own change committed it, not a move the person makes before the call reports", () => {
    const net = setup();
    addByModel(net, "create");
    layoutByModel(net, "layout", () => {
      moveQueue(net, { x: 300, y: 200 });
      // The person drags while the layout waits for the canvas to draw it.
      moveQueue(net, { x: 10, y: 10 });
    });
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("doesn't claim a move the person makes during an auto layout that moved nothing", async () => {
    const net = setup();
    addByModel(net, "create");
    layoutByModel(
      net,
      "layout",
      () => moveQueue(net, { x: 10, y: 10 }),
      await movedNothing(),
    );
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("an auto layout that moved nothing leaves the model's net standing", async () => {
    const net = setup();
    addByModel(net, "create");
    layoutByModel(net, "layout", () => {}, await movedNothing());
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(true);
  });

  test("a call that reports without having been watched doesn't let a later call claim the person's move", () => {
    const net = setup();
    addByModel(net, "create");
    const prepare = (toolName: string, toolCallId: string) =>
      net.adapter.mapClientToolInput({
        toolName,
        toolCallId,
        input: { askUserFirst: false },
      });
    prepare("applyAutoLayout", "first");
    // A second call takes over the watch before the first reports.
    prepare("applyAutoLayout", "second");
    moveQueue(net, { x: 10, y: 10 });
    net.adapter.clientToolResultMetadataFor("first", {
      applied: true,
      title: "Auto-laid out 1 node",
    });
    net.adapter.clientToolResultMetadataFor("second", {
      applied: true,
      title: "Auto-laid out 1 node",
    });
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("a call that never reports leaves nothing a later change of the model's can claim", () => {
    const net = setup();
    addByModel(net, "create");
    net.adapter.mapClientToolInput({
      toolName: "applyAutoLayout",
      toolCallId: "stuck",
      input: { askUserFirst: false },
    });
    // The call fails before reporting; the person moves a node meanwhile.
    moveQueue(net, { x: 10, y: 10 });
    addByModel(net, "more", waiting);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("is false once the model's changes are forgotten, even after the model changes the net again", () => {
    const net = setup();
    addByModel(net, "create");
    net.adapter.forgetModelChange();
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
    layoutByModel(net, "layout", () => moveQueue(net, { x: 300, y: 200 }));
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("a call the model makes that changes nothing doesn't claim the person's moves", () => {
    const net = setup();
    addByModel(net, "create");
    moveQueue(net, { x: 120, y: 80 });
    layoutByModel(net, "layout", () => {}, { applied: false });
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });

  test("is false after a reload, even once the model changes the net again, since history records no positions", () => {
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
                before: documentRevisionOf(emptyNet),
                after: "r-with-queue",
              },
            },
          },
        ],
      ]),
    };
    const net = setup(replay);
    // The reloaded document holds what the replayed call added.
    net.instance.mutations.addPlace(place);
    // The replayed call's result is reported again without running it.
    net.adapter.clientToolResultMetadataFor("create", {});
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
    addByModel(net, "again", waiting);
    expect(net.adapter.netIsAsModelBuiltIt()).toBe(false);
  });
});

describe("the watch on the document while a call runs", () => {
  /** Counts the adapter's subscriptions to the document that have ended. */
  const countUnsubscribes = ({ instance }: ReturnType<typeof setup>) => {
    const unsubscribed = vi.fn();
    const subscribe = instance.handle.subscribe.bind(instance.handle);
    vi.spyOn(instance.handle, "subscribe").mockImplementation((listener) => {
      const stop = subscribe(listener);
      return () => {
        unsubscribed();
        stop();
      };
    });
    return unsubscribed;
  };
  const startLayout = (net: ReturnType<typeof setup>, toolCallId: string) =>
    net.adapter.mapClientToolInput({
      toolName: "applyAutoLayout",
      toolCallId,
      input: { askUserFirst: false },
    });

  test("ends when a call that never reported is forgotten", () => {
    const net = setup();
    const unsubscribed = countUnsubscribes(net);
    startLayout(net, "failed");
    expect(unsubscribed).not.toHaveBeenCalled();
    net.adapter.forgetCall("failed");
    expect(unsubscribed).toHaveBeenCalledOnce();
  });

  test("ends when the tools are disposed", () => {
    const net = setup();
    const unsubscribed = countUnsubscribes(net);
    startLayout(net, "running");
    net.adapter.dispose();
    expect(unsubscribed).toHaveBeenCalledOnce();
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
 * another object, of any kind and in any of its nets. Brunch refuses an add
 * whose own ID the net already holds before Petrinaut sees it, and answers
 * with a reason that names the stored ID.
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

  test.each([
    ["a transition", "addTransition", transition],
    ["a second place", "addPlace", { ...place, name: "Backlog" }],
    [
      "a second place written with the UUID",
      "addPlace",
      { ...place, id: toPetrinautId("queue"), name: "Backlog" },
    ],
    [
      "a place of a component",
      "addPlace",
      { ...place, name: "Backlog", targetComponentId: component.id },
    ],
  ] as const)(
    "%s written with the ID of a place is refused by Brunch, and the place keeps it",
    (_, toolName, input) => {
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
      expect(tool(toolName).execute(params(input, "second"))).toEqual({
        applied: false,
        reason: `Not added: the ID "${toPetrinautId("queue")}" already belongs to a place. Give the new element a different ID.`,
      });
      const net = instance.handle.doc();
      expect(net?.places.map(({ id }) => id)).toEqual([toPetrinautId("queue")]);
      expect(net?.transitions).toEqual([]);
      expect(net?.components?.[0]?.places).toEqual([]);
    },
  );
});
