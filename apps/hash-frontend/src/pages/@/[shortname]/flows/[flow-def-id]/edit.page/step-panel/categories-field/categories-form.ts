import { hasOnlyKeys, isRecord } from "../shared/condition-targets";

import type { Category } from "@local/hash-isomorphic-utils/flows/category";

/** Reads saved categories back, or `null` if the field can't show them, such as a category with other fields. */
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
 * The categories to save for the names the field holds. The field shows only names, so a category keeps the
 * description it was saved with for as long as its name stays.
 */
export const toCategories = (names: string[], saved: Category[]): Category[] =>
  names.map(
    (name) => saved.find((category) => category.name === name) ?? { name },
  );
