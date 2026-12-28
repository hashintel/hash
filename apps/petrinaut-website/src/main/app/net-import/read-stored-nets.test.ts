import { describe, expect, test, vi } from "vitest";

import {
  canonicalizePetrinautIds,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { memoryLocalStorage } from "../local-storage-demo/documents/automerge/testing/memory-storage";
import { emptySDCPN } from "../shared/empty-sdcpn";
import {
  holdsStoredNets,
  readStoredNets,
  storedNetsKey,
} from "./read-stored-nets";

/** Local storage that holds `saved` under the key of the saved nets. */
const storageWith = (saved: string): Storage => {
  const storage = memoryLocalStorage();
  storage.setItem(storedNetsKey, saved);
  return storage;
};

const drawnNet: SDCPN = {
  ...emptySDCPN,
  places: [
    {
      id: "place-1",
      name: "Susceptible",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
};

/** An entry as Petrinaut saved one: the net's id is its key and its title. */
const savedNet = (
  id: string,
  sdcpn: SDCPN,
  lastUpdated = new Date(0).toISOString(),
): [string, unknown] => [id, { id, title: id, sdcpn, lastUpdated }];

const drawnNetId = toPetrinautId("net-drawn");

/** An entry whose `sdcpn` this build cannot read as a net. */
const foreignEntry = {
  id: "net-foreign",
  title: "Written by another version",
  lastUpdated: new Date(0).toISOString(),
  sdcpn: { nodes: [{ id: "place-1" }], edges: [] },
};

describe("readStoredNets", () => {
  test("reads the saved nets in the form this build reads, and writes nothing", () => {
    const saved = JSON.stringify(
      Object.fromEntries([
        savedNet(drawnNetId, drawnNet, new Date(2_000).toISOString()),
        savedNet("net-legacy", emptySDCPN, new Date(1_000).toISOString()),
      ]),
    );
    const storage = storageWith(saved);
    const setItem = vi.spyOn(storage, "setItem");
    const removeItem = vi.spyOn(storage, "removeItem");

    const { nets, unreadable } = readStoredNets(storage);

    expect(nets).toStrictEqual([
      {
        id: drawnNetId,
        title: drawnNetId,
        lastUpdated: new Date(2_000).toISOString(),
        definition: canonicalizePetrinautIds(drawnNet),
      },
      {
        id: toPetrinautId("net-legacy"),
        title: "net-legacy",
        lastUpdated: new Date(1_000).toISOString(),
        definition: emptySDCPN,
      },
    ]);
    expect(unreadable).toStrictEqual([]);
    // An entry in an earlier form is converted in what is returned only.
    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(storage.getItem(storedNetsKey)).toBe(saved);
  });

  test("gives every id of a net the form this build uses", () => {
    const storage = storageWith(
      JSON.stringify(Object.fromEntries([savedNet("net-1", drawnNet)])),
    );

    const [net] = readStoredNets(storage).nets;

    expect(net?.id).toBe(toPetrinautId("net-1"));
    expect(net?.definition.places[0]?.id).toBe(toPetrinautId("place-1"));
  });

  test("reads a net saved with `subnets` and `subnetId` as one with components", () => {
    const savedBefore = {
      ...emptySDCPN,
      subnets: [{ ...emptySDCPN, id: "component__a", name: "Component" }],
      componentInstances: [
        {
          id: "instance-1",
          name: "Instance",
          subnetId: "component__a",
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
    } as unknown as SDCPN;
    const storage = storageWith(
      JSON.stringify(Object.fromEntries([savedNet("net-1", savedBefore)])),
    );

    const definition = readStoredNets(storage).nets[0]?.definition;

    expect(definition).not.toHaveProperty("subnets");
    expect(definition?.components?.[0]?.id).toBe(toPetrinautId("component__a"));
    expect(definition?.componentInstances?.[0]).toMatchObject({
      component: { id: toPetrinautId("component__a") },
    });
    expect(definition?.componentInstances?.[0]).not.toHaveProperty("subnetId");
  });

  test("names the entries it cannot read, with the title of those that have one", () => {
    // A place another version of the editor wrote, with a dynamics term that
    // names no equation: its ids cannot be converted.
    const unconvertible = {
      id: "net-unconvertible",
      title: "From another version",
      lastUpdated: "2030-01-01T00:00:00.000Z",
      sdcpn: {
        ...drawnNet,
        places: [{ ...drawnNet.places[0], dynamics: [{}] }],
      },
    };
    const saved = JSON.stringify({
      ...Object.fromEntries([savedNet(drawnNetId, drawnNet)]),
      "net-foreign": foreignEntry,
      "net-unconvertible": unconvertible,
      "net-damaged": 42,
    });
    const storage = storageWith(saved);

    const { nets, unreadable } = readStoredNets(storage);

    expect(nets.map((net) => net.id)).toStrictEqual([drawnNetId]);
    // Entries that are not shaped like a net come first.
    expect(unreadable).toStrictEqual([
      { key: "net-foreign", title: "Written by another version" },
      { key: "net-damaged", title: null },
      { key: "net-unconvertible", title: "From another version" },
    ]);
    expect(storage.getItem(storedNetsKey)).toBe(saved);
  });

  test("does not read an entry saved under another id than its own", () => {
    const storage = storageWith(
      JSON.stringify({
        [drawnNetId]: {
          id: toPetrinautId("another-net"),
          title: "Misplaced",
          sdcpn: drawnNet,
          lastUpdated: new Date(0).toISOString(),
        },
      }),
    );

    expect(readStoredNets(storage)).toStrictEqual({
      nets: [],
      unreadable: [{ key: drawnNetId, title: "Misplaced" }],
    });
  });

  test("returns the entry edited last when two entries hold one net", () => {
    const netId = toPetrinautId("net-1");
    const storage = storageWith(
      JSON.stringify(
        Object.fromEntries([
          savedNet(netId, drawnNet, new Date(1_000).toISOString()),
          savedNet("net-1", emptySDCPN, new Date(2_000).toISOString()),
        ]),
      ),
    );

    const { nets } = readStoredNets(storage);

    expect(nets).toHaveLength(1);
    expect(nets[0]).toMatchObject({
      id: netId,
      title: "net-1",
      definition: emptySDCPN,
    });
  });

  test("returns the entry saved under the net's id when two were edited at the same time", () => {
    const netId = toPetrinautId("net-1");
    const storage = storageWith(
      JSON.stringify(
        Object.fromEntries([
          savedNet("net-1", emptySDCPN),
          savedNet(netId, drawnNet),
        ]),
      ),
    );

    const { nets } = readStoredNets(storage);

    expect(nets).toHaveLength(1);
    expect(nets[0]?.definition).toStrictEqual(
      canonicalizePetrinautIds(drawnNet),
    );
  });

  test.each(["not json", "42", "[]", "null"])(
    "reads saved content %s as no nets, and leaves it in place",
    (saved) => {
      const storage = storageWith(saved);

      expect(readStoredNets(storage)).toStrictEqual({
        nets: [],
        unreadable: [],
      });
      expect(storage.getItem(storedNetsKey)).toBe(saved);
    },
  );

  test("leaves out the nets it is told to skip, without converting them", () => {
    // A net whose ids cannot be converted is unreadable when it is read.
    const unconvertible = {
      ...drawnNet,
      places: [{ ...drawnNet.places[0], dynamics: [{}] }],
    } as unknown as SDCPN;
    const storage = storageWith(
      JSON.stringify(
        Object.fromEntries([
          savedNet(drawnNetId, drawnNet),
          savedNet("net-legacy", unconvertible),
        ]),
      ),
    );

    expect(
      readStoredNets(storage, { skip: new Set([toPetrinautId("net-legacy")]) }),
    ).toMatchObject({ nets: [{ id: drawnNetId }], unreadable: [] });
    expect(readStoredNets(storage).unreadable).toStrictEqual([
      { key: "net-legacy", title: "net-legacy" },
    ]);
  });

  test("reads a browser that saved no net as no nets", () => {
    expect(readStoredNets(memoryLocalStorage())).toStrictEqual({
      nets: [],
      unreadable: [],
    });
  });

  test("reads a browser that refuses the read as no nets", () => {
    const storage = memoryLocalStorage();
    storage.getItem = () => {
      throw new DOMException("Storage unavailable", "SecurityError");
    };

    expect(readStoredNets(storage)).toStrictEqual({
      nets: [],
      unreadable: [],
    });
  });
});

describe("holdsStoredNets", () => {
  test("is false in a browser that saved no net", () => {
    expect(holdsStoredNets(memoryLocalStorage())).toBe(false);
  });

  test("is true once anything is saved under the key, readable or not", () => {
    expect(holdsStoredNets(storageWith("not json"))).toBe(true);
  });
});
