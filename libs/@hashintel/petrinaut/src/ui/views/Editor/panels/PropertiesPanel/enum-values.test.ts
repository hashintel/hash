import { describe, expect, it } from "vitest";

import {
  enumValueNameError,
  enumValueNameOf,
  nextEnumValueName,
  moveEnumValue,
  withAddedEnumValues,
  withEnumValue,
  withoutEnumValue,
} from "./enum-values";

const values = [
  { id: "a", name: "idle" },
  { id: "b", name: "busy", title: "At work" },
  { id: "c", name: "down" },
];

describe("enum value names", () => {
  it("turns a typed text into the name code writes", () => {
    expect(enumValueNameOf("In transit")).toBe("in_transit");
    expect(enumValueNameOf("  ")).toBe("");
  });

  it("starts a new value with the first free name", () => {
    expect(nextEnumValueName([])).toBe("value_1");
    expect(nextEnumValueName([{ name: "value_1" }])).toBe("value_2");
  });

  it("refuses an empty name and one another value has", () => {
    expect(enumValueNameError(values, "a", " ")).toBe("A value needs a name");
    expect(enumValueNameError(values, "a", "Busy")).toBe(
      "Another value is already named busy",
    );
    expect(enumValueNameError(values, "a", "idle")).toBeNull();
  });
});

describe("adding and removing values", () => {
  it("adds one value for each new name of a comma-separated text", () => {
    const next = withAddedEnumValues(values, "Out of order, busy, , paused");
    expect(next.map(({ name }) => name)).toEqual([
      "idle",
      "busy",
      "down",
      "out_of_order",
      "paused",
    ]);
    expect(next.slice(0, 3)).toEqual(values);
  });

  it("adds a repeated new name once and nothing for a taken one", () => {
    expect(withAddedEnumValues(values, "paused, Paused")).toHaveLength(4);
    expect(withAddedEnumValues(values, "idle")).toEqual(values);
  });

  it("removes a value, never the last one", () => {
    expect(withoutEnumValue(values, "b").map(({ id }) => id)).toEqual([
      "a",
      "c",
    ]);
    expect(withoutEnumValue([values[0]!], "a")).toEqual([values[0]]);
  });
});

describe("editing one value", () => {
  it("renames a value and keeps its id and title", () => {
    expect(withEnumValue(values, "b", { name: "working" })[1]).toEqual({
      id: "b",
      name: "working",
      title: "At work",
    });
  });

  it("trims a title and drops an empty one", () => {
    expect(withEnumValue(values, "a", { title: " Free " })[0]).toEqual({
      id: "a",
      name: "idle",
      title: "Free",
    });
    expect(withEnumValue(values, "b", { title: "  " })[1]).toEqual({
      id: "b",
      name: "busy",
    });
  });

  it("moves a value, and leaves the order when the target is outside", () => {
    expect(moveEnumValue(values, 0, 2).map(({ id }) => id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(moveEnumValue(values, 0, 3)).toEqual(values);
  });
});
