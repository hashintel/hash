import { findCategoriesProblem } from "@local/hash-isomorphic-utils/flows/category";

import { hasOnlyKeys, isRecord } from "../shared/condition-targets";

import type { Category } from "@local/hash-isomorphic-utils/flows/category";

/** A category as its row shows it, with an empty description where it has none. */
export type CategoryRow = { name: string; description: string };

/** What a step without categories shows: two empty rows, the fewest it can take. */
export const newCategoryRows: CategoryRow[] = [
  { name: "", description: "" },
  { name: "", description: "" },
];

/** Reads saved categories back, or `null` if the rows can't show them, such as a category with other fields. */
export const readCategoriesForm = (
  categories: unknown,
): CategoryRow[] | null => {
  if (!Array.isArray(categories)) {
    return null;
  }

  const rows: CategoryRow[] = [];

  for (const category of categories as unknown[]) {
    if (
      !isRecord(category) ||
      !hasOnlyKeys(category, ["name", "description"]) ||
      typeof category.name !== "string" ||
      (category.description !== undefined &&
        typeof category.description !== "string")
    ) {
      return null;
    }

    rows.push({
      name: category.name,
      description: category.description ?? "",
    });
  }

  return rows;
};

/**
 * The categories to save, empty rows included so that what's saved is what's shown, and the step reports them. Names
 * are kept as typed, as the step trims them when it runs; a blank description is left out.
 */
export const toCategories = (rows: CategoryRow[]): Category[] =>
  rows.map(({ name, description }) =>
    description.trim() === "" ? { name } : { name, description },
  );

/**
 * The rows to highlight: those the categories' problem is about, such as the two with the same name, while its
 * message is among `shownErrors`. None for a problem with how many there are.
 */
export const getProblemRows = (
  rows: CategoryRow[],
  shownErrors: string[],
): Set<number> => {
  const problem = findCategoriesProblem(toCategories(rows));

  return new Set(
    problem && shownErrors.includes(problem.message) ? problem.indices : [],
  );
};
