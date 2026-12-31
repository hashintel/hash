import { deepEqual } from "../document/deep-equal";
import { isObject, positionOf, valueAt, type Container } from "./net-values";

import type { Component, SDCPN } from "../types/sdcpn";
import type { NetPatch, NetPath } from "./net-patch";

/** What the net holds at the end of `path`, or `undefined`. */
const read = (net: SDCPN, path: NetPath): unknown => {
  let value: unknown = net;
  for (const part of path) {
    if (!isObject(value) && !Array.isArray(value)) {
      return undefined;
    }
    const position = positionOf(value as Container, part);
    if (position === null) {
      return undefined;
    }
    value = valueAt(value as Container, position);
  }
  return value;
};

/** The lists a component can come without. */
const componentLists: ReadonlySet<string> = new Set<keyof Component>([
  "componentInstances",
  "fusions",
]);

/**
 * `value` without the empty lists of its components. A handle can keep a list
 * that a component came without, and the component is the same with it.
 */
const withoutEmptyLists = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(withoutEmptyLists);
  }
  if (!isObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, held]) =>
          !componentLists.has(key) || !Array.isArray(held) || held.length > 0,
      )
      .map(([key, held]) => [key, withoutEmptyLists(held)]),
  );
};

const isSame = (held: unknown, expected: unknown): boolean =>
  deepEqual(withoutEmptyLists(held), withoutEmptyLists(expected));

/** Whether `net` holds what `patch` expects to find. */
const applies = (net: SDCPN, patch: NetPatch): boolean => {
  const held = read(net, patch.path);
  switch (patch.op) {
    case "add":
      // An item without a key goes before the one at its position.
      return (
        (held === undefined || typeof patch.path.at(-1) === "number") &&
        read(net, patch.path.slice(0, -1)) !== undefined
      );
    case "remove":
      return isSame(held, patch.value);
    case "replace":
      return isSame(held, patch.previous);
    case "move":
      return held !== undefined;
  }
};

/**
 * The patches that still apply to `net`, for patches made on another version
 * of it. One applies where the net holds what the patch expects to find, so
 * applying the rest never writes over somebody else's change.
 */
export const applicablePatches = (
  net: SDCPN,
  patches: readonly NetPatch[],
): NetPatch[] => patches.filter((patch) => applies(net, patch));
