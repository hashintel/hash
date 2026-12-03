/**
 * Pure helpers behind the Dimensions table: the id a typed text stands for,
 * and the key each row keeps while its attribute changes id.
 */

import { formatEntityId } from "@hashintel/petrinaut-core";

import type { ColorElementType } from "@hashintel/petrinaut-core";

export const dimensionTypeOptions: { value: ColorElementType; text: string }[] =
  [
    { value: "real", text: "Real" },
    { value: "integer", text: "Integer" },
    { value: "boolean", text: "Boolean" },
    { value: "uuid", text: "UUID" },
    { value: "string", text: "String" },
  ];

/**
 * The id a typed text stands for: the nearest id of a token attribute, so
 * `Position X` is `position_x`. Empty text stays empty, for the check of an
 * id to refuse.
 */
export const attributeIdOf = (text: string): string =>
  text.trim() === "" ? "" : formatEntityId("typeElement", text);

/** The rows of the table: the id each lists, its key, and the next new key. */
export type DimensionRows = {
  ids: readonly string[];
  keys: readonly string[];
  next: number;
};

export const noDimensionRows: DimensionRows = { ids: [], keys: [], next: 0 };

/**
 * The rows for the attributes `ids`, after `rows`. A row keeps its key while
 * its attribute moves, and while it changes id: an id the table did not list
 * takes the key of the row at its position when no attribute kept that row,
 * which is what a rename leaves. Every other new id is a new row.
 *
 * The key of a row cannot be the id of its attribute: the row of a renamed
 * attribute would mount again and drop the focus it holds, and two
 * attributes of a file written by hand can share an id.
 */
export const dimensionRowsAfter = (
  rows: DimensionRows,
  ids: readonly string[],
): DimensionRows => {
  const keysById = new Map<string, string[]>();
  rows.ids.forEach((id, index) => {
    keysById.set(id, [...(keysById.get(id) ?? []), rows.keys[index]!]);
  });
  // An attribute of an id the table listed keeps the row of that id.
  const kept = ids.map((id) => keysById.get(id)?.shift());
  const taken = new Set(kept);
  let { next } = rows;
  const keys = kept.map((key, index) => {
    if (key !== undefined) {
      return key;
    }
    const keyAtPosition = rows.keys[index];
    return keyAtPosition !== undefined && !taken.has(keyAtPosition)
      ? keyAtPosition
      : `row-${next++}`;
  });
  return { ids, keys, next };
};
