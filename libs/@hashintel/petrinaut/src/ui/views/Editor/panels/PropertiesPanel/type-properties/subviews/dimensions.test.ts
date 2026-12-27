import { describe, expect, it } from "vitest";

import {
  dimensionNameError,
  dimensionNameOf,
  nextDimensionName,
} from "./dimensions";

describe("dimensionNameOf", () => {
  it("joins the words of a text in lower case with underscores", () => {
    expect(dimensionNameOf("  Position X ")).toBe("position_x");
    expect(dimensionNameOf("a--b__c")).toBe("a_b_c");
    expect(dimensionNameOf("toString")).toBe("to_string");
  });

  it("keeps a name as it is, puts a word before a digit, and keeps empty text empty", () => {
    expect(dimensionNameOf("position_x")).toBe("position_x");
    expect(dimensionNameOf("2d")).toBe("dimension_2d");
    expect(dimensionNameOf("   ")).toBe("");
  });
});

describe("nextDimensionName", () => {
  it("gives the first generated name the type does not have", () => {
    expect(nextDimensionName([])).toBe("dimension_1");
    expect(nextDimensionName([{ name: "x" }, { name: "dimension_3" }])).toBe(
      "dimension_1",
    );
    expect(
      nextDimensionName([{ name: "dimension_1" }, { name: "dimension_2" }]),
    ).toBe("dimension_3");
  });
});

describe("dimensionNameError", () => {
  const elements = [
    { id: "a", name: "x" },
    { id: "b", name: "velocity" },
  ];

  it("refuses an empty name", () => {
    expect(dimensionNameError(elements, "a", " ")).toBe(
      "A dimension needs a name",
    );
  });

  it("refuses a word code reads as something else", () => {
    expect(dimensionNameError(elements, "a", "constructor")).toBe(
      "`constructor` is a word code reads as something else, so no dimension can take it as its name.",
    );
    expect(dimensionNameError(elements, "a", "Prototype")).toBe(
      "`prototype` is a word code reads as something else, so no dimension can take it as its name.",
    );
    // As the names they become, these are ordinary names.
    expect(dimensionNameError(elements, "a", "toString")).toBeNull();
    expect(dimensionNameError(elements, "a", "__proto__")).toBeNull();
  });

  it("accepts a text longer than a name can be, which is cut", () => {
    expect(dimensionNameOf("a".repeat(40))).toBe("a".repeat(32));
    expect(dimensionNameError(elements, "a", "a".repeat(40))).toBeNull();
  });

  it("refuses a name another dimension already has, as the name the text becomes", () => {
    expect(dimensionNameError(elements, "a", "Velocity")).toBe(
      "Another dimension is already named velocity",
    );
  });

  it("accepts the element's own name and any free name", () => {
    expect(dimensionNameError(elements, "a", "x")).toBeNull();
    expect(dimensionNameError(elements, "a", "mass")).toBeNull();
  });
});
