/**
 * Flattening scopes an item inside a component instance as
 * `instancePath::originalId`. These read and write that form.
 */

import type { ID } from "../types/sdcpn";

export const scopeSeparator = "::";

const assertScopableId = (id: ID): void => {
  if (id.includes(scopeSeparator)) {
    throw new Error(
      `SDCPN IDs used with component instances must not contain the scope separator \`${scopeSeparator}\`: \`${id}\`.`,
    );
  }
};

export const scopedId = (path: readonly ID[]): ID => {
  if (path.length === 0) {
    throw new Error("A scoped ID requires at least one path segment.");
  }

  for (const part of path) {
    assertScopableId(part);
  }

  return path.join(scopeSeparator);
};

/** Whether the item sits inside a component instance. */
export const isScopedId = (id: ID): boolean => id.includes(scopeSeparator);

/** How deep in the composition the item sits: 1 in the root net. */
export const scopeDepth = (id: ID): number => id.split(scopeSeparator).length;

/**
 * The id the item has in its own net, which two instances of one component
 * share. It is what code reads the item by.
 */
export const sourceItemId = (id: ID): ID => {
  const separatorIndex = id.lastIndexOf(scopeSeparator);
  return separatorIndex === -1
    ? id
    : id.slice(separatorIndex + scopeSeparator.length);
};

/**
 * The key of the code compiled for a transition or a differential equation:
 * its id for an item of the root net, and `<component id>::<id>` for one a
 * component defines. An id is unique within its net only, so the id alone
 * would hand an item the code of another net's item of the same id.
 */
export const compiledItemKey = (componentId: ID | null, itemId: ID): string =>
  componentId === null ? itemId : scopedId([componentId, itemId]);
