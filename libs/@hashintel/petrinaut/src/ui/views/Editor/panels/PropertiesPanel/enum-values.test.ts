import { describe, expect, it } from "vitest";

import {
  enumValueNameError,
  enumValueNameOf,
  enumValuesFromText,
  enumValuesText,
  enumValuesTextError,
  nextEnumValueName,
  moveEnumValue,
  withEnumValue,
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

describe("the values of an attribute as one text", () => {
  it("lists the values in order", () => {
    expect(enumValuesText(values)).toBe("idle, busy, down");
  });

  it("refuses a text that lists no value, or one twice", () => {
    expect(enumValuesTextError(" , ")).toBe("An enum needs at least one value");
    expect(enumValuesTextError("idle, Idle")).toBe("idle is listed twice");
    expect(enumValuesTextError("idle, busy")).toBeNull();
  });

  it("keeps a value the text still names, wherever it moved", () => {
    expect(enumValuesFromText(values, "down, idle, busy")).toEqual([
      values[2],
      values[0],
      values[1],
    ]);
  });

  it("reads one new name in the place of the one that is gone as a rename", () => {
    expect(enumValuesFromText(values, "idle, working, down")).toEqual([
      values[0],
      { id: "b", name: "working", title: "At work" },
      values[2],
    ]);
  });

  it("gives any other new name a new value", () => {
    const next = enumValuesFromText(values, "idle, busy, down, Out of order");

    expect(next.slice(0, 3)).toEqual(values);
    expect(next[3]!.name).toBe("out_of_order");
    expect(next[3]!.id).not.toBe("");
    expect(enumValuesFromText(values, "idle")).toEqual([values[0]]);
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
