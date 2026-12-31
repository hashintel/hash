/**
 * What the editor relies on from any document handle, checked on the two
 * there are: a net in memory, and one in an Automerge document.
 */
import { Repo } from "@automerge/automerge-repo/slim";
import { describe, expect, it, vi } from "vitest";

import {
  applyPatches,
  createJsonDocHandle,
  createPetrinaut,
  type DocChangeEvent,
  editNet,
  type NetPatch,
  normalizeSDCPN,
  type PetrinautDocHandle,
  type PetrinautHandleCapabilities,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import * as examples from "@hashintel/petrinaut-core/examples";

import { createAutomergeDocHandle } from "./create-automerge-doc-handle";
import { type NetDocument, netDocumentOf, withEveryList } from "./net-document";

type Open = (
  initial: SDCPN,
  capabilities?: PetrinautHandleCapabilities,
) => Promise<PetrinautDocHandle>;

const id = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";

const handles: Record<string, Open> = {
  "a JSON handle": async (initial, capabilities) =>
    createJsonDocHandle({ id, initial, capabilities }),
  "an Automerge handle": async (initial, capabilities) => {
    const document = await new Repo().create<NetDocument>(
      netDocumentOf({ title: "Net", definition: initial }),
    );
    return createAutomergeDocHandle({ id, document, capabilities }).handle;
  },
};

const place = (name: string, x = 0) => ({
  id: toPetrinautId(name),
  name,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y: 0,
});

const net = withEveryList(
  normalizeSDCPN({
    places: [place("A"), place("B", 1)],
    transitions: [],
  }),
);

const moveA = (handle: PetrinautDocHandle, x: number) =>
  handle.apply(
    editNet(handle.doc(), (draft) => {
      draft.places[0]!.x = x;
    }),
  );

const models = Object.entries(examples).flatMap(([name, example]) =>
  typeof example === "object" && "petriNetDefinition" in example
    ? [
        [
          name,
          withEveryList(normalizeSDCPN(example.petriNetDefinition)),
        ] as const,
      ]
    : [],
);

describe.each(Object.entries(handles))("%s", (_name, open) => {
  it("holds the net it was opened on, as the same object until it changes", async () => {
    const handle = await open(net);

    expect(handle.doc()).toEqual(net);
    expect(handle.doc()).toBe(handle.doc());
  });

  it("reports a change before `apply` returns, with the net and the version it made", async () => {
    const handle = await open(net);
    const events: DocChangeEvent[] = [];
    handle.subscribe((event) => events.push(event));
    const before = handle.doc();
    const patches = editNet(before, (draft) => {
      draft.places[0]!.x = 40;
    });

    const change = handle.apply(patches);

    expect(change).not.toBeNull();
    expect(events).toEqual([
      { source: "local", changes: [change], patches, next: handle.doc() },
    ]);
    expect(events[0]!.next).toBe(handle.doc());
    expect(handle.version()).toEqual([change!.id]);
    // The net before is as it was, and what did not change is shared.
    expect(before).toEqual(net);
    expect(handle.doc()).toEqual(applyPatches(before, patches));
    expect(handle.doc().places[1]).toBe(before.places[1]);
  });

  it("keeps who made a change and what they did", async () => {
    const handle = await open(net);
    const details = {
      author: { id: "someone", name: 'Ada "the first"' },
      action: "updatePlacePosition",
    };
    const patches = editNet(handle.doc(), (draft) => {
      draft.places[0]!.x = 40;
    });

    expect(handle.apply(patches, details)).toMatchObject(details);
    expect(handle.log!.changes.get().at(-1)).toMatchObject(details);
    expect(moveA(handle, 50)).not.toHaveProperty("author");
  });

  it("makes no change out of no patch", async () => {
    const handle = await open(net);
    const listener = vi.fn();
    handle.subscribe(listener);
    const version = handle.version();

    expect(handle.apply([])).toBeNull();
    expect(handle.version()).toEqual(version);
    expect(listener).not.toHaveBeenCalled();
  });

  it("throws for a patch on something it does not hold, and stays as it was", async () => {
    const handle = await open(net);
    const listener = vi.fn();
    handle.subscribe(listener);
    const version = handle.version();

    expect(() =>
      handle.apply([
        {
          op: "replace",
          path: ["places", place("A").id, "x"],
          previous: 0,
          value: 5,
        },
        { op: "replace", path: ["places", "gone", "x"], previous: 0, value: 5 },
      ]),
    ).toThrow("gone");

    expect(handle.doc()).toEqual(net);
    expect(handle.version()).toEqual(version);
    expect(listener).not.toHaveBeenCalled();
    expect(moveA(handle, 3)).not.toBeNull();
  });

  it("edits a text in place, and takes no edit made on another text", async () => {
    const path = ["places", place("A").id, "description"];
    const described = (description: string): SDCPN => ({
      ...net,
      places: [{ ...net.places[0]!, description }, net.places[1]!],
    });
    const handle = await open(described("Waiting 😀, then served"));
    const events: DocChangeEvent[] = [];
    handle.subscribe((event) => events.push(event));
    const patches: NetPatch[] = [
      {
        op: "text",
        path,
        edits: [
          { index: 8, removed: "😀", inserted: "😁😁" },
          { index: 17, removed: "served", inserted: "out" },
        ],
      },
    ];

    handle.apply(patches);

    expect(handle.doc()).toEqual(described("Waiting 😁😁, then out"));
    expect(events.map((event) => event.patches)).toEqual([patches]);
    expect(() => handle.apply(patches)).toThrow("should hold what");
    expect(handle.doc()).toEqual(described("Waiting 😁😁, then out"));
    expect(events).toHaveLength(1);
  });

  it("makes no change when it is read-only", async () => {
    const handle = await open(net, { readonly: true });

    expect(moveA(handle, 40)).toBeNull();
    expect(handle.doc()).toEqual(net);
  });

  it("stops reporting once unsubscribed", async () => {
    const handle = await open(net);
    const listener = vi.fn();
    handle.subscribe(listener)();

    moveA(handle, 40);

    expect(listener).not.toHaveBeenCalled();
  });

  it("takes an edit made in answer to an edit", async () => {
    const handle = await open(net);
    const stop = handle.subscribe(() => {
      stop();
      handle.apply(
        editNet(handle.doc(), (draft) => {
          draft.places[1]!.x = 7;
        }),
      );
    });
    const { definition } = createPetrinaut({ document: handle });
    const shown: SDCPN[] = [];
    definition.subscribe((next) => shown.push(next));

    moveA(handle, 40);

    expect(handle.doc().places.map(({ x }) => x)).toEqual([40, 7]);
    expect(shown.at(-1)?.places.map(({ x }) => x)).toEqual([40, 7]);
  });

  it("keeps every change, and the net each made", async () => {
    const handle = await open(net);
    const first = handle.version();
    const listener = vi.fn();
    handle.log!.changes.subscribe(listener);
    const second = moveA(handle, 40)!;
    const third = moveA(handle, 80)!;

    const changes = handle.log!.changes.get();
    expect(changes.map((change) => change.id)).toEqual([
      ...first,
      second.id,
      third.id,
    ]);
    expect(listener).toHaveBeenLastCalledWith(changes);
    expect(handle.log!.at(first)).toEqual(net);
    expect(handle.log!.at([second.id])?.places[0]!.x).toBe(40);
    expect(handle.log!.at(["unknown"])).toBeUndefined();
  });

  it("keeps the data of an extension that is off", async () => {
    const withParameter: SDCPN = {
      ...net,
      parameters: [
        {
          id: toPetrinautId("p"),
          name: "rate",
          type: "real",
          defaultValue: "1",
        },
      ],
    };
    const handle = await open(withParameter, {
      disabledExtensions: ["parameters"],
    });
    const instance = createPetrinaut({ document: handle });

    expect(instance.definition.get().parameters).toEqual([]);
    instance.mutations.updatePlacePosition({
      placeId: place("A").id,
      position: { x: 40, y: 0 },
    });

    expect(handle.doc().places[0]!.x).toBe(40);
    expect(handle.doc().parameters).toEqual(withParameter.parameters);
  });

  it.each(models)(
    "takes every kind of edit of the editor to %s, and undoes and redoes them",
    async (_model, initial) => {
      const handle = await open(initial);
      const instance = createPetrinaut({ document: handle });
      const { mutations, commands, definition } = instance;
      const history = instance.history!;
      const versions: SDCPN[] = [definition.get()];
      const did = () => {
        versions.push(definition.get());
        // What the handle holds is a net this build has nothing to add to.
        expect(normalizeSDCPN(handle.doc())).toEqual(handle.doc());
      };
      const first = initial.places[0]!;
      const last = initial.places.at(-1)!;
      const transition = initial.transitions[0]!;

      mutations.updatePlace({ placeId: first.id, update: { name: "Renamed" } });
      did();
      mutations.commitNodePositions({
        commits: initial.places.map((item, index) => ({
          id: item.id,
          itemType: "place",
          position: { x: index * 10, y: index * 5 },
        })),
      });
      did();
      mutations.updateTransition({
        transitionId: transition.id,
        update: { lambdaCode: "// changed\nexport default Lambda(() => 1);" },
      });
      did();
      mutations.addPlace(place("Added"));
      did();
      await commands.applyAutoLayout({ targetComponentId: null });
      did();
      mutations.removePlace({ placeId: last.id });
      did();

      const made = versions.filter(
        (version, index) => version !== versions[index - 1],
      );
      for (const version of made.toReversed().slice(1)) {
        expect(history.undo()).toBe(true);
        expect(definition.get()).toEqual(version);
      }
      expect(history.undo()).toBe(false);
      for (const version of made.slice(1)) {
        expect(history.redo()).toBe(true);
        expect(definition.get()).toEqual(version);
      }
      expect(history.restore(history.changes!.get()[0]!.id)).toBe(true);
      expect(definition.get()).toEqual(versions[0]);
    },
  );
});
