import {
  Repo,
  type StorageAdapterInterface,
  type StorageKey,
} from "@automerge/automerge-repo/slim";
import { describe, expect, it } from "vitest";

import { Automerge } from "./automerge";
import { openNetDocument } from "./net-documents";

import type { SDCPN } from "@hashintel/petrinaut-core";

const netId = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";

const net: SDCPN = {
  places: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

/** Storage that lasts as long as the test, shared by the repos given it. */
const memoryStorage = (): StorageAdapterInterface => {
  const stored = new Map<string, Uint8Array>();
  const under = (prefix: StorageKey) =>
    [...stored.keys()].filter((key) => key.startsWith(prefix.join("/")));
  return {
    load: async (key) => stored.get(key.join("/")),
    save: async (key, data) => {
      stored.set(key.join("/"), data);
    },
    remove: async (key) => {
      stored.delete(key.join("/"));
    },
    loadRange: async (prefix) =>
      under(prefix).map((key) => ({
        key: key.split("/"),
        data: stored.get(key),
      })),
    removeRange: async (prefix) => {
      for (const key of under(prefix)) {
        stored.delete(key);
      }
    },
  };
};

describe("openNetDocument", () => {
  it("starts a net's document from its definition", async () => {
    const document = await openNetDocument(new Repo(), netId, net);

    expect(document.doc()).toEqual(net);
  });

  it("opens the stored document rather than starting again", async () => {
    const storage = memoryStorage();
    const repo = new Repo({ storage });
    const first = await openNetDocument(repo, netId, net);
    first.change((draft) => {
      draft.places[0]!.name = "Desk";
    });
    await repo.flush();

    const reopened = await openNetDocument(new Repo({ storage }), netId, net);

    expect(reopened.doc()?.places[0]!.name).toBe("Desk");
  });

  it("starts the same history wherever a net is first opened", async () => {
    const [one, other] = await Promise.all([
      openNetDocument(new Repo(), netId, net),
      openNetDocument(new Repo(), netId, net),
    ]);

    const [first, second] = [one.doc()!, other.doc()!];

    expect(Automerge.getHeads(first)).toEqual(Automerge.getHeads(second));
    expect(Automerge.merge(first, second).places).toHaveLength(1);
  });
});
