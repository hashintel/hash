/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  isPetrinautId,
  toPetrinautId,
  type SDCPN,
  type SDCPNInput,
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
      id: "Susceptible",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
};

/** A stored entry, with a net of the current shape or of an older one. */
const storedNet = (
  id: string,
  sdcpn: SDCPNInput,
  lastUpdated = new Date(0).toISOString(),
): [string, Omit<SDCPNInLocalStorage, "sdcpn"> & { sdcpn: SDCPNInput }] => [
  id,
  { id, title: id, sdcpn, lastUpdated },
];

const drawnNetId = toPetrinautId("net-drawn");

/** An entry whose `sdcpn` this version of the editor cannot read as a net. */
const foreignEntry = {
  id: "net-foreign",
  title: "Written by another version",
  lastUpdated: new Date(0).toISOString(),
  sdcpn: { nodes: [{ id: "place-1" }], edges: [] },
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

  test("keeps an entry whose net this version cannot read, without listing it", () => {
    // A transition another version of the editor wrote, with no arcs of its
    // own: reading the net throws on the missing lists.
    const foreignVersionNet = {
      ...drawnNet,
      transitions: [{ id: "Foreign", x: 0, y: 0 }],
    } as unknown as SDCPN;
    const foreignVersionEntry = {
      id: "net-foreign-version",
      title: "From another version",
      lastUpdated: "2030-01-01T00:00:00.000Z",
      sdcpn: foreignVersionNet,
    };
    const storage = createStorage(
      JSON.stringify({
        ...Object.fromEntries([storedNet(drawnNetId, drawnNet)]),
        "net-foreign-version": foreignVersionEntry,
      }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    // Latest by date, yet never opened: the drawn net is what `/` opens.
    expect(latestOrNewNetInStorage(storage).id).toBe(drawnNetId);
    const net = startEmptyNetInStorage(storage);

    const nets = readNets(storage);
    expect(Object.keys(nets).sort()).toStrictEqual(
      [drawnNetId, "net-foreign-version", net.id].sort(),
    );
    expect(nets["net-foreign-version"]).toStrictEqual(foreignVersionEntry);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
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

  test("does not write a record that is already as this version writes it", () => {
    const net = createLocalStorageNetRecord({
      petriNetDefinition: drawnNet,
      title: "Drawn",
    });
    const storage = createStorage(JSON.stringify({ [net.id]: net }));
    const setItem = vi.spyOn(storage, "setItem");

    expect(latestOrNewNetInStorage(storage)).toStrictEqual(net);
    expect(setItem).not.toHaveBeenCalled();
  });

  test("starts an empty net when the browser holds none", () => {
    const storage = createStorage();

    const net = latestOrNewNetInStorage(storage);

    expect(readNets(storage)).toStrictEqual({ [net.id]: net });
    expect(net.sdcpn).toStrictEqual(emptySDCPN);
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

  /** A net as stored before ids were readable: each entity has a name beside its id. */
  const componentNet: SDCPNInput = {
    ...emptySDCPN,
    components: [{ ...emptySDCPN, id: "component__a", name: "Component" }],
    componentInstances: [
      {
        id: "instance-1",
        name: "Instance",
        component: { id: "component__a" },
        parameterValues: {},
        x: 0,
        y: 0,
      },
    ],
  };

  test("moves a legacy record to its net id together with its component ids", () => {
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify(Object.fromEntries([storedNet("net-1", componentNet)])),
    );

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    const netId = toPetrinautId("net-1");
    const written = readNets(localStorage);
    expect(Object.keys(written)).toStrictEqual([netId]);
    expect(written[netId]?.id).toBe(netId);
    expect(written[netId]?.sdcpn.components?.[0]?.id).toBe("Component");
    expect(result.current.storedSDCPNs).toStrictEqual(written);
  });

  test("gives a record stored before ids were readable the ids its names make", () => {
    const olderNet: SDCPNInput = {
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
      transitions: [
        {
          id: "transition-1",
          name: "Infect someone",
          inputArcs: [{ placeId: "place-1", weight: 1, type: "standard" }],
          outputArcs: [],
          lambdaType: "predicate",
          lambdaCode: "",
          transitionKernelCode: "",
          x: 0,
          y: 0,
        },
      ],
    };
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify(Object.fromEntries([storedNet(drawnNetId, olderNet)])),
    );

    const { result } = renderHook(() => useLocalStorageSDCPNs());

    const written = readNets(localStorage)[drawnNetId]?.sdcpn;
    expect(written?.places).toStrictEqual(drawnNet.places);
    expect(written?.transitions).toStrictEqual([
      {
        id: "InfectSomeone",
        inputArcs: [{ placeId: "Susceptible", weight: 1, type: "standard" }],
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
    ]);
    expect(result.current.storedSDCPNs[drawnNetId]?.sdcpn).toStrictEqual(
      written,
    );
  });

  test("rewrites a record stored with `subnets` and `subnetId` as components", () => {
    const { components, componentInstances, ...net } = componentNet;
    const storedBefore = {
      ...net,
      subnets: components,
      componentInstances: componentInstances?.map(
        ({ component, ...instance }) => ({
          ...instance,
          subnetId: component.id,
        }),
      ),
    } as unknown as SDCPNInput;
    localStorage.setItem(
      rootLocalStorageKey,
      JSON.stringify(Object.fromEntries([storedNet("net-1", storedBefore)])),
    );

    renderHook(() => useLocalStorageSDCPNs());

    const written = readNets(localStorage)[toPetrinautId("net-1")]?.sdcpn;
    expect(written).not.toHaveProperty("subnets");
    expect(written?.components?.[0]?.id).toBe("Component");
    expect(written?.componentInstances?.[0]).toMatchObject({
      component: { id: "Component" },
    });
    expect(written?.componentInstances?.[0]).not.toHaveProperty("subnetId");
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

    expect(readNets(localStorage)[netId]?.sdcpn).toStrictEqual(drawnNet);
  });
});
