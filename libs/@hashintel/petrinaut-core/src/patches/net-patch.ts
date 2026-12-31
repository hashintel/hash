import { invertTextEdits, type TextEdit } from "./text-edits";

import type { JsonValue } from "../types/sdcpn";

/**
 * The way from a net to one value in it. A string is the key of an object,
 * or in a list the key an item goes by, such as its `id`. A number is a
 * position in a list whose items have no key of their own.
 *
 * `["places", "<place id>", "name"]` is the name of a place, wherever the
 * place is in the list.
 */
export type NetPath = readonly (string | number)[];

/**
 * One difference between two versions of a net. It holds what was there and
 * what is there now, so it can be reversed, and checked against a net that
 * changed since.
 *
 * `index`, `from` and `to` are places in a list as the patches before this
 * one leave it.
 */
export type NetPatch =
  | {
      readonly op: "add";
      readonly path: NetPath;
      readonly value: JsonValue;
      /** Where the item joins its list. Absent for the key of an object. */
      readonly index?: number;
    }
  | {
      readonly op: "remove";
      readonly path: NetPath;
      /** What was removed. */
      readonly value: JsonValue;
      /** Where the item was in its list. Absent for the key of an object. */
      readonly index?: number;
    }
  | {
      readonly op: "replace";
      readonly path: NetPath;
      readonly previous: JsonValue;
      readonly value: JsonValue;
    }
  | {
      /**
       * An edit inside a piece of code or prose, as the ranges that differ.
       * Two people who edit two parts of one text both keep their edit.
       */
      readonly op: "text";
      readonly path: NetPath;
      /** From the first to the last. */
      readonly edits: readonly TextEdit[];
    }
  | {
      /** An item that changed place in its list. */
      readonly op: "move";
      readonly path: NetPath;
      readonly from: number;
      readonly to: number;
    };

const invertPatch = (patch: NetPatch): NetPatch => {
  switch (patch.op) {
    case "add":
      return { ...patch, op: "remove" };
    case "remove":
      return { ...patch, op: "add" };
    case "replace":
      return { ...patch, previous: patch.value, value: patch.previous };
    case "text":
      return { ...patch, edits: invertTextEdits(patch.edits) };
    case "move":
      return { ...patch, from: patch.to, to: patch.from };
  }
};

/** The patches that undo `patches`, in the order to apply them. */
export const invertPatches = (patches: readonly NetPatch[]): NetPatch[] =>
  patches.map(invertPatch).reverse();
