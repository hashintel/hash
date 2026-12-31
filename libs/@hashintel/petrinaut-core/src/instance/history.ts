/**
 * Undo and redo over any document handle, and the return to an earlier
 * version of the net.
 *
 * None of them goes back in time. Each makes a new change, so it reaches the
 * other people who have the net open the way an edit does.
 */

import {
  applicablePatches,
  applyPatches,
  diffNets,
  invertPatches,
  patchesOnStored,
} from "../patches";
import { createReadableStore } from "../store";

import type {
  ChangeAuthor,
  ChangeDetails,
  ChangeId,
  NetChange,
  PetrinautDocHandle,
} from "../handle";
import type { NetPatch } from "../patches";
import type { ReadableStore } from "../store";
import type { SDCPN } from "../types/sdcpn";

/** How many of the last changes can be undone. */
const undoLimit = 50;

export type PetrinautHistory = {
  /**
   * Undoes the last change made in this editor that can still be undone, except for what somebody else changed since. Returns whether the
   * net changed.
   */
  undo(this: void): boolean;
  /** Makes the change that was undone last again, on the same terms. */
  redo(this: void): boolean;
  readonly canUndo: ReadableStore<boolean>;
  readonly canRedo: ReadableStore<boolean>;
  /**
   * The changes made to the net, by anybody, oldest first. Absent when the
   * handle keeps none.
   */
  readonly changes?: ReadableStore<readonly NetChange[]>;
  /**
   * Brings back the net as it was right after a change of `changes`, as a new
   * change that can be undone. Returns whether the net changed.
   */
  restore(this: void, id: ChangeId): boolean;
};

/** A change made through the instance, and the net it was made on. */
type Made = {
  readonly patches: readonly NetPatch[];
  readonly before: SDCPN;
};

/** The changes to undo and to redo, the next one last. */
type UndoStack = {
  readonly done: Made[];
  readonly undone: Made[];
  readonly canUndo: ReadableStore<boolean>;
  readonly canRedo: ReadableStore<boolean>;
  /** Brings `canUndo` and `canRedo` up to date with the two lists. */
  report(this: void): void;
};

const createUndoStack = (): UndoStack => {
  const done: UndoStack["done"] = [];
  const undone: UndoStack["undone"] = [];
  const canUndo = createReadableStore(false);
  const canRedo = createReadableStore(false);
  return {
    done,
    undone,
    canUndo,
    canRedo,
    report: () => {
      canUndo.set(done.length > 0);
      canRedo.set(undone.length > 0);
    },
  };
};

/**
 * One stack per handle. An editor that turns read-only and back, or shows
 * another net for a while, builds a new instance on the same handle, and
 * goes on undoing where it was.
 */
const undoStacks = new WeakMap<PetrinautDocHandle, UndoStack>();

const undoStackOf = (handle: PetrinautDocHandle): UndoStack => {
  const stack = undoStacks.get(handle) ?? createUndoStack();
  undoStacks.set(handle, stack);
  return stack;
};

/** The changes of `store` from the one that is the last now. */
const fromNowOn = (
  store: ReadableStore<readonly NetChange[]>,
): ReadableStore<readonly NetChange[]> => {
  const firstId = store.get().at(-1)?.id;
  let source: readonly NetChange[] | undefined;
  let shown: readonly NetChange[] = [];
  const read = (): readonly NetChange[] => {
    const changes = store.get();
    if (changes !== source) {
      source = changes;
      // The handle may have dropped the first one since: all came after it.
      const first = changes.findIndex(({ id }) => id === firstId);
      shown = changes.slice(Math.max(first, 0));
    }
    return shown;
  };
  return {
    get: read,
    subscribe: (listener) => store.subscribe(() => listener(read())),
  };
};

/**
 * The history of `handle`, and `write`, which every edit goes through: it
 * makes a change and remembers how to undo it.
 *
 * `shownAs` is a net as the instance shows it, and the patches are made
 * between such nets. `author` is who undoes, redoes and restores. With
 * `sinceNow`, no change from before is listed, undone or restored.
 */
export const createHistory = ({
  handle,
  shownAs,
  author,
  sinceNow,
}: {
  handle: PetrinautDocHandle;
  shownAs: (net: SDCPN) => SDCPN;
  author: ChangeAuthor | undefined;
  sinceNow: boolean;
}): {
  history: PetrinautHistory;
  /** `patches` were made on `shown`, the net as the instance shows it. */
  write: (
    patches: readonly NetPatch[],
    shown: SDCPN,
    details: ChangeDetails,
  ) => boolean;
} => {
  const { done, undone, canUndo, canRedo, report } = sinceNow
    ? createUndoStack()
    : undoStackOf(handle);

  /**
   * Makes a change, of patches made on `shown`. `stack` holds it by the time
   * the handle reports it: a listener that edits the net in answer adds its
   * own after it.
   */
  const make = (
    patchesOnShown: readonly NetPatch[],
    shown: SDCPN,
    details: ChangeDetails,
    stack: Made[],
  ): boolean => {
    if (patchesOnShown.length === 0) {
      return false;
    }
    const before = handle.doc();
    const patches = patchesOnStored(before, patchesOnShown, shown);
    const made = { patches, before };
    stack.push(made);
    report();
    let isMade = false;
    try {
      isMade = handle.apply(patches, details) !== null;
    } finally {
      if (!isMade) {
        stack.splice(stack.lastIndexOf(made), 1);
        report();
      }
    }
    return isMade;
  };

  const write = (
    patches: readonly NetPatch[],
    shown: SDCPN,
    details: ChangeDetails,
  ): boolean => {
    if (patches.length > 0) {
      undone.length = 0;
      done.splice(0, done.length - undoLimit + 1);
    }
    return make(patches, shown, details, done);
  };

  /** Reverses the last change of `from` that can be, and puts what it did on `to`. */
  const reverse = (
    action: "undo" | "redo",
    from: Made[],
    to: Made[],
  ): boolean => {
    for (let last = from.pop(); last !== undefined; last = from.pop()) {
      const shown = shownAs(handle.doc());
      const patches = applicablePatches(
        shown,
        invertPatches(last.patches),
        applyPatches(last.before, last.patches),
      );
      if (make(patches, shown, { author, action }, to)) {
        return true;
      }
    }
    report();
    return false;
  };

  const { log } = handle;
  const changes =
    log === undefined || !sinceNow ? log?.changes : fromNowOn(log.changes);

  return {
    write,
    history: {
      undo: () => reverse("undo", done, undone),
      redo: () => reverse("redo", undone, done),
      canUndo,
      canRedo,
      changes,
      restore: (id) => {
        const net = changes?.get().some((change) => change.id === id)
          ? log?.at([id])
          : undefined;
        if (net === undefined) {
          return false;
        }
        const shown = shownAs(handle.doc());
        return write(diffNets(shown, shownAs(net)), shown, {
          author,
          action: "restore",
        });
      },
    },
  };
};
