import { describe, expect, it } from "vitest";

import { validateCategories } from "@local/hash-isomorphic-utils/flows/category";
import { validatePayloadValue } from "@local/hash-isomorphic-utils/flows/payload-schemas";

import { readCategories, toCategories } from "./categories-form";

describe("toCategories", () => {
  it("saves categories the step accepts, which read back as they were saved", () => {
    const categories = toCategories(["Organisation", "Other"], []);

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
    expect(toCategories([" Other ", "Other", "  ", "other"], [])).toEqual([
      { name: "Other" },
      { name: "other" },
    ]);
  });

  it("keeps a description while its category's name stays, in the order of the names", () => {
    const saved = [
      { name: "Organisation", description: "A company's domain" },
      { name: "Personal ", description: "A personal provider" },
    ];

    expect(toCategories(["Other", "Personal ", "organisation"], saved)).toEqual(
      [
        { name: "Other" },
        { name: "Personal", description: "A personal provider" },
        { name: "organisation" },
      ],
    );
  });
});

describe("readCategories", () => {
  it("can't show categories the field would change on saving", () => {
    expect(readCategories({ name: "Other" })).toBeNull();
    expect(readCategories(["Other"])).toBeNull();
    expect(readCategories([{ description: "No name" }])).toBeNull();
    expect(readCategories([{ name: "Other", description: 1 }])).toBeNull();
    expect(readCategories([{ name: "Other", colour: "red" }])).toBeNull();
  });
});
