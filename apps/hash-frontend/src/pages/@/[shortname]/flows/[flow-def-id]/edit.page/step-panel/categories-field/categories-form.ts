import { maxCategories } from "@local/hash-isomorphic-utils/flows/category";

import { hasOnlyKeys, isRecord } from "../shared/condition-targets";

import type { Category } from "@local/hash-isomorphic-utils/flows/category";

/** Reads saved categories back, or `null` if they aren't categories, such as one with other fields. */
export const readCategories = (categories: unknown): Category[] | null =>
  Array.isArray(categories) &&
  (categories as unknown[]).every(
    (category): category is Category =>
      isRecord(category) &&
      hasOnlyKeys(category, ["name", "description"]) &&
      typeof category.name === "string" &&
      (category.description === undefined ||
        typeof category.description === "string"),
  )
    ? categories
    : null;

/**
 * The categories to save for the names the field holds: each without surrounding spaces, as the step reads it, and
 * only once. `null` for more than the step takes: the field shows those as they were saved, so one more than that
 * couldn't be removed again once it was added.
 */
export const toCategories = (names: string[]): Category[] | null => {
  const categories = [...new Set(names.map((name) => name.trim()))]
    .filter((name) => name !== "")
    .map((name) => ({ name }));

  return categories.length > maxCategories ? null : categories;
};
