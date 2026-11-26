import { describe, expect, test } from "vitest";

import {
  parseClipboardPayload,
  serializeSelection,
} from "../clipboard/serialize";
import {
  hashPetrinautDocument,
  petrinautNonSemanticParts,
} from "../document/hash-petrinaut-document";
import { toPetrinautId } from "../document/petrinaut-id";
import { parseSDCPNDocument } from "../file-format/parse-sdcpn-file";
import { serializeSDCPN } from "../file-format/serialize-sdcpn";
import { createJsonDocHandle } from "../handle";
import { createPetrinaut } from "../instance/instance";

import type { SDCPN } from "../types/sdcpn";

const idOf = toPetrinautId;

/**
 * Supply ─▶ Load ─▶ Buffer ─▶ Unload ─▶ Stock
 *
 * line
 * ├── Supply
 * └── station
 *     ├── Load
 *     └── Buffer
 */
const lineNet: SDCPN = {
  places: [
    {
      id: "supply",
      name: "Supply",
      colorId: null,
      dynamicsEnabled: false,
      groupId: "line",
      x: 0,
      y: 0,
    },
    {
      id: "buffer",
      name: "Buffer",
      colorId: null,
      dynamicsEnabled: false,
      groupId: "station",
      x: 400,
      y: 0,
    },
    {
      id: "stock",
      name: "Stock",
      colorId: null,
      dynamicsEnabled: false,
      x: 800,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "load",
      name: "Load",
      inputArcs: [{ placeId: "supply", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "buffer", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      groupId: "station",
      x: 200,
      y: 0,
    },
    {
      id: "unload",
      name: "Unload",
      inputArcs: [{ placeId: "buffer", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "stock", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 600,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  groups: [
    { id: "line", name: "Line" },
    { id: "station", name: "Station", groupId: "line" },
  ],
};

const createInstance = (initial: SDCPN = lineNet) =>
  createPetrinaut({
    document: createJsonDocHandle({
      initial: JSON.parse(JSON.stringify(initial)) as SDCPN,
    }),
  });

const groupsOf = (sdcpn: SDCPN) =>
  (sdcpn.groups ?? []).map(({ id, name, groupId }) => ({ id, name, groupId }));

const groupOfNode = (sdcpn: SDCPN, id: string) =>
  [...sdcpn.places, ...sdcpn.transitions].find((node) => node.id === idOf(id))
    ?.groupId;

describe("group mutations", () => {
  test("the document handle converts group ids and the pointers to them", () => {
    const { definition } = createInstance();

    expect(groupsOf(definition.get())).toEqual([
      { id: idOf("line"), name: "Line", groupId: undefined },
      { id: idOf("station"), name: "Station", groupId: idOf("line") },
    ]);
    expect(groupOfNode(definition.get(), "buffer")).toBe(idOf("station"));
  });

  test("addGroup groups nodes, nested where they all are", () => {
    const instance = createInstance();

    instance.mutations.addGroup({
      id: "out",
      members: [
        { type: "place", id: "stock" },
        { type: "transition", id: "unload" },
      ],
    });
    instance.mutations.addGroup({
      id: "inner",
      name: "Inner",
      description: "The buffer alone",
      members: [{ type: "place", id: "buffer" }],
    });

    const sdcpn = instance.definition.get();
    expect(sdcpn.groups).toEqual([
      { id: idOf("line"), name: "Line" },
      { id: idOf("station"), name: "Station", groupId: idOf("line") },
      { id: idOf("out"), name: "Group 1" },
      {
        id: idOf("inner"),
        name: "Inner",
        groupId: idOf("station"),
        description: "The buffer alone",
      },
    ]);
    expect(groupOfNode(sdcpn, "stock")).toBe(idOf("out"));
    expect(groupOfNode(sdcpn, "buffer")).toBe(idOf("inner"));
  });

  test("addGroup names an unknown member as the caller wrote it", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.addGroup({
        id: "g",
        members: [{ type: "place", id: "missing" }],
      }),
    ).toThrow("Place ID `missing` does not exist in the target net.");
  });

  test("updateGroup renames a group and describes it, and takes nothing else", () => {
    const instance = createInstance();

    instance.mutations.updateGroup({
      groupId: "station",
      update: { name: "Station A", description: "The first station" },
    });
    expect(instance.definition.get().groups![1]).toEqual({
      id: idOf("station"),
      name: "Station A",
      groupId: idOf("line"),
      description: "The first station",
    });

    expect(() =>
      instance.mutations.updateGroup({
        groupId: "station",
        update: { name: "  " },
      }),
    ).toThrow();
    // Whether a group is drawn collapsed is the editor's to remember.
    expect(() =>
      instance.mutations.updateGroup({
        groupId: "station",
        update: { collapsed: true } as never,
      }),
    ).toThrow();
  });

  test("ungroup keeps what the group held", () => {
    const instance = createInstance();

    instance.mutations.ungroup({ groupId: "station" });

    const sdcpn = instance.definition.get();
    expect(groupsOf(sdcpn)).toEqual([
      { id: idOf("line"), name: "Line", groupId: undefined },
    ]);
    expect(groupOfNode(sdcpn, "buffer")).toBe(idOf("line"));
    expect(sdcpn.places).toHaveLength(3);
  });

  test("moveToGroup moves members and refuses a cycle", () => {
    const instance = createInstance();

    instance.mutations.moveToGroup({
      members: [{ type: "transition", id: "unload" }],
      groupId: "station",
    });
    expect(groupOfNode(instance.definition.get(), "unload")).toBe(
      idOf("station"),
    );

    expect(() =>
      instance.mutations.moveToGroup({
        members: [{ type: "group", id: "line" }],
        groupId: "station",
      }),
    ).toThrow("Group ID `line` cannot move into itself");

    instance.mutations.moveToGroup({
      members: [{ type: "group", id: "station" }],
      groupId: null,
    });
    expect(groupsOf(instance.definition.get())).toEqual([
      { id: idOf("line"), name: "Line", groupId: undefined },
      { id: idOf("station"), name: "Station", groupId: undefined },
    ]);
  });

  test("a node is added to a group the net has", () => {
    const instance = createInstance();

    instance.mutations.addPlace({
      id: "spare",
      name: "Spare",
      colorId: null,
      dynamicsEnabled: false,
      groupId: "station",
      x: 0,
      y: 0,
    });
    expect(groupOfNode(instance.definition.get(), "spare")).toBe(
      idOf("station"),
    );

    expect(() =>
      instance.mutations.addPlace({
        id: "lost",
        name: "Lost",
        colorId: null,
        dynamicsEnabled: false,
        groupId: "nowhere",
        x: 0,
        y: 0,
      }),
    ).toThrow("Group ID `nowhere` does not exist in the target net.");
  });

  test("an update of a node cannot move it between groups", () => {
    const instance = createInstance();

    expect(() =>
      instance.mutations.updatePlace({
        placeId: "stock",
        update: { groupId: "line" } as never,
      }),
    ).toThrow();
  });

  test("removing the last node of a group removes the group", () => {
    const instance = createInstance();

    instance.mutations.removePlace({ placeId: "buffer" });
    expect(groupsOf(instance.definition.get())).toHaveLength(2);

    instance.mutations.removeTransition({ transitionId: "load" });
    expect(groupsOf(instance.definition.get())).toEqual([
      { id: idOf("line"), name: "Line", groupId: undefined },
    ]);
  });

  test("deleting a group deletes every node in it, and the arcs onto them", () => {
    const instance = createInstance();

    instance.mutations.deleteItemsByIds({
      items: [{ type: "group", id: "line" }],
    });

    const sdcpn = instance.definition.get();
    expect(sdcpn.groups).toBeUndefined();
    expect(sdcpn.places.map(({ name }) => name)).toEqual(["Stock"]);
    expect(sdcpn.transitions).toEqual([
      expect.objectContaining({
        name: "Unload",
        inputArcs: [],
        outputArcs: [{ placeId: idOf("stock"), weight: 1 }],
      }),
    ]);
  });

  test("groups of a component are edited through its id", () => {
    const instance = createInstance({
      ...lineNet,
      groups: undefined,
      places: lineNet.places.map(({ groupId: _groupId, ...place }) => place),
      transitions: lineNet.transitions.map(
        ({ groupId: _groupId, ...transition }) => transition,
      ),
      components: [
        {
          id: "cell",
          name: "Cell",
          places: [
            {
              id: "inside",
              name: "Inside",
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
      ],
    });

    instance.mutations.addGroup({
      id: "g",
      members: [{ type: "place", id: "inside" }],
      targetComponentId: "cell",
    });

    const sdcpn = instance.definition.get();
    expect(sdcpn.groups).toBeUndefined();
    expect(sdcpn.components![0]!.groups).toEqual([
      { id: idOf("g"), name: "Group 1" },
    ]);
    expect(sdcpn.components![0]!.places[0]!.groupId).toBe(idOf("g"));
  });
});

describe("groups in the file format", () => {
  test("a document with groups exports and imports as it was", () => {
    const { definition } = createInstance();
    const sdcpn = definition.get();

    for (const format of ["yaml", "json"] as const) {
      const text = serializeSDCPN({
        petriNetDefinition: sdcpn,
        title: "Line",
        format,
      });
      const imported = parseSDCPNDocument(text);
      expect(imported.ok).toBe(true);
      if (imported.ok) {
        // Import adds the title and the lists a file may leave out.
        expect(imported.sdcpn).toMatchObject(sdcpn);
        expect(imported.sdcpn.groups).toEqual(sdcpn.groups);
      }
    }
  });

  test("groups are written before the nodes that name them", () => {
    const { definition } = createInstance();

    const text = serializeSDCPN({
      petriNetDefinition: definition.get(),
      title: "Line",
    });

    expect(text.indexOf("\ngroups:")).toBeGreaterThan(-1);
    expect(text.indexOf("\ngroups:")).toBeLessThan(text.indexOf("\nplaces:"));
  });

  test("a file holds nothing of how a group is drawn", () => {
    const imported = parseSDCPNDocument(
      JSON.stringify({
        version: 1,
        title: "Line",
        places: [{ id: "p", name: "P", groupId: "g" }],
        transitions: [],
        // A key an editor's view state might be mistaken for.
        groups: [{ id: "g", name: "G", collapsed: true }],
      }),
    );

    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.sdcpn.groups).toEqual([{ id: idOf("g"), name: "G" }]);
      expect(imported.sdcpn.places[0]!.groupId).toBe(idOf("g"));
    }
  });

  test("an export without visual information keeps the groups", () => {
    const instance = createInstance();

    const text = serializeSDCPN({
      petriNetDefinition: instance.definition.get(),
      title: "Line",
      removeVisualInfo: true,
      format: "json",
    });
    const written = JSON.parse(text) as SDCPN;

    expect(written.groups).toEqual([
      { id: idOf("line"), name: "Line" },
      { id: idOf("station"), name: "Station", groupId: idOf("line") },
    ]);
    expect(written.places[0]!.groupId).toBe(idOf("line"));
  });

  test("groups do not change the hash of what the net simulates", () => {
    const grouped = createInstance().definition.get();
    const instance = createInstance();
    instance.mutations.ungroup({ groupId: "station" });
    instance.mutations.ungroup({ groupId: "line" });
    const flat = instance.definition.get();

    expect(flat.groups).toBeUndefined();
    expect(hashPetrinautDocument(grouped)).not.toBe(
      hashPetrinautDocument(flat),
    );
    expect(
      hashPetrinautDocument(grouped, { exclude: petrinautNonSemanticParts }),
    ).toBe(hashPetrinautDocument(flat, { exclude: petrinautNonSemanticParts }));
  });
});

describe("groups on the clipboard", () => {
  test("a copied group is pasted as a new group with copies of its nodes", () => {
    const instance = createInstance();
    const sdcpn = instance.definition.get();

    const payload = serializeSelection(
      sdcpn,
      new Map([[idOf("line"), { type: "group", id: idOf("line") }]]),
      null,
    );
    expect(payload.data.places.map(({ name }) => name)).toEqual([
      "Supply",
      "Buffer",
    ]);
    expect(payload.data.groups?.map(({ name }) => name)).toEqual([
      "Line",
      "Station",
    ]);

    const parsed = parseClipboardPayload(JSON.stringify(payload))!;
    instance.commands.applyClipboardPaste({ payload: parsed });

    const pasted = instance.definition.get();
    expect(pasted.places).toHaveLength(5);
    expect(groupsOf(pasted)).toHaveLength(4);
    const [line, station] = pasted.groups!.slice(2);
    expect(line).toEqual({ id: line!.id, name: "Line" });
    expect(station).toEqual({
      id: station!.id,
      name: "Station",
      groupId: line!.id,
    });
    expect(line!.id).not.toBe(idOf("line"));
    expect(pasted.places.at(-1)!.groupId).toBe(station!.id);
    expect(pasted.transitions.at(-1)!.groupId).toBe(station!.id);
  });

  test("a copied node is pasted into the group of its original", () => {
    const instance = createInstance();

    const payload = serializeSelection(
      instance.definition.get(),
      new Map([[idOf("buffer"), { type: "place", id: idOf("buffer") }]]),
      null,
    );
    instance.commands.applyClipboardPaste({ payload });

    expect(instance.definition.get().places.at(-1)!.groupId).toBe(
      idOf("station"),
    );
  });

  test("a node pasted into a net without its group is in no group", () => {
    const source = createInstance();
    const target = createInstance({
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    });

    const payload = serializeSelection(
      source.definition.get(),
      new Map([[idOf("buffer"), { type: "place", id: idOf("buffer") }]]),
      null,
    );
    target.commands.applyClipboardPaste({ payload });

    const [pasted] = target.definition.get().places;
    expect(Object.hasOwn(pasted!, "groupId")).toBe(false);
    expect(target.definition.get().groups).toBeUndefined();
  });
});

describe("converting a group to a component", () => {
  test("puts an instance of a new component where the group was", () => {
    const instance = createInstance();

    const { componentId, instanceIds } =
      instance.commands.convertGroupToComponent({ groupId: "station" });

    const sdcpn = instance.definition.get();
    expect(sdcpn.components).toEqual([
      expect.objectContaining({ id: componentId, name: "Station" }),
    ]);
    // The instance takes the place of the group, in the group around it.
    expect(
      sdcpn.componentInstances!.map(({ id, name, groupId }) => [
        id,
        name,
        groupId,
      ]),
    ).toEqual([[instanceIds[0], "Station", idOf("line")]]);
    expect(groupsOf(sdcpn)).toEqual([
      { id: idOf("line"), name: "Line", groupId: undefined },
    ]);
    // Supply, which Load took from, stays and is fused with a port of the
    // instance. Buffer, which Unload takes from, is a port that Unload reaches.
    expect(sdcpn.fusions!.map(({ name }) => name)).toEqual(["Supply"]);
    expect(
      sdcpn.transitions.find(({ name }) => name === "Unload")!.inputArcs,
    ).toEqual([
      {
        weight: 1,
        type: "standard",
        endpoint: {
          kind: "componentPort",
          componentInstanceId: instanceIds[0],
          portPlaceId: idOf("buffer"),
        },
      },
    ]);
  });

  test("is refused where the copies would share a place inside the group", () => {
    const instance = createInstance();

    expect(() =>
      instance.commands.convertGroupToComponent({
        groupId: "line",
        copies: 2,
      }),
    ).toThrow(
      "With several copies it would act on Buffer in every copy at once",
    );
    expect(instance.definition.get().components).toBeUndefined();
  });

  test("is refused in an editor that only composes", () => {
    const composing = createPetrinaut({
      document: createJsonDocHandle({
        initial: JSON.parse(JSON.stringify(lineNet)) as SDCPN,
      }),
      rules: { edit: "compose" },
    });
    expect(() =>
      composing.commands.convertGroupToComponent({ groupId: "station" }),
    ).toThrow("it makes no component of its own");
  });
});
