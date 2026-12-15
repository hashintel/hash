/**
 * Pure helpers behind the Dimensions table: the name a typed text becomes,
 * the name a fresh dimension starts with, and what stops a name from being
 * committed. The rule for a name is Core's, the one its actions enforce.
 */

import {
  enumValuesOf,
  formatEntityName,
  generatePetrinautId,
  newEntityName,
  validateEntityName,
} from "@hashintel/petrinaut-core";

import { nextEnumValueName } from "../../enum-values";

import type {
  Color,
  ColorElementType,
  EnumDefinition,
} from "@hashintel/petrinaut-core";

type Dimension = Color["elements"][number];

export const dimensionTypeOptions: { value: ColorElementType; text: string }[] =
  [
    { value: "real", text: "Real" },
    { value: "integer", text: "Integer" },
    { value: "boolean", text: "Boolean" },
    { value: "uuid", text: "UUID" },
    { value: "string", text: "String" },
    { value: "enum", text: "Enum" },
  ];

/**
 * What the type select of a dimension holds: an element type, where `enum`
 * is an enum that lists its own values, or an enum of the net.
 */
export type DimensionTypeChoice = ColorElementType | `enum:${string}`;

/** The choice a dimension shows: its type, or the enum it names. */
export const dimensionTypeChoiceOf = (
  element: Pick<Dimension, "type" | "enumId">,
): DimensionTypeChoice =>
  element.enumId === undefined ? element.type : `enum:${element.enumId}`;

/**
 * Whether a dimension lists its own enum values. The table shows them on a
 * second line of the dimension's entry.
 */
export const ownsEnumValues = (
  element: Pick<Dimension, "type" | "enumId">,
): boolean => element.type === "enum" && element.enumId === undefined;

/**
 * The row each dimension takes in the table's focus grid, and the row that
 * follows the last. A dimension that lists its own values takes two rows:
 * its cells, then its values.
 */
export const dimensionGridRows = (
  elements: readonly Pick<Dimension, "type" | "enumId">[],
): { rows: number[]; count: number } => {
  let count = 0;
  const rows = elements.map((element) => {
    const row = count;
    count += ownsEnumValues(element) ? 2 : 1;
    return row;
  });
  return { rows, count };
};

/** The grid row of the dimension at `from` once it has moved to `to`. */
export const dimensionGridRowAfterMove = (
  elements: readonly Pick<Dimension, "type" | "enumId">[],
  from: number,
  to: number,
): number => {
  const moved = elements[from];
  if (moved === undefined) {
    return 0;
  }
  const rest = elements.filter((_, index) => index !== from);
  const order = [...rest.slice(0, to), moved, ...rest.slice(to)];
  return dimensionGridRows(order).rows[to] ?? 0;
};

/** Every choice of the select: the element types, then the net's enums by name. */
export const dimensionTypeChoices = (
  enums: readonly Pick<EnumDefinition, "id" | "name">[],
): { value: DimensionTypeChoice; text: string }[] => [
  ...dimensionTypeOptions,
  ...enums.map((definition) => ({
    value: `enum:${definition.id}` as const,
    text: definition.name,
  })),
];

/**
 * The update that gives `element` the type `choice`. Choosing `enum` on a
 * dimension that names an enum of the net detaches it: it keeps a copy of
 * that enum's values as its own. On any other dimension it starts with one
 * value.
 */
export const dimensionTypeUpdate = (
  element: Dimension,
  choice: DimensionTypeChoice,
  enums: readonly EnumDefinition[],
): Partial<Omit<Dimension, "id">> => {
  if (choice.startsWith("enum:")) {
    return { type: "enum", enumId: choice.slice("enum:".length) };
  }
  if (choice !== "enum") {
    return { type: choice as ColorElementType };
  }
  const shared = enumValuesOf(element, enums);
  return {
    type: "enum",
    values:
      shared.length > 0
        ? shared.map((value) => ({ ...value, id: generatePetrinautId() }))
        : [{ id: generatePetrinautId(), name: nextEnumValueName([]) }],
  };
};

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
