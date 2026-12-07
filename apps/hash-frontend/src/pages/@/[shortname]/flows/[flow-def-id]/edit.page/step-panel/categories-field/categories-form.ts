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
 * only once.
 */
export const toCategories = (names: string[]): Category[] =>
  [...new Set(names.map((name) => name.trim()))]
    .filter((name) => name !== "")
    .map((name) => ({ name }));
