import { deepEqual } from "../document/deep-equal";
import { isObject, positionOf, valueAt, type Container } from "./net-values";
import { applyTextEdits, moveTextEdits } from "./text-edits";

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

type TextPatch = Extract<NetPatch, { op: "text" }>;

/**
 * `patch` with its edits where they belong in the text `net` holds, or `null`
 * when somebody else changed the same characters.
 */
const movedTextPatch = (
  net: SDCPN,
  patch: TextPatch,
  madeOn: SDCPN,
): TextPatch | null => {
  const text = read(net, patch.path);
  const textBefore = read(madeOn, patch.path);
  if (typeof text !== "string" || typeof textBefore !== "string") {
    return null;
  }
  if (text === textBefore) {
    return patch;
  }
  // A position in a list can hold another item by now, with a text of its own.
  if (patch.path.some((part) => typeof part === "number")) {
    return null;
  }
  const edits = moveTextEdits(patch.edits, textBefore, text);
  return edits && { ...patch, edits };
};

/**
 * `patches`, made on `shown`, for `net`, which `shown` was made from. A text
 * can be shown empty while `net` holds one, as the code of a transition that
 * can have none is. An edit to it replaces what `net` holds.
 */
export const patchesOnStored = (
  net: SDCPN,
  patches: readonly NetPatch[],
  shown: SDCPN,
): NetPatch[] =>
  patches.map((patch) => {
    if (patch.op !== "text") {
      return patch;
    }
    const previous = read(net, patch.path);
    const text = read(shown, patch.path);
    if (previous === text || typeof previous !== "string") {
      return patch;
    }
    const value =
      typeof text === "string" ? applyTextEdits(text, patch.edits) : null;
    return value === null
      ? patch
      : { op: "replace", path: patch.path, previous, value };
  });

/** Whether `net` holds what `patch` expects to find. */
const applies = (
  net: SDCPN,
  patch: Exclude<NetPatch, { op: "text" }>,
): boolean => {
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
 * The patches that still apply to `net`, for patches made on `madeOn`, another
 * version of it. One applies where the net holds what the patch expects to
 * find, so applying the rest never writes over somebody else's change.
 *
 * The edits of a text move with what others typed around them, and are left
 * out when others changed the same characters.
 */
export const applicablePatches = (
  net: SDCPN,
  patches: readonly NetPatch[],
  madeOn: SDCPN,
): NetPatch[] =>
  patches.flatMap((patch) => {
    if (patch.op === "text") {
      return movedTextPatch(net, patch, madeOn) ?? [];
    }
    return applies(net, patch) ? patch : [];
  });
