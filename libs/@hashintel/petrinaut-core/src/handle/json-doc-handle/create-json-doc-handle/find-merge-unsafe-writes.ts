import { getOwn } from "../../../validation/record-keys";

import type { Patch as ImmerPatch } from "immer";

const formatPath = (path: readonly (string | number)[]): string =>
  path.length === 0 ? "the document" : `\`${path.join("/")}\``;

const findUndefinedValues = (
  value: unknown,
  path: (string | number)[],
  found: string[],
): void => {
  if (value === undefined) {
    found.push(`${formatPath(path)} was set to \`undefined\``);
    return;
  }
  if (typeof value !== "object" || value === null) {
    return;
  }
  for (const [key, member] of Object.entries(value)) {
    findUndefinedValues(member, [...path, key], found);
  }
};

const isContainer = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const valueAt = (
  document: unknown,
  path: readonly (string | number)[],
): unknown => {
  let value = document;
  for (const key of path) {
    if (!isContainer(value)) {
      return undefined;
    }
    value = getOwn(value, String(key));
  }
  return value;
};

/**
 * The writes of a change, given as its Immer patches against `before`, that a
 * mergeable document could not take as they are: a value set to `undefined`,
 * which such a document cannot hold, and a list replaced by another, which
 * drops whatever a concurrent change did to the items of the first.
 */
export const findMergeUnsafeWrites = (
  patches: readonly ImmerPatch[],
  before: unknown,
): string[] => {
  const found: string[] = [];
  for (const patch of patches) {
    const { path } = patch;
    if (patch.op === "remove") {
      continue;
    }
    findUndefinedValues(patch.value, path, found);
    if (
      patch.op === "replace" &&
      Array.isArray(patch.value) &&
      Array.isArray(valueAt(before, path))
    ) {
      found.push(
        `the list at ${formatPath(path)} was replaced; edit its items in place instead`,
      );
    }
  }
  return found;
};
