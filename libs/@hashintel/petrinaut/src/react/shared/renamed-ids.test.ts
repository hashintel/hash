import { describe, expect, it } from "vitest";

import { renamedIds } from "./renamed-ids";

const list = (...ids: string[]) => ids.map((id) => ({ id }));

const renames = (previous: string[], next: string[]) =>
  Object.fromEntries(renamedIds(list(...previous), list(...next)));

describe("renamedIds", () => {
  it("reads an id that changed in place, old to new", () => {
    expect(renames(["Queue", "Served"], ["Line", "Served"])).toEqual({
      Queue: "Line",
    });
  });

  it("reads every id that changed in place in one change", () => {
    expect(renames(["a", "b", "c"], ["x", "b", "z"])).toEqual({
      a: "x",
      c: "z",
    });
  });

  it("reads no rename in an item added", () => {
    expect(renames(["Queue"], ["Queue", "Served"])).toEqual({});
  });

  it("reads no rename in an item removed", () => {
    expect(renames(["Queue", "Served"], ["Served"])).toEqual({});
  });

  it("reads no rename in a list in another order", () => {
    expect(renames(["Queue", "Served"], ["Served", "Queue"])).toEqual({});
  });

  it("reads no rename where an id changed and an item was added in one change", () => {
    expect(renames(["Queue", "Served"], ["Line", "Served", "Stock"])).toEqual(
      {},
    );
  });

  it("reads no rename where one item was removed and another added at another index", () => {
    expect(renames(["mass", "count"], ["count", "weight"])).toEqual({});
  });

  it("reads no rename in a list that did not exist, or no longer does", () => {
    expect(renamedIds(undefined, list("Queue")).size).toBe(0);
    expect(renamedIds(list("Queue"), undefined).size).toBe(0);
  });

  it("gives the same map for every pair of lists without a rename", () => {
    const queue = list("Queue");

    expect(renamedIds(queue, queue)).toBe(renamedIds(list("a"), list("a")));
    expect(renamedIds(queue, list("Queue", "Served"))).toBe(
      renamedIds(undefined, undefined),
    );
  });
});
