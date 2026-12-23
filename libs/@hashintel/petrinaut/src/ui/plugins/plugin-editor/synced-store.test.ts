import { describe, expect, it } from "vitest";

import { createSyncedStore } from "./synced-store";

/** A store, and what a subscriber of it hears. */
const watched = (initial: number) => {
  const store = createSyncedStore(initial);
  const heard: number[] = [];
  store.subscribe((value) => heard.push(value));

  return { store, heard };
};

describe("createSyncedStore", () => {
  it("has the value it took before its subscribers hear of it", () => {
    const { store, heard } = watched(0);

    const tell = store.take(1);
    expect(store.get()).toBe(1);
    expect(heard).toEqual([]);

    tell();
    expect(heard).toEqual([1]);
  });

  it("says nothing of a value it took once a later one was told", () => {
    const { store, heard } = watched(0);

    const tell = store.take(1);
    store.set(2);
    tell();

    expect(heard).toEqual([2]);
  });

  it("tells each subscriber once of a value that another one sets as it hears", () => {
    const store = createSyncedStore(0);
    store.subscribe((value) => {
      if (value === 1) {
        store.set(2);
      }
    });
    const heard: number[] = [];
    store.subscribe((value) => heard.push(value));

    store.set(1);

    expect(heard).toEqual([2]);
  });

  it("says nothing of the value it has", () => {
    const { store, heard } = watched(1);

    store.set(1);

    expect(heard).toEqual([]);
  });
});
