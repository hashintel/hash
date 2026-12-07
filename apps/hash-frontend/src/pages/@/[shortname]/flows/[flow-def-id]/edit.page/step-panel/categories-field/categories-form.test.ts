import { describe, expect, it } from "vitest";

import { validateCategories } from "@local/hash-isomorphic-utils/flows/category";
import { validatePayloadValue } from "@local/hash-isomorphic-utils/flows/payload-schemas";

import { readCategories, toCategories } from "./categories-form";

describe("toCategories", () => {
  it("saves categories the step accepts, which read back as they were saved", () => {
    const categories = toCategories(["Organisation", "Other"]);

    expect(categories).toEqual([{ name: "Organisation" }, { name: "Other" }]);
    expect(validateCategories(categories)).toBeUndefined();
    expect(
      validatePayloadValue({
        kind: "Category",
        array: true,
        value: categories,
        allowStoredRefs: false,
      }),
    ).toBeUndefined();
    expect(readCategories(categories)).toEqual(categories);
  });

  it("saves each name once and without surrounding spaces, as the step reads it", () => {
    expect(toCategories([" Other ", "Other", "  ", "other"])).toEqual([
      { name: "Other" },
      { name: "other" },
    ]);
  });
});

describe("readCategories", () => {
  it("reads back only categories", () => {
    expect(readCategories({ name: "Other" })).toBeNull();
    expect(readCategories(["Other"])).toBeNull();
    expect(readCategories([{ description: "No name" }])).toBeNull();
    expect(readCategories([{ name: "Other", description: 1 }])).toBeNull();
    expect(readCategories([{ name: "Other", colour: "red" }])).toBeNull();
  });
});
