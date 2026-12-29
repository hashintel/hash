import { Repo } from "@automerge/automerge-repo/slim";
import { describe, expect, it, vi } from "vitest";

import { Automerge } from "./automerge";
import { netIndexKey, openNetIndex } from "./net-index";
import { memoryDocumentStorage } from "./testing/memory-document-storage";
import { memoryLocalStorage } from "./testing/memory-storage";

describe("openNetIndex", () => {
  it("starts an empty list and keeps its address in local storage", async () => {
    const storage = memoryLocalStorage();

    const index = await openNetIndex(new Repo(), storage);

    expect(index.doc()).toEqual({ layoutVersion: 1, nets: {} });
    expect(storage.getItem(netIndexKey)).toBe(index.url);
  });

  it("starts a profile's first list without looking for it", async () => {
    const repo = new Repo();
    const find = vi.spyOn(repo, "find");

    await openNetIndex(repo, memoryLocalStorage());

    expect(find).not.toHaveBeenCalled();
  });

  it("gives each profile an address of its own", async () => {
    const [one, other] = await Promise.all([
      openNetIndex(new Repo(), memoryLocalStorage()),
      openNetIndex(new Repo(), memoryLocalStorage()),
    ]);

    expect(one.url).not.toBe(other.url);
  });

  it("opens the stored list rather than starting again", async () => {
    const storage = memoryLocalStorage();
    const documents = memoryDocumentStorage();
    const first = await openNetIndex(documents.openRepo(), storage);
    await first.change((draft) => {
      draft.nets["6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11"] = {
        title: "Queueing",
        lastUpdated: 1,
      };
    });

    const reopened = await openNetIndex(documents.openRepo(), storage);

    expect(Object.keys(reopened.doc()!.nets)).toEqual([
      "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11",
    ]);
  });

  it("starts the same history in two tabs that start the list at once", async () => {
    const storage = memoryLocalStorage();

    const [one, other] = await Promise.all([
      openNetIndex(new Repo(), storage),
      openNetIndex(new Repo(), storage),
    ]);

    expect(one.url).toBe(other.url);
    expect(Automerge.getHeads(one.doc()!)).toEqual(
      Automerge.getHeads(other.doc()!),
    );
  });

  it("refuses a browser that keeps no address", async () => {
    const storage = memoryLocalStorage();
    storage.setItem = () => {};

    await expect(openNetIndex(new Repo(), storage)).rejects.toThrow(
      "did not keep the address",
    );
  });

  it("passes on the browser's refusal to store the address", async () => {
    const refusal = new DOMException("Storage full", "QuotaExceededError");
    const storage = memoryLocalStorage();
    storage.setItem = () => {
      throw refusal;
    };

    await expect(openNetIndex(new Repo(), storage)).rejects.toBe(refusal);
  });

  it("refuses a list laid out by a later build", async () => {
    const storage = memoryLocalStorage();
    const repo = new Repo();
    const index = await openNetIndex(repo, storage);
    await index.change((draft) => {
      draft.layoutVersion = 2;
    });

    await expect(openNetIndex(repo, storage)).rejects.toThrow(
      "newer version of Petrinaut",
    );
  });
});
