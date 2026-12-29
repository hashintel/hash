import { describe, expect, test, vi } from "vitest";

import { memoryLocalStorage } from "../local-storage-demo/documents/automerge/testing/memory-storage";
import { leftNetsKey, readLeftNets, recordAnswer } from "./left-nets";

describe("the saved nets a visitor chose not to import", () => {
  test("are none in a browser that was never asked", () => {
    expect(readLeftNets(memoryLocalStorage())).toStrictEqual([]);
  });

  test("are remembered across answers, each once", () => {
    const storage = memoryLocalStorage();

    recordAnswer(storage, { left: ["net-a", "net-b"], imported: [] });
    recordAnswer(storage, { left: ["net-b", "net-c"], imported: [] });

    expect(readLeftNets(storage)).toStrictEqual(["net-a", "net-b", "net-c"]);
  });

  test("no longer hold a net once the visitor imports it", () => {
    const storage = memoryLocalStorage();
    recordAnswer(storage, { left: ["net-a", "net-b"], imported: [] });

    recordAnswer(storage, { left: [], imported: ["net-a"] });

    expect(readLeftNets(storage)).toStrictEqual(["net-b"]);
  });

  test("leave nothing saved once the visitor has imported each of them", () => {
    const storage = memoryLocalStorage();
    recordAnswer(storage, { left: ["net-a"], imported: [] });

    recordAnswer(storage, { left: [], imported: ["net-a"] });

    expect(storage.getItem(leftNetsKey)).toBeNull();
  });

  test("are not written when an answer changes nothing", () => {
    const storage = memoryLocalStorage();
    const setItem = vi.spyOn(storage, "setItem");
    const removeItem = vi.spyOn(storage, "removeItem");

    recordAnswer(storage, { left: [], imported: ["net-a"] });

    expect(setItem).not.toHaveBeenCalled();
    expect(removeItem).not.toHaveBeenCalled();
    expect(storage.getItem(leftNetsKey)).toBeNull();
  });

  test.each(["not json", "42", '{"net-a":true}'])(
    "are none when the saved value is %s",
    (saved) => {
      const storage = memoryLocalStorage();
      storage.setItem(leftNetsKey, saved);

      expect(readLeftNets(storage)).toStrictEqual([]);
    },
  );

  test("leave out saved values that are not ids", () => {
    const storage = memoryLocalStorage();
    storage.setItem(leftNetsKey, JSON.stringify(["net-a", 42, null]));

    expect(readLeftNets(storage)).toStrictEqual(["net-a"]);
  });

  test("are not remembered by a browser that refuses the write", () => {
    const storage = memoryLocalStorage();
    storage.setItem = () => {
      throw new DOMException("Storage full", "QuotaExceededError");
    };

    recordAnswer(storage, { left: ["net-a"], imported: [] });

    expect(readLeftNets(storage)).toStrictEqual([]);
  });
});
