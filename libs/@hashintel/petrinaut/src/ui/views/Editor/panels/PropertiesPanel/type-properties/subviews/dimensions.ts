/**
 * Pure helpers behind the Dimensions table: the name a typed text becomes,
 * the name a fresh dimension starts with, and what stops a name from being
 * committed. The rule for a name is Core's, the one its actions enforce.
 */

import {
  formatEntityName,
  newEntityName,
  validateEntityName,
} from "@hashintel/petrinaut-core";

import type { Color, ColorElementType } from "@hashintel/petrinaut-core";

type Dimension = Color["elements"][number];

export const dimensionTypeOptions: { value: ColorElementType; text: string }[] =
  [
    { value: "real", text: "Real" },
    { value: "integer", text: "Integer" },
    { value: "boolean", text: "Boolean" },
    { value: "uuid", text: "UUID" },
    { value: "string", text: "String" },
  ];

/**
 * The name a typed text becomes: its words in lower case, joined by
 * underscores, as code reads a token attribute. Empty text stays empty.
 */
export const dimensionNameOf = (text: string): string =>
  text.trim() === "" ? "" : formatEntityName("typeElement", text);

/** `dimension_1`, or the first such name the type does not have yet. */
export const nextDimensionName = (
  elements: readonly Pick<Dimension, "name">[],
): string =>
  newEntityName("typeElement", new Set(elements.map(({ name }) => name)));

/**
 * Why `text` cannot become the name of the element `elementId`: it is
 * empty, the name it becomes is one no dimension can take, or another
 * dimension of the type already has it. `null` when the name can be
 * committed.
 */
export const dimensionNameError = (
  elements: readonly Pick<Dimension, "id" | "name">[],
  elementId: string,
  text: string,
): string | null => {
  const name = dimensionNameOf(text);
  if (name === "") {
    return "A dimension needs a name";
  }
  const result = validateEntityName("typeElement", name);
  if (!result.valid) {
    return result.error;
  }
  const taken = elements.some(
    (element) => element.id !== elementId && element.name === result.name,
  );
  return taken ? `Another dimension is already named ${result.name}` : null;
};
