import { describe, expect, it } from "vitest";

import { validateCategories } from "@local/hash-isomorphic-utils/flows/category";
import { validatePayloadValue } from "@local/hash-isomorphic-utils/flows/payload-schemas";

import {
  getProblemRows,
  newCategoryRows,
  readCategoriesForm,
  toCategories,
} from "./categories-form";

describe("toCategories", () => {
  it("saves categories the step accepts, which read back as they were typed", () => {
    const rows = [
      { name: " Organisation ", description: "A company's domain" },
      { name: "Other", description: "" },
    ];
    const categories = toCategories(rows);

    expect(categories).toEqual([
      { name: " Organisation ", description: "A company's domain" },
      { name: "Other" },
    ]);
    expect(validateCategories(categories)).toBeUndefined();
    expect(
      validatePayloadValue({
        kind: "Category",
        array: true,
        value: categories,
        allowStoredRefs: false,
      }),
    ).toBeUndefined();
    expect(readCategoriesForm(categories)).toEqual(rows);
  });

  it("leaves out a description of only spaces", () => {
    expect(toCategories([{ name: "Other", description: "  " }])).toEqual([
      { name: "Other" },
    ]);
  });

  it("keeps empty rows, so the step reports what's shown", () => {
    expect(validateCategories(toCategories(newCategoryRows))).toBe(
      "Give every category a name.",
    );
  });
});

describe("readCategoriesForm", () => {
  it("reads no categories as no rows", () => {
    expect(readCategoriesForm([])).toEqual([]);
  });

  it("can't show categories the rows would change on saving", () => {
    expect(readCategoriesForm({ name: "Other" })).toBeNull();
    expect(readCategoriesForm(["Other"])).toBeNull();
    expect(readCategoriesForm([{ description: "No name" }])).toBeNull();
    expect(readCategoriesForm([{ name: "Other", description: 1 }])).toBeNull();
    expect(readCategoriesForm([{ name: "Other", colour: "red" }])).toBeNull();
  });
});

describe("getProblemRows", () => {
  const row = (name: string) => ({ name, description: "" });
  const shownFor = (rows: { name: string; description: string }[]) => [
    validateCategories(toCategories(rows))!,
  ];

  it("highlights the two rows with the same name, not an unnamed row after them", () => {
    const rows = [
      row("Personal"),
      row("Organisation"),
      row("organisation "),
      row(""),
    ];

    expect(shownFor(rows)).toEqual([
      'Give each category a different name: "Organisation" and "organisation " are the same.',
    ]);
    expect([...getProblemRows(rows, shownFor(rows))]).toEqual([1, 2]);
  });

  it("highlights every unnamed row when a name is missing", () => {
    const rows = [row(""), row("Personal"), row("  ")];

    expect([...getProblemRows(rows, shownFor(rows))]).toEqual([0, 2]);
  });

  it("highlights no row for how many there are, or while the message isn't shown", () => {
    expect(getProblemRows([row("")], shownFor([row("")])).size).toBe(0);
    expect(getProblemRows(newCategoryRows, ["Required"]).size).toBe(0);
  });
});
