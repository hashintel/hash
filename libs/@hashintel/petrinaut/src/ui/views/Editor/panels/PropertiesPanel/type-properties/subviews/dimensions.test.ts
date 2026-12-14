import { describe, expect, it } from "vitest";

import {
  dimensionNameError,
  dimensionNameOf,
  dimensionTypeChoiceOf,
  dimensionTypeChoices,
  dimensionTypeUpdate,
  nextDimensionName,
} from "./dimensions";

import type { Color } from "@hashintel/petrinaut-core";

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

describe("the type choices of a dimension", () => {
  const status: Color = {
    id: "status",
    name: "Status",
    iconSlug: "circle",
    displayColor: "#000",
    elements: [],
    values: [
      { id: "a", name: "idle" },
      { id: "b", name: "busy" },
    ],
  };

  it("lists the element types, then the enum types of the net by name", () => {
    const choices = dimensionTypeChoices([status]);

    expect(choices.at(-2)).toEqual({ value: "enum", text: "Enum" });
    expect(choices.at(-1)).toEqual({ value: "enum:status", text: "Status" });
  });

  it("shows the enum type a dimension names, and its type otherwise", () => {
    expect(dimensionTypeChoiceOf({ type: "enum", enumTypeId: "status" })).toBe(
      "enum:status",
    );
    expect(dimensionTypeChoiceOf({ type: "enum" })).toBe("enum");
    expect(dimensionTypeChoiceOf({ type: "real" })).toBe("real");
  });

  it("starts an enum with one value and names an enum type by its id", () => {
    const real = { id: "e", name: "state", type: "real" as const };

    expect(dimensionTypeUpdate(real, "integer", [status])).toEqual({
      type: "integer",
    });
    expect(dimensionTypeUpdate(real, "enum:status", [status])).toEqual({
      type: "enum",
      enumTypeId: "status",
    });
    expect(
      dimensionTypeUpdate(real, "enum", [status]).values?.map(
        ({ name }) => name,
      ),
    ).toEqual(["value_1"]);
  });

  it("detaches a dimension with a copy of the enum type's values", () => {
    const linked = {
      id: "e",
      name: "state",
      type: "enum" as const,
      enumTypeId: "status",
    };
    const { values } = dimensionTypeUpdate(linked, "enum", [status]);

    expect(values?.map(({ name }) => name)).toEqual(["idle", "busy"]);
    expect(values?.map(({ id }) => id)).not.toContain("a");
  });
});
