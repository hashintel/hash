import { copyValue } from "../document/copy-value";
import { positionOf, valueAt, type Container } from "./net-values";

import type { JsonValue, SDCPN } from "../types/sdcpn";
import type { NetPatch, NetPath } from "./net-patch";

/**
 * Writes `text` over the text at `path`, whose parts are the keys and the
 * positions in lists that lead to it from the net.
 */
export type WriteText = (path: (string | number)[], text: string) => void;

/** The fields that hold prose or code, of which two people can edit two parts. */
const textFields: ReadonlySet<string | number> = new Set([
  "code",
  "description",
  "expression",
  "lambdaCode",
  "transitionKernelCode",
  "visualizerCode",
]);

const nothingAt = (path: NetPath): Error =>
  new Error(`The net should hold something at \`${path.join("/")}\``);

const put = (
  container: Container,
  position: string | number,
  value: JsonValue | Container,
): void => {
  // eslint-disable-next-line no-param-reassign -- the container is the draft being written
  (container as Record<string | number, unknown>)[position] = value;
};

const insertInto = (
  list: unknown[],
  index: number | undefined,
  value: JsonValue,
): void => {
  list.splice(Math.min(index ?? list.length, list.length), 0, value);
};

/**
 * Makes the edits of `patches` to `root`, in order. `enter` gives the
 * container at a position in another, ready to be written on.
 */
const write = (
  root: Container,
  patches: readonly NetPatch[],
  enter: (container: Container, position: string | number) => unknown,
  writeText?: WriteText,
): void => {
  for (const patch of patches) {
    if (patch.path.includes("__proto__")) {
      throw new Error("A patch should not reach the prototype of an object");
    }
    let container = root;
    const positions: (string | number)[] = [];
    for (const part of patch.path.slice(0, -1)) {
      const position = positionOf(container, part);
      const inner = position === null ? undefined : enter(container, position);
      if (position === null || typeof inner !== "object" || inner === null) {
        throw nothingAt(patch.path);
      }
      positions.push(position);
      container = inner as Container;
    }

    const last = patch.path.at(-1);
    if (last === undefined) {
      throw new Error("A patch should name what it changes");
    }
    if (patch.op === "add") {
      if (Array.isArray(container)) {
        insertInto(container, patch.index, copyValue(patch.value));
      } else {
        put(container, last, copyValue(patch.value));
      }
      continue;
    }

    const position = positionOf(container, last);
    if (position === null) {
      throw nothingAt(patch.path);
    }
    if (patch.op === "replace") {
      if (
        writeText !== undefined &&
        textFields.has(last) &&
        typeof patch.value === "string" &&
        typeof valueAt(container, position) === "string"
      ) {
        writeText([...positions, position], patch.value);
      } else {
        put(container, position, copyValue(patch.value));
      }
    } else if (!Array.isArray(container)) {
      delete container[position];
    } else {
      // Copied first: a list has no move, so the item is taken out and put
      // back in.
      const item = copyValue(valueAt(container, position));
      container.splice(Number(position), 1);
      if (patch.op === "move") {
        insertInto(container, patch.to, item);
      }
    }
  }
};

/**
 * `net` with `patches` applied. `net` is left as it is, and the result
 * shares with it everything the patches do not reach.
 *
 * Throws where a patch names something the net does not hold:
 * `applicablePatches` gives the ones that still apply.
 */
export const applyPatches = (
  net: SDCPN,
  patches: readonly NetPatch[],
): SDCPN => {
  const root: Container = { ...net };
  /** The containers copied here, which can be written on. */
  const copied = new Set<unknown>();
  write(root, patches, (container, position) => {
    const held = valueAt(container, position);
    if (typeof held !== "object" || held === null || copied.has(held)) {
      return held;
    }
    const copy: Container = Array.isArray(held)
      ? [...(held as unknown[])]
      : { ...held };
    copied.add(copy);
    put(container, position, copy);
    return copy;
  });
  return root as unknown as SDCPN;
};

/**
 * Applies `patches` on `draft` itself, for a store that hands out a draft of
 * the net it keeps, as Automerge does. A patch sets one field, or adds,
 * removes or moves one item, so the edits of two copies can be merged.
 *
 * `writeText` writes a new version of a piece of code or prose, where the
 * store can merge two people's edits to one text. Without it a text is set
 * like any other field.
 */
export const writePatches = (
  draft: SDCPN,
  patches: readonly NetPatch[],
  writeText?: WriteText,
): void => write(draft as unknown as Container, patches, valueAt, writeText);
