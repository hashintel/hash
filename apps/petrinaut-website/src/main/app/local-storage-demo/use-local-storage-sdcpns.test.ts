/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import {
  canonicalizePetrinautIds,
  isPetrinautId,
  toPetrinautId,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import {
  createLocalStorageNetRecord,
  emptySDCPN,
  latestOrNewNetInStorage,
  saveNetInStorage,
  type SDCPNInLocalStorage,
  startEmptyNetInStorage,
  useLocalStorageSDCPNs,
} from "./use-local-storage-sdcpns";

const rootLocalStorageKey = "petrinaut-sdcpn";

const createStorage = (initial?: string): Storage => {
  const values = new Map<string, string>(
    initial === undefined ? [] : [[rootLocalStorageKey, initial]],
  );

  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
};

const readNets = (storage: Storage): Record<string, SDCPNInLocalStorage> =>
  JSON.parse(storage.getItem(rootLocalStorageKey) ?? "{}") as Record<
    string,
    SDCPNInLocalStorage
  >;

const drawnNet: SDCPN = {
  ...emptySDCPN,
  places: [
    {
      id: "place-1",
      name: "Susceptible",
      colorId: null,
      dynamicsEnabled: false,
      differentialEquationId: null,
      x: 0,
      y: 0,
    },
  ],
};

const storedNet = (
  id: string,
  sdcpn: SDCPN,
  lastUpdated = new Date(0).toISOString(),
): [string, SDCPNInLocalStorage] => [id, { id, title: id, sdcpn, lastUpdated }];

const drawnNetId = toPetrinautId("net-drawn");

/** An entry whose `sdcpn` this version of the editor cannot read as a net. */
const foreignEntry = {
  id: "net-foreign",
  title: "Written by another version",
  lastUpdated: new Date(0).toISOString(),
  sdcpn: { nodes: [{ id: "place-1" }], edges: [] },
};

/** A net the id conversion fails on: its place has no id. */
const unreadableNet = {
  ...emptySDCPN,
  places: [
    {
      name: "Space",
      colorId: null,
      dynamicsEnabled: false,
      differentialEquationId: null,
      x: 0,
      y: 0,
    },
  ],
};

const unreadableNetId = toPetrinautId("net-unreadable");

const unreadableEntry = {
  id: unreadableNetId,
  title: "Planets and Satellites",
  lastUpdated: new Date(1_000).toISOString(),
  sdcpn: unreadableNet,
  revisionId: "8f0e6b52-2f0a-4f0e-9a43-0d6f4d8f5b11",
};

describe("createLocalStorageNetRecord", () => {
  test("assigns net and revision identities at creation", () => {
    const net = createLocalStorageNetRecord({
      petriNetDefinition: emptySDCPN,
      title: "New Process",
    });

    expect(isPetrinautId(net.id)).toBe(true);
    expect(net.revisionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu,
    );
  });
});

describe("startEmptyNetInStorage", () => {
  test("writes an empty net into an untouched store", () => {
    const storage = createStorage();

    const net = startEmptyNetInStorage(storage);

    expect(readNets(storage)).toStrictEqual({ [net.id]: net });
    expect(net.sdcpn).toStrictEqual(emptySDCPN);
  });

  test("keeps the nets the visitor has drawn", () => {
    const storage = createStorage(
      JSON.stringify(Object.fromEntries([storedNet(drawnNetId, drawnNet)])),
    );

    const net = startEmptyNetInStorage(storage);

    expect(Object.keys(readNets(storage)).sort()).toStrictEqual(
      [drawnNetId, net.id].sort(),
    );
  });

  test("keeps the empty nets an earlier visit left behind, so their links still open", () => {
    const emptyId = toPetrinautId("net-empty");
    const storage = createStorage(
      JSON.stringify(
        Object.fromEntries([
          storedNet(emptyId, emptySDCPN),
          storedNet(drawnNetId, drawnNet),
        ]),
      ),
    );

    const net = startEmptyNetInStorage(storage);

    expect(Object.keys(readNets(storage)).sort()).toStrictEqual(
      [drawnNetId, emptyId, net.id].sort(),
    );
  });

  test("gives each new net its own id", () => {
    const storage = createStorage();

    const first = startEmptyNetInStorage(storage);
    const second = startEmptyNetInStorage(storage);

    expect(first.id).not.toBe(second.id);
    expect(Object.keys(readNets(storage))).toHaveLength(2);
  });

  test("dates the new net after every stored one, so `/` opens it next", () => {
    const storage = createStorage(
      JSON.stringify(
        Object.fromEntries([
          [
            "net-drawn",
            {
              id: "net-drawn",
              title: "net-drawn",
              sdcpn: drawnNet,
              lastUpdated: new Date(8_640_000_000).toISOString(),
            },
          ],
        ]),
      ),
    );

    const net = startEmptyNetInStorage(storage);

    expect(latestOrNewNetInStorage(storage).id).toBe(net.id);
  });

  test("keeps an entry it does not recognize as a net", () => {
    const storage = createStorage(
      JSON.stringify({
        ...Object.fromEntries([storedNet(drawnNetId, drawnNet)]),
        "net-foreign": foreignEntry,
      }),
    );

    const net = startEmptyNetInStorage(storage);

    const nets = readNets(storage);
    expect(Object.keys(nets).sort()).toStrictEqual(
      [drawnNetId, "net-foreign", net.id].sort(),
    );
    expect(nets["net-foreign"]).toStrictEqual(foreignEntry);
  });

  test("replaces content it cannot parse", () => {
    const storage = createStorage("not json");

    const net = startEmptyNetInStorage(storage);

    expect(readNets(storage)).toStrictEqual({ [net.id]: net });
  });

  test("replaces a stored value that is not a net store", () => {
    const storage = createStorage(JSON.stringify(["net-1"]));

    const net = startEmptyNetInStorage(storage);

    expect(readNets(storage)).toStrictEqual({ [net.id]: net });
  });
});

describe("saveNetInStorage", () => {
  test("throws when the browser refuses the write, leaving storage as it was", () => {
    const storage = createStorage();
    const failure = new DOMException("Storage full", "QuotaExceededError");
    storage.setItem = () => {
      throw failure;
    };

    expect(() =>
      saveNetInStorage(storage, {
        petriNetDefinition: drawnNet,
        title: "Copy",
      }),
    ).toThrow(failure);
    expect(storage.getItem(rootLocalStorageKey)).toBeNull();
  });
});

describe("latestOrNewNetInStorage", () => {
  test("returns the most recently edited net without writing another", () => {
    const olderId = toPetrinautId("net-older");
    const storage = createStorage(
      JSON.stringify(
        Object.fromEntries([
          storedNet(olderId, drawnNet, new Date(0).toISOString()),
          storedNet(drawnNetId, drawnNet, new Date(1_000).toISOString()),
        ]),
      ),
    );

    expect(latestOrNewNetInStorage(storage).id).toBe(drawnNetId);
    expect(Object.keys(readNets(storage))).toHaveLength(2);
  });

  test("starts an empty net when the browser holds none", () => {
    const storage = createStorage();

    const net = latestOrNewNetInStorage(storage);

    expect(readNets(storage)).toStrictEqual({ [net.id]: net });
    expect(net.sdcpn).toStrictEqual(emptySDCPN);
  });
});

describe("a stored net this build cannot read", () => {
  afterEach(() => localStorage.clear());

  const storeWithUnreadableNet = (
    ...readable: [string, SDCPNInLocalStorage][]
  ): string =>
    JSON.stringify({
      ...Object.fromEntries(readable),
      [unreadableNetId]: unreadableEntry,
    });

  test("leaves the other nets open, although it was edited last", () => {
    const storage = createStorage(
      storeWithUnreadableNet(storedNet(drawnNetId, drawnNet)),
    );

    expect(latestOrNewNetInStorage(storage).id).toBe(drawnNetId);
  });

  test("gives way to an empty net when no stored net can be read", () => {
    const storage = createStorage(storeWithUnreadableNet());

    const net = latestOrNewNetInStorage(storage);

    expect(net.sdcpn).toStrictEqual(emptySDCPN);
    expect(readNets(storage)).toStrictEqual({
      [unreadableNetId]: unreadableEntry,
      [net.id]: net,
    });
  });

  test("stays as written when another net is saved", () => {
    const storage = createStorage(
      storeWithUnreadableNet(storedNet(drawnNetId, drawnNet)),
    );

    const net = startEmptyNetInStorage(storage);

    const nets = readNets(storage);
    expect(Object.keys(nets).sort()).toStrictEqual(
      [drawnNetId, unreadableNetId, net.id].sort(),
    );
    expect(nets[unreadableNetId]).toStrictEqual(unreadableEntry);
  });

  test("stays as written when a legacy record moves to its net id", () => {
    const storage = createStorage(
      storeWithUnreadableNet(storedNet("net-1", drawnNet)),
    );

    latestOrNewNetInStorage(storage);

    const nets = readNets(storage);
    expect(Object.keys(nets).sort()).toStrictEqual(
      [toPetrinautId("net-1"), unreadableNetId].sort(),
    );
    expect(nets[unreadableNetId]).toStrictEqual(unreadableEntry);
  });

  test("stays as written when a legacy record would move onto its key, and neither opens", () => {
    const legacyKey = "net-unreadable";
    const [, legacyEntry] = storedNet(legacyKey, drawnNet);
    localStorage.setItem(
      rootLocalStorageKey,
      storeWithUnreadableNet([legacyKey, legacyEntry]),
    );

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    expect(toPetrinautId(legacyKey)).toBe(unreadableNetId);
    expect(result.current.storedSDCPNs).toStrictEqual({});
    expect(
      result.current.unreadableSDCPNs.map((unreadable) => unreadable.id).sort(),
    ).toStrictEqual([legacyKey, unreadableNetId].sort());
    expect(readNets(localStorage)).toStrictEqual({
      [legacyKey]: legacyEntry,
      [unreadableNetId]: unreadableEntry,
    });

    const net = startEmptyNetInStorage(localStorage);

    expect(readNets(localStorage)).toStrictEqual({
      [legacyKey]: legacyEntry,
      [unreadableNetId]: unreadableEntry,
      [net.id]: net,
    });
  });

  test("is named beside the nets the editor lists", () => {
    localStorage.setItem(
      rootLocalStorageKey,
      storeWithUnreadableNet(storedNet(drawnNetId, drawnNet)),
    );

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    expect(Object.keys(result.current.storedSDCPNs)).toStrictEqual([
      drawnNetId,
    ]);
    expect(result.current.unreadableSDCPNs).toStrictEqual([
      {
        id: unreadableNetId,
        title: "Planets and Satellites",
        reason: { kind: "failed", message: expect.any(String) as string },
      },
    ]);
  });

  test("stays as written when the editor writes its nets", () => {
    localStorage.setItem(rootLocalStorageKey, storeWithUnreadableNet());
    const { result } = renderHook(() => useLocalStorageSDCPNs());
    const net = createLocalStorageNetRecord({
      petriNetDefinition: drawnNet,
      title: "Drawn",
    });

    act(() =>
      result.current.setStoredSDCPNs((previous) => ({
        ...previous,
        [net.id]: net,
      })),
    );

    expect(result.current.unreadableSDCPNs).toHaveLength(1);
    expect(readNets(localStorage)).toStrictEqual({
      [unreadableNetId]: unreadableEntry,
      [net.id]: net,
    });
  });
});

describe("a stored net with keys this build does not read", () => {
  afterEach(() => localStorage.clear());

  const unknownKeyNetId = toPetrinautId("net-unknown-key");

  /** `drawnNet`, whose place also holds `forecast` under `held`. */
  const entryHolding = (held: unknown) => ({
    id: unknownKeyNetId,
    title: "Saved with a forecast",
    lastUpdated: new Date(1_000).toISOString(),
    revisionId: "3d7b4c1e-9a52-4a8e-b1f6-2c5e7d9a0b34",
    sdcpn: {
      ...emptySDCPN,
      places: [
        {
          id: toPetrinautId("place-1"),
          name: "Susceptible",
          colorId: null,
          dynamicsEnabled: false,
          differentialEquationId: null,
          x: 0,
          y: 0,
          forecast: held,
        },
      ],
    },
  });

  const storeHolding = (entry: { id: string }): string =>
    JSON.stringify({
      ...Object.fromEntries([storedNet(drawnNetId, drawnNet)]),
      [entry.id]: entry,
    });

  test("is left out of the nets and named with those keys", () => {
    const entry = entryHolding({ horizon: 12 });
    localStorage.setItem(rootLocalStorageKey, storeHolding(entry));

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    expect(Object.keys(result.current.storedSDCPNs)).toStrictEqual([
      drawnNetId,
    ]);
    expect(result.current.unreadableSDCPNs).toStrictEqual([
      {
        id: unknownKeyNetId,
        title: "Saved with a forecast",
        reason: { kind: "unknown-keys", keys: [["places", 0, "forecast"]] },
      },
    ]);
  });

  test("stays as written, keys included, when the editor writes its nets", () => {
    const entry = entryHolding({ horizon: 12 });
    localStorage.setItem(rootLocalStorageKey, storeHolding(entry));
    const { result } = renderHook(() => useLocalStorageSDCPNs());
    const net = createLocalStorageNetRecord({
      petriNetDefinition: drawnNet,
      title: "Drawn",
    });

    act(() =>
      result.current.setStoredSDCPNs((previous) => ({
        ...previous,
        [net.id]: net,
      })),
    );

    expect(readNets(localStorage)[unknownKeyNetId]).toStrictEqual(entry);
    expect(latestOrNewNetInStorage(localStorage).id).toBe(net.id);
  });

  test("opens when the key holds nothing", () => {
    const storage = createStorage(storeHolding(entryHolding(null)));

    expect(latestOrNewNetInStorage(storage).id).toBe(unknownKeyNetId);
  });

  test("opens with the file format's own keys beside the net's", () => {
    const [, drawn] = storedNet(
      drawnNetId,
      drawnNet,
      new Date(2_000).toISOString(),
    );
    const storage = createStorage(
      JSON.stringify({
        [drawnNetId]: {
          ...drawn,
          sdcpn: {
            ...drawnNet,
            version: 1,
            meta: { generator: "Petrinaut" },
          },
        },
      }),
    );

    expect(latestOrNewNetInStorage(storage).id).toBe(drawnNetId);
  });
});

describe("useLocalStorageSDCPNs", () => {
  afterEach(() => localStorage.clear());

  test("keeps an unrecognized entry while assigning identities to the nets it reads", () => {
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify({
        ...Object.fromEntries([storedNet(drawnNetId, drawnNet)]),
        "net-foreign": foreignEntry,
      }),
    );

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    expect(result.current.ready).toBe(true);
    expect(Object.keys(result.current.storedSDCPNs)).toStrictEqual([
      drawnNetId,
    ]);
    const written = readNets(localStorage);
    expect(written[drawnNetId]?.revisionId).toBeTypeOf("string");
    expect(written["net-foreign"]).toStrictEqual(foreignEntry);
  });

  test("keeps an unrecognized entry when the editor writes its nets", () => {
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify({ "net-foreign": foreignEntry }),
    );
    const { result } = renderHook(() => useLocalStorageSDCPNs());
    const net = createLocalStorageNetRecord({
      petriNetDefinition: drawnNet,
      title: "Drawn",
    });

    act(() =>
      result.current.setStoredSDCPNs((previous) => ({
        ...previous,
        [net.id]: net,
      })),
    );

    expect(Object.keys(result.current.storedSDCPNs)).toStrictEqual([net.id]);
    expect(readNets(localStorage)).toStrictEqual({
      "net-foreign": foreignEntry,
      [net.id]: net,
    });
  });
});

describe("legacy net ids", () => {
  afterEach(() => localStorage.clear());

  const subnetNet: SDCPN = {
    ...emptySDCPN,
    subnets: [{ ...emptySDCPN, id: "subnet__a", name: "Subnet" }],
    componentInstances: [
      {
        id: "instance-1",
        name: "Instance",
        subnetId: "subnet__a",
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
  };

  test("moves a legacy record to its net id together with its subnet ids", () => {
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify(Object.fromEntries([storedNet("net-1", subnetNet)])),
    );

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    const netId = toPetrinautId("net-1");
    const written = readNets(localStorage);
    expect(Object.keys(written)).toStrictEqual([netId]);
    expect(written[netId]?.id).toBe(netId);
    expect(written[netId]?.sdcpn.subnets?.[0]?.id).toBe(
      toPetrinautId("subnet__a"),
    );
    expect(result.current.storedSDCPNs).toStrictEqual(written);
  });

  test("keeps the later record when a legacy and a canonical id name one net", () => {
    const netId = toPetrinautId("net-1");
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify(
        Object.fromEntries([
          storedNet(netId, drawnNet, new Date(1_000).toISOString()),
          storedNet("net-1", emptySDCPN, new Date(2_000).toISOString()),
        ]),
      ),
    );

    renderHook(() => useLocalStorageSDCPNs());

    const written = readNets(localStorage);
    expect(Object.keys(written)).toStrictEqual([netId]);
    expect(written[netId]?.title).toBe("net-1");
    expect(written[netId]?.sdcpn).toStrictEqual(emptySDCPN);
  });

  test("keeps the canonical record when both were written at once", () => {
    const netId = toPetrinautId("net-1");
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify(
        Object.fromEntries([
          storedNet("net-1", emptySDCPN),
          storedNet(netId, drawnNet),
        ]),
      ),
    );

    renderHook(() => useLocalStorageSDCPNs());

    expect(readNets(localStorage)[netId]?.sdcpn).toStrictEqual(
      canonicalizePetrinautIds(drawnNet),
    );
  });
});
