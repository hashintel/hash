import { describe, expect, it, vi } from "vitest";

import { isPetrinautId, toPetrinautId } from "../../document/petrinaut-id";
import { createPetrinaut } from "../../instance/instance";
import { createReadableStore } from "../../store";
import { createJsonDocHandle } from "./create-json-doc-handle";

import type { SDCPN } from "../../types/sdcpn";
import type { DocChangeEvent, PetrinautDocHandle } from "../types";

const empty = (): SDCPN => ({
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});

const coloured = (): SDCPN => ({
  places: [
    {
      id: "Place1",
      colorId: "Color1",
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: "Dynamics1" }],
      visualizerCode: "return <Visualizer.Svg />;",
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [
    {
      id: "Color1",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [{ id: "x", type: "real" }],
    },
  ],
  parameters: [],
  differentialEquations: [
    {
      arity: 1,
      id: "Dynamics1",
      colorId: "Color1",
      code: "export default Dynamics(({ x }) => ({ x }));",
    },
  ],
  scenarios: [
    {
      id: "scenario_1",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "per_place",
        content: { Place1: [[1], [2]] },
      },
    },
  ],
});

describe("createJsonDocHandle", () => {
  it("starts with the initial doc and reports state ready", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    expect(handle.state.get()).toBe("ready");
    expect(handle.doc()).toEqual(empty());
  });

  it("defaults to a random Petrinaut id", () => {
    expect(isPetrinautId(createJsonDocHandle({ initial: empty() }).id)).toBe(
      true,
    );
  });

  it("converts a non-UUID id with toPetrinautId", () => {
    expect(createJsonDocHandle({ id: "net-1", initial: empty() }).id).toBe(
      toPetrinautId("net-1"),
    );
  });

  it("converts the id of the document alone: the ids of its entities stay as written", () => {
    const handle = createJsonDocHandle({ id: "net-1", initial: coloured() });

    expect(handle.doc()).toEqual(coloured());
    expect(handle.doc()?.places[0]?.id).toBe("Place1");
  });

  it.each([undefined, null, 0, 3])(
    "preserves capacity %s through canonical initialization and JSON reopening",
    (capacity) => {
      const initial: SDCPN = {
        ...empty(),
        places: [
          {
            id: "Capacity",
            colorId: null,
            dynamicsEnabled: false,
            x: 1,
            y: 2,
            ...(capacity === undefined ? {} : { capacity }),
          },
        ],
      };
      const handle = createJsonDocHandle({ initial });
      expect(handle.doc()).toStrictEqual(initial);
      // This is the serialization of our controlled canonical fixture, not external input.
      const serialized = JSON.parse(JSON.stringify(handle.doc())) as SDCPN;
      const reopened = createJsonDocHandle({ initial: serialized });
      expect(reopened.doc()).toStrictEqual(initial);
    },
  );

  it("emits a change event with patches on mutation", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const events: DocChangeEvent[] = [];
    handle.subscribe((event) => events.push(event));

    handle.change((draft) => {
      draft.places.push({
        id: "Place1",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.source).toBe("local");
    expect(events[0]?.next.places).toHaveLength(1);
    expect(events[0]?.patches).toBeDefined();
    expect(events[0]?.patches?.length).toBeGreaterThan(0);
    const firstPatch = events[0]?.patches?.[0];
    expect(firstPatch?.op).toBe("add");
    expect(firstPatch?.path[0]).toBe("places");
  });

  it("does not emit when the mutation is a no-op", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const listener = vi.fn();
    handle.subscribe(listener);
    handle.change(() => {
      // no-op
    });
    expect(listener).not.toHaveBeenCalled();
  });

  it("can expose read-only capabilities and ignore direct changes", () => {
    const handle = createJsonDocHandle({
      initial: empty(),
      capabilities: {
        readonly: true,
        disabledExtensions: [
          "colors",
          "stochasticity",
          "dynamics",
          "parameters",
        ],
      },
    });
    const listener = vi.fn();
    handle.subscribe(listener);

    handle.change((draft) => {
      draft.types.push({
        id: "Color1",
        iconSlug: "circle",
        displayColor: "#FF0000",
        elements: [],
      });
    });

    expect(handle.capabilities?.readonly).toBe(true);
    expect(handle.capabilities?.disabledExtensions).toEqual([
      "colors",
      "stochasticity",
      "dynamics",
      "parameters",
    ]);
    expect(handle.doc()?.types).toHaveLength(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it("sanitizes direct changes and history for disabled extensions", () => {
    const handle = createJsonDocHandle({
      initial: empty(),
      capabilities: {
        disabledExtensions: ["colors"],
      },
    });

    handle.change((draft) => {
      draft.types.push({
        id: "Color1",
        iconSlug: "circle",
        displayColor: "#FF0000",
        elements: [{ id: "x", type: "real" }],
      });
      draft.places.push({
        id: "Place1",
        colorId: "Color1",
        dynamicsEnabled: true,
        x: 0,
        y: 0,
      });
    });

    expect(handle.doc()?.types).toEqual([]);
    expect(handle.doc()?.places[0]).toMatchObject({
      colorId: null,
      dynamicsEnabled: false,
    });

    expect(handle.history?.undo()).toBe(true);
    expect(handle.doc()?.types).toEqual([]);
    expect(handle.doc()?.places).toEqual([]);

    expect(handle.history?.redo()).toBe(true);
    expect(handle.doc()?.types).toEqual([]);
    expect(handle.doc()?.places[0]).toMatchObject({
      colorId: null,
      dynamicsEnabled: false,
    });
  });

  const kernelCode = "export default TransitionKernel(() => ({}));";
  const transitionTo = (placeId: string): SDCPN["transitions"][number] => ({
    id: "Transition1",
    inputArcs: [],
    outputArcs: [{ placeId, weight: 1 }],
    lambdaType: "predicate",
    lambdaCode: "",
    transitionKernelCode: kernelCode,
    x: 0,
    y: 0,
  });

  // The pass after a change cannot be left out when no extension is
  // disabled: it is also what removes code a transition cannot have.
  it("drops the kernel a direct change writes on a transition with no coloured output place, with every extension enabled", () => {
    const handle = createJsonDocHandle({ initial: empty() });

    handle.change((draft) => {
      draft.places.push({
        id: "Place1",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
      draft.transitions.push(transitionTo("Place1"));
    });

    expect(handle.doc()?.transitions[0]?.transitionKernelCode).toBe("");
  });

  it("settles the transitions of a direct change against the places that change leaves", () => {
    const handle = createJsonDocHandle({ initial: coloured() });

    // A coloured place arrives with the arc that reaches it.
    handle.change((draft) => {
      draft.places.push({
        id: "Place2",
        colorId: "Color1",
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
      draft.transitions.push(transitionTo("Place2"));
    });
    expect(handle.doc()?.transitions[0]?.transitionKernelCode).toBe(kernelCode);

    // The place leaves and the arc stays.
    handle.change((draft) => {
      draft.places.pop();
    });
    expect(handle.doc()?.transitions[0]?.transitionKernelCode).toBe("");

    // It comes back with a kernel for the transition, in one change.
    handle.change((draft) => {
      draft.places.push({
        id: "Place2",
        colorId: "Color1",
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
      draft.transitions[0]!.transitionKernelCode = kernelCode;
    });
    expect(handle.doc()?.transitions[0]?.transitionKernelCode).toBe(kernelCode);
  });
});

describe("createJsonDocHandle changes a mergeable document could not take", () => {
  it("refuses a change that replaces a list or sets a value to undefined, leaving the document as it was", () => {
    const handle = createJsonDocHandle({ initial: coloured() });
    const before = handle.doc();
    const listener = vi.fn();
    handle.subscribe(listener);

    expect(() =>
      handle.change((draft) => {
        draft.places = draft.places.map((place) => ({ ...place, x: 10 }));
      }),
    ).toThrow("the list at `places` was replaced");
    expect(() =>
      handle.change((draft) => {
        draft.places[0]!.visualizerCode = undefined;
      }),
    ).toThrow("`places/0/visualizerCode` was set to `undefined`");

    expect(handle.doc()).toBe(before);
    expect(listener).not.toHaveBeenCalled();
  });

  it("takes changes that edit lists in place and add new ones", () => {
    const handle = createJsonDocHandle({ initial: coloured() });
    handle.change((draft) => {
      draft.places[0]!.x = 10;
      draft.places[0]!.dynamics!.splice(0, 1);
      draft.scenarios ??= [];
      delete draft.places[0]!.visualizerCode;
    });
    expect(handle.doc()?.places[0]).toMatchObject({ x: 10, dynamics: [] });
  });
});

describe("createPetrinaut", () => {
  it("observes its handle only while a resource has subscribers", () => {
    const sourceHandle = createJsonDocHandle({ initial: empty() });
    const unsubscribe = vi.fn();
    const subscribe = vi.fn(() => unsubscribe);
    const handle: PetrinautDocHandle = {
      ...sourceHandle,
      subscribe,
    };

    const instance = createPetrinaut({ document: handle });
    expect(subscribe).not.toHaveBeenCalled();

    const stopReadingDefinition = instance.definition.subscribe(() => {});
    expect(subscribe).toHaveBeenCalledOnce();
    stopReadingDefinition();
    expect(unsubscribe).toHaveBeenCalledOnce();

    const stopReadingPatches = instance.patches.subscribe(() => {});
    expect(subscribe).toHaveBeenCalledTimes(2);
    stopReadingPatches();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });

  it("exposes the current definition through a ReadableStore", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const instance = createPetrinaut({ document: handle });

    expect(instance.definition.get()).toEqual(empty());

    const seen: SDCPN[] = [];
    const off = instance.definition.subscribe((value) => seen.push(value));

    instance.mutations.addType({
      id: "Color1",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });

    expect(instance.definition.get().types).toHaveLength(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.types).toHaveLength(1);

    off();
  });

  it("forwards patches through the patches event stream", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const instance = createPetrinaut({ document: handle });

    const seenPatches: number[] = [];
    instance.patches.subscribe((patches) => seenPatches.push(patches.length));

    instance.mutations.addType({
      id: "Color1",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });

    expect(seenPatches.length).toBeGreaterThan(0);
    expect(seenPatches[0]).toBeGreaterThan(0);
  });

  it("ignores mutations when readonly", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const instance = createPetrinaut({ document: handle, readonly: true });

    instance.mutations.addType({
      id: "Color1",
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });

    expect(instance.definition.get().types).toHaveLength(0);
  });

  it("derives readonly and extension settings from handle capabilities", () => {
    const handle = createJsonDocHandle({
      initial: empty(),
      capabilities: {
        readonly: true,
        disabledExtensions: [
          "colors",
          "stochasticity",
          "dynamics",
          "parameters",
        ],
      },
    });
    const instance = createPetrinaut({ document: handle });

    expect(instance.readonly).toBe(true);
    expect(instance.extensions).toEqual({
      colors: false,
      stochasticity: false,
      dynamics: false,
      parameters: false,
      components: true,
    });
  });

  it("disables dynamics whenever colors are disabled", () => {
    const handle = createJsonDocHandle({
      initial: empty(),
      capabilities: {
        disabledExtensions: ["colors"],
      },
    });
    const instance = createPetrinaut({ document: handle });

    expect(instance.capabilities.disabledExtensions).toEqual([
      "colors",
      "dynamics",
    ]);
    expect(instance.extensions).toEqual({
      colors: false,
      stochasticity: true,
      dynamics: false,
      parameters: true,
      components: true,
    });
  });

  it("exposes sanitized definitions from capability-restricted handles", async () => {
    const source = coloured();
    const subscribers = new Set<(event: DocChangeEvent) => void>();
    let upstreamSubscriptions = 0;
    const handle: PetrinautDocHandle = {
      id: "external-doc",
      capabilities: { disabledExtensions: ["colors"] },
      state: createReadableStore("ready"),
      whenReady: () => Promise.resolve(),
      doc: () => source,
      change(fn) {
        fn(source);
        for (const subscriber of subscribers) {
          subscriber({ next: source, source: "local" });
        }
      },
      subscribe(listener) {
        upstreamSubscriptions += 1;
        subscribers.add(listener);
        return () => {
          upstreamSubscriptions -= 1;
          subscribers.delete(listener);
        };
      },
    };
    const instance = createPetrinaut({ document: handle });

    expect(upstreamSubscriptions).toBe(0);
    expect(instance.definition.get()).toMatchObject({
      types: [],
      differentialEquations: [],
      places: [
        {
          colorId: null,
          dynamicsEnabled: false,
        },
      ],
    });
    expect(instance.definition.get().scenarios?.[0]?.initialState).toEqual({
      type: "per_place",
      content: { Place1: "2" },
    });
    expect(source.types).toHaveLength(1);

    await instance.commands.applyAutoLayout();
    expect(source.types).toEqual([]);
    expect(source.places[0]).toMatchObject({
      colorId: null,
      dynamicsEnabled: false,
    });

    instance.dispose();
    expect(upstreamSubscriptions).toBe(0);
  });
});

describe("PetrinautDocHandle history", () => {
  const addType = (id: string) => (draft: SDCPN) => {
    draft.types.push({
      id,
      iconSlug: "circle",
      displayColor: "#FF0000",
      elements: [],
    });
  };

  it("is present on createJsonDocHandle and starts empty", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    expect(handle.history).toBeDefined();
    expect(handle.history?.canUndo.get()).toBe(false);
    expect(handle.history?.canRedo.get()).toBe(false);
    expect(handle.history?.entries.get()).toHaveLength(1);
    expect(handle.history?.currentIndex.get()).toBe(0);
  });

  it("is omitted when historyLimit is 0", () => {
    const handle = createJsonDocHandle({ initial: empty(), historyLimit: 0 });
    expect(handle.history).toBeUndefined();
    handle.change(addType("Color1"));
    expect(handle.doc()?.types.map((type) => type.id)).toEqual(["Color1"]);
  });

  it("undoes a single mutation", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    handle.change(addType("Color1"));
    expect(handle.doc()?.types).toHaveLength(1);
    expect(handle.history?.canUndo.get()).toBe(true);

    const undone = handle.history?.undo();
    expect(undone).toBe(true);
    expect(handle.doc()?.types).toHaveLength(0);
    expect(handle.history?.canUndo.get()).toBe(false);
    expect(handle.history?.canRedo.get()).toBe(true);
  });

  it("redoes after undoing", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    handle.change(addType("Color1"));
    handle.history?.undo();
    expect(handle.doc()?.types).toHaveLength(0);

    const redone = handle.history?.redo();
    expect(redone).toBe(true);
    expect(handle.doc()?.types).toHaveLength(1);
  });

  it("truncates the redo stack on a new mutation after undo", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    handle.change(addType("Color1"));
    handle.change(addType("Color2"));
    handle.history?.undo();
    expect(handle.history?.canRedo.get()).toBe(true);

    handle.change(addType("Color3"));
    expect(handle.history?.canRedo.get()).toBe(false);
    expect(handle.doc()?.types.map((t) => t.id)).toEqual(["Color1", "Color3"]);
  });

  it("emits change events with patches when undoing or redoing", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const events: number[] = [];
    handle.subscribe((event) => events.push(event.patches?.length ?? 0));

    handle.change(addType("Color1"));
    handle.history?.undo();
    handle.history?.redo();

    expect(events).toHaveLength(3);
    expect(events.every((n) => n > 0)).toBe(true);
  });

  it("names the history entry an undo, a redo or a jump put the document at, and none on an edit", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const restored: (number | undefined)[] = [];
    handle.subscribe((event) => restored.push(event.restored?.index));

    handle.change(addType("Color1"));
    handle.change(addType("Color2"));
    handle.history?.undo();
    handle.history?.undo();
    handle.history?.redo();
    handle.history?.goToIndex(2);
    handle.change(addType("Color3"));

    expect(restored).toEqual([undefined, undefined, 1, 0, 1, 2, undefined]);
    expect(handle.history?.currentIndex.get()).toBe(3);
  });

  it("joins changes in a row with the same group into one entry, undone together", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    const typeIds = () => handle.doc()?.types.map((type) => type.id);

    handle.change(addType("Color1"), { group: "turn-1" });
    handle.change(addType("Color2"), { group: "turn-1" });
    handle.change(addType("Color3"), { group: "turn-2" });
    handle.change(addType("Color4"));
    handle.change(addType("Color5"), { group: "turn-2" });

    expect(
      handle.history?.entries
        .get()
        .map((entry) => entry.changes?.map((change) => change.group)),
    ).toEqual([
      undefined,
      ["turn-1", "turn-1"],
      ["turn-2"],
      [undefined],
      ["turn-2"],
    ]);

    handle.history?.goToIndex(1);
    expect(typeIds()).toEqual(["Color1", "Color2"]);
    handle.history?.undo();
    expect(typeIds()).toEqual([]);
    handle.history?.redo();
    expect(typeIds()).toEqual(["Color1", "Color2"]);
  });

  it("starts a new entry for a change of the group after an undo", () => {
    const handle = createJsonDocHandle({ initial: empty() });

    handle.change(addType("Color1"), { group: "turn-1" });
    handle.change(addType("Color2"), { group: "turn-1" });
    handle.history?.undo();
    handle.history?.redo();
    handle.change(addType("Color3"), { group: "turn-1" });
    handle.history?.undo();

    expect(handle.history?.entries.get()).toHaveLength(3);
    expect(handle.doc()?.types.map((type) => type.id)).toEqual([
      "Color1",
      "Color2",
    ]);
  });

  it("supports goToIndex jumping forward and backward", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    handle.change(addType("Color1"));
    handle.change(addType("Color2"));
    handle.change(addType("Color3"));
    expect(handle.doc()?.types).toHaveLength(3);

    handle.history?.goToIndex(1);
    expect(handle.doc()?.types.map((t) => t.id)).toEqual(["Color1"]);

    handle.history?.goToIndex(3);
    expect(handle.doc()?.types.map((t) => t.id)).toEqual([
      "Color1",
      "Color2",
      "Color3",
    ]);

    handle.history?.goToIndex(0);
    expect(handle.doc()?.types).toHaveLength(0);
  });

  it("respects historyLimit by dropping oldest entries", () => {
    const handle = createJsonDocHandle({ initial: empty(), historyLimit: 2 });
    handle.change(addType("Color1"));
    handle.change(addType("Color2"));
    handle.change(addType("Color3"));

    // Stack capped at 2 entries; cursor is at the latest.
    expect(handle.history?.entries.get().length).toBe(3); // initial + 2 retained
    expect(handle.history?.canRedo.get()).toBe(false);
    expect(handle.doc()?.types.map((t) => t.id)).toEqual([
      "Color1",
      "Color2",
      "Color3",
    ]);

    // Undoing twice rolls back the two retained entries.
    handle.history?.undo();
    handle.history?.undo();
    expect(handle.history?.canUndo.get()).toBe(false);
    expect(handle.doc()?.types.map((t) => t.id)).toEqual(["Color1"]);
  });

  it("clear() drops the history stack", () => {
    const handle = createJsonDocHandle({ initial: empty() });
    handle.change(addType("Color1"));
    handle.history?.clear();
    expect(handle.history?.canUndo.get()).toBe(false);
    expect(handle.history?.entries.get()).toHaveLength(1);
    expect(handle.doc()?.types).toHaveLength(1); // doc state unchanged
  });
});
