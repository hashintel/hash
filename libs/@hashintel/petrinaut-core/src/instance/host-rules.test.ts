import { describe, expect, it } from "vitest";

import { logistics } from "../composition/libraries.test-helpers";
import { createJsonDocHandle } from "../handle/json-doc-handle/create-json-doc-handle";
import { composesOnly, sameRules } from "./host-rules";
import { createPetrinaut } from "./instance";

import type { Library } from "../composition/libraries";
import type { ComponentReference, SDCPN } from "../types/sdcpn";

const warehouse: Library = {
  id: "@hashintel/warehouse",
  name: "Warehouse",
  components: [
    {
      id: "Packer",
      ports: [
        { id: "Orders", direction: "in" },
        { id: "Parcels", direction: "out" },
      ],
    },
  ],
};
/** A library the document's host knows and does not offer. */
const depot: Library = { ...warehouse, id: "@hashintel/depot", name: "Depot" };
const packer: ComponentReference = { from: warehouse.id, id: "Packer" };
const own: ComponentReference = { id: "Own" };

const instanceOf = (id: string, component: ComponentReference) => ({
  id,
  component,
  parameterValues: {},
  x: 0,
  y: 0,
});

/** A document with a place, and a component of its own beside the libraries' components. */
const initial = (): SDCPN => ({
  places: [
    {
      id: "Buffer",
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
  components: [
    {
      id: "Own",
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
  ],
});

const resolveImport = (id: string) =>
  [warehouse, depot].find((library) => library.id === id);

const compose = (document: SDCPN = initial()) =>
  createPetrinaut({
    document: createJsonDocHandle({ initial: document }),
    resolveImport,
    libraries: [warehouse.id],
    rules: { edit: "compose" },
  });

const onlyComposes =
  "This editor only places and connects the components it is given.";

describe("an instance that only composes", () => {
  it("places, wires, arranges and removes instances of what the host offers", () => {
    const { mutations, definition } = compose();

    mutations.addComponentInstance(instanceOf("PackerA", packer));
    mutations.addComponentInstance(instanceOf("PackerB", packer));
    mutations.addFusion({
      id: "Belt",
      members: [
        {
          kind: "componentPort",
          componentInstanceId: "PackerA",
          portPlaceId: "Parcels",
        },
        {
          kind: "componentPort",
          componentInstanceId: "PackerB",
          portPlaceId: "Orders",
        },
      ],
    });
    mutations.renameEntity({
      kind: "componentInstance",
      id: "PackerA",
      to: "First",
    });
    mutations.renameEntity({ kind: "fusion", id: "Belt", to: "Conveyor" });
    mutations.commitNodePositions({
      commits: [
        {
          id: "First",
          itemType: "componentInstance",
          position: { x: 40, y: 0 },
        },
      ],
    });

    expect(definition.get().componentInstances).toMatchObject([
      { id: "First", x: 40 },
      { id: "PackerB" },
    ]);
    expect(definition.get().fusions).toMatchObject([
      {
        id: "Conveyor",
        members: [
          { componentInstanceId: "First", portPlaceId: "Parcels" },
          { componentInstanceId: "PackerB", portPlaceId: "Orders" },
        ],
      },
    ]);

    mutations.deleteItemsByIds({
      items: [
        { type: "fusion", id: "Conveyor" },
        { type: "componentInstance", id: "PackerB" },
      ],
    });
    expect(definition.get().fusions).toBeUndefined();
    expect(definition.get().componentInstances).toHaveLength(1);
  });

  it("moves what the document already holds, by either position mutation", () => {
    const { mutations, definition } = compose();

    mutations.updatePlacePosition({
      placeId: "Buffer",
      position: { x: 10, y: 20 },
    });
    mutations.commitNodePositions({
      commits: [
        { id: "Buffer", itemType: "place", position: { x: 30, y: 20 } },
      ],
    });

    expect(definition.get().places[0]).toMatchObject({ x: 30, y: 20 });
  });

  it("refuses what changes a net, naming the mutation", () => {
    const { mutations, definition } = compose();
    const before = definition.get();

    expect(() =>
      mutations.addPlace({
        id: "Extra",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      }),
    ).toThrow(`${onlyComposes} Refused: \`addPlace\`.`);
    expect(() => mutations.removeComponent({ componentId: "Own" })).toThrow(
      onlyComposes,
    );
    expect(() =>
      mutations.deleteItemsByIds({ items: [{ type: "place", id: "Buffer" }] }),
    ).toThrow(onlyComposes);
    expect(definition.get()).toBe(before);
  });

  it("gives another id to nothing but an instance or a fusion", () => {
    const { mutations, mutationRefusal, definition } = compose();
    const before = definition.get();

    expect(() =>
      mutations.renameEntity({ kind: "place", id: "Buffer", to: "Store" }),
    ).toThrow(`${onlyComposes} Refused: \`renameEntity\`.`);
    expect(
      mutationRefusal("renameEntity", {
        kind: "component",
        id: "Own",
        to: "Mine",
      }),
    ).toBe(onlyComposes);
    expect(
      mutationRefusal("renameEntity", {
        kind: "fusion",
        id: "Belt",
        to: "Conveyor",
      }),
    ).toBeNull();
    expect(definition.get()).toBe(before);
  });

  it("refuses an instance of a component of the document", () => {
    const { mutations } = compose();
    mutations.addComponentInstance(instanceOf("PackerA", packer));

    expect(() =>
      mutations.addComponentInstance(instanceOf("PackerB", own)),
    ).toThrow(onlyComposes);
    expect(() =>
      mutations.updateComponentInstance({
        instanceId: "PackerA",
        update: { component: own },
      }),
    ).toThrow(onlyComposes);
  });

  it("refuses an instance of a component of a library that is not on offer, though the document imports it", () => {
    const { mutations, mutationRefusal } = compose({
      ...initial(),
      imports: [{ id: depot.id }],
    });
    const fromDepot = instanceOf("PackerA", { from: depot.id, id: "Packer" });

    expect(mutationRefusal("addComponentInstance", fromDepot)).toBe(
      onlyComposes,
    );
    expect(() => mutations.addComponentInstance(fromDepot)).toThrow(
      onlyComposes,
    );
  });

  it("composes the root net alone", () => {
    const { mutations, definition } = compose();

    expect(() =>
      mutations.addComponentInstance({
        ...instanceOf("PackerA", packer),
        targetComponentId: "Own",
      }),
    ).toThrow(onlyComposes);
    expect(definition.get().components).toHaveLength(1);
  });

  it("leaves a malformed input to the mutation, which says what is wrong", () => {
    const { mutations } = compose();

    expect(() => mutations.deleteItemsByIds({} as never)).toThrow(/items/);
    expect(() => mutations.addComponentInstance(undefined as never)).toThrow();
    expect(() =>
      mutations.addComponentInstance(undefined as never),
    ).not.toThrow(TypeError);
  });

  it("refuses a paste", () => {
    expect(() =>
      compose().commands.applyClipboardPaste({ payload: {} as never }),
    ).toThrow("nothing can be pasted into it");
  });

  it("lays out the root net, and no component the document holds", async () => {
    const { commands, commandRefusal } = compose();

    expect(() =>
      commands.applyAutoLayout({ targetComponentId: "Own" }),
    ).toThrow("only places and connects the components it is given");
    expect(commandRefusal("applyAutoLayout", {})).toBeNull();
    await expect(commands.applyAutoLayout()).resolves.toBeDefined();
  });

  it("answers for one mutation without running it", () => {
    const { mutationRefusal, definition } = compose();

    expect(
      mutationRefusal("addComponentInstance", instanceOf("PackerA", packer)),
    ).toBeNull();
    expect(
      mutationRefusal("addComponentInstance", instanceOf("PackerA", own)),
    ).toBe(onlyComposes);
    expect(mutationRefusal("removeFusion", { fusionId: "Belt" })).toBeNull();
    expect(mutationRefusal("removeComponent", { componentId: "Own" })).toBe(
      onlyComposes,
    );
    expect(definition.get().componentInstances).toBeUndefined();
  });
});

describe("the implementation an instance that only composes chooses", () => {
  /** The logistics library again, which the document imports and the host does not offer. */
  const surplus: Library = { ...logistics, id: "@hashintel/surplus" };
  const scale: ComponentReference = { from: logistics.id, id: "Scale" };
  const belt: ComponentReference = { from: logistics.id, id: "Belt" };

  const composeLogistics = () =>
    createPetrinaut({
      document: createJsonDocHandle({
        initial: { ...initial(), imports: [{ id: surplus.id }] },
      }),
      resolveImport: (id) =>
        [logistics, surplus].find((library) => library.id === id),
      libraries: [logistics.id],
      rules: { edit: "compose" },
    });

  it("is a component of a library on offer, or the document's default again", () => {
    const { mutations, definition } = composeLogistics();
    const chosen = () =>
      definition.get().componentInstances?.[0]?.implementation;

    mutations.addComponentInstance({
      ...instanceOf("PackerA", scale),
      implementation: belt,
    });
    expect(chosen()).toEqual(belt);

    mutations.updateComponentInstance({
      instanceId: "PackerA",
      update: { implementation: undefined },
    });
    expect(chosen()).toBeUndefined();

    mutations.updateComponentInstance({
      instanceId: "PackerA",
      update: { implementation: belt },
    });
    expect(chosen()).toEqual(belt);

    // As an update that arrives as JSON clears it.
    mutations.updateComponentInstance({
      instanceId: "PackerA",
      update: { implementation: null },
    });
    expect(chosen()).toBeUndefined();
  });

  it.each<[string, ComponentReference]>([
    ["a component of the document", own],
    [
      "a component of a library that is not on offer, though the document imports it",
      { from: surplus.id, id: "Belt" },
    ],
  ])("is never %s", (_label, implementation) => {
    const { mutations, mutationRefusal, definition } = composeLogistics();
    mutations.addComponentInstance(instanceOf("PackerA", scale));
    const before = definition.get();
    const added = { ...instanceOf("PackerB", scale), implementation };
    const updated = { instanceId: "PackerA", update: { implementation } };

    expect(mutationRefusal("addComponentInstance", added)).toBe(onlyComposes);
    expect(() => mutations.addComponentInstance(added)).toThrow(onlyComposes);
    expect(mutationRefusal("updateComponentInstance", updated)).toBe(
      onlyComposes,
    );
    expect(() => mutations.updateComponentInstance(updated)).toThrow(
      onlyComposes,
    );
    expect(definition.get()).toBe(before);
  });

  it("is any component that can run where the rules leave everything to edit", () => {
    const { mutations, definition } = createPetrinaut({
      document: createJsonDocHandle({ initial: initial() }),
      resolveImport: () => logistics,
      libraries: [logistics.id],
    });

    mutations.addComponentInstance({
      ...instanceOf("PackerA", scale),
      implementation: own,
    });

    expect(definition.get().componentInstances).toHaveLength(1);
  });
});

describe("an instance the rules leave to edit everything", () => {
  it.each([
    ["no rules", undefined],
    ["rules that name none", {}],
    ['`edit: "all"`', { edit: "all" }],
  ] as const)("changes anything, with %s", (_label, given) => {
    const { mutations, definition, rules, mutationRefusal, commandRefusal } =
      createPetrinaut({
        document: createJsonDocHandle({ initial: initial() }),
        resolveImport,
        libraries: [warehouse.id],
        rules: given,
      });

    mutations.addComponentInstance(instanceOf("PackerB", own));

    expect(composesOnly(rules)).toBe(false);
    expect(definition.get().componentInstances).toHaveLength(1);
    expect(
      mutationRefusal("addPlace", { targetComponentId: "Own" }),
    ).toBeNull();
    expect(commandRefusal("applyClipboardPaste", {})).toBeNull();
  });
});

describe("the rules", () => {
  it("say whether they keep an instance to composing", () => {
    expect(composesOnly(compose().rules)).toBe(true);
    expect(composesOnly({ edit: "all" })).toBe(false);
    expect(composesOnly({})).toBe(false);
  });

  it("are the same when they say the same, in whatever object", () => {
    expect(sameRules({ edit: "compose" }, { edit: "compose" })).toBe(true);
    expect(sameRules({}, { edit: "all" })).toBe(true);
    expect(sameRules({ edit: "compose" }, {})).toBe(false);
  });
});
