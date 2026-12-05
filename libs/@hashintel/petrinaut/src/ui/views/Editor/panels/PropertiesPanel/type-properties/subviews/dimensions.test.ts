import { describe, expect, it } from "vitest";

import {
  attributeIdOf,
  dimensionRowsAfter,
  noDimensionRows,
} from "./dimensions";

describe("attributeIdOf", () => {
  it("lowers the words of a text and joins them with one underscore", () => {
    expect(attributeIdOf("  Position X ")).toBe("position_x");
    expect(attributeIdOf("a--b__c")).toBe("a_b_c");
    expect(attributeIdOf("__x__")).toBe("x");
  });

  it("keeps a text that is an id as it is", () => {
    expect(attributeIdOf("wait_time")).toBe("wait_time");
  });

  it("puts a word before a leading digit and keeps empty text empty", () => {
    expect(attributeIdOf("2d")).toBe("dimension_2d");
    expect(attributeIdOf("   ")).toBe("");
  });
});

describe("dimensionRowsAfter", () => {
  const rows = dimensionRowsAfter(noDimensionRows, ["x", "velocity"]);

  it("gives each attribute a key of its own", () => {
    expect(new Set(rows.keys).size).toBe(2);
  });

  it("keeps the key of an attribute that moves", () => {
    expect(dimensionRowsAfter(rows, ["velocity", "x"]).keys).toEqual([
      rows.keys[1],
      rows.keys[0],
    ]);
  });

  it("keeps the key of an attribute that changes id", () => {
    expect(dimensionRowsAfter(rows, ["position", "velocity"]).keys).toEqual(
      rows.keys,
    );
  });

  it("gives an added attribute a key no row had, a removed one's included", () => {
    const removed = dimensionRowsAfter(rows, ["x"]);
    expect(removed.keys).toEqual([rows.keys[0]]);
    const added = dimensionRowsAfter(removed, ["x", "mass"]);
    expect(added.keys[0]).toBe(rows.keys[0]);
    expect(rows.keys).not.toContain(added.keys[1]);
  });

  it("keeps the keys of two attributes that share an id apart", () => {
    const shared = dimensionRowsAfter(noDimensionRows, ["x", "x"]);
    expect(shared.keys[0]).not.toBe(shared.keys[1]);
    // One of the two takes an id of its own: both rows stay.
    expect(dimensionRowsAfter(shared, ["x", "y"]).keys).toEqual(shared.keys);
  });
});
