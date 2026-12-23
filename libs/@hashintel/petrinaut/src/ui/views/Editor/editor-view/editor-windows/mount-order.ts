import {
  type OpenWindow,
  windowKey,
} from "../../../../../react/state/open-windows";

/** One window the layer draws: an open one, or one that closed and is on its way back. */
export type MountedWindow = {
  readonly key: string;
  /** Its entry: the open one, or the last one it had. */
  readonly window: OpenWindow;
  /** True once it closed; it is kept until `dropWindow`. */
  readonly leaving: boolean;
  /** How many steps from the first place it opened: the first step no other window had. */
  readonly openingStep: number;
};

const firstFreeStep = (windows: readonly MountedWindow[]): number => {
  const taken = new Set(windows.map(({ openingStep }) => openingStep));
  let step = 0;
  while (taken.has(step)) {
    step += 1;
  }
  return step;
};

/**
 * The windows the layer draws, in the order they are mounted in: those that
 * were mounted and are still open, as they were, then the new ones. One
 * that closed stays, marked as leaving, where `keepLeaving` says so, and is
 * gone otherwise. The same list when nothing changed.
 *
 * The order a window is drawn in is its `z-index`, which changes when one
 * comes to the front. Its place among the layer's children must not: moving
 * an element makes the browser work out the style of what follows it again.
 */
export const mountWindows = (
  mounted: readonly MountedWindow[],
  open: readonly OpenWindow[],
  keepLeaving: boolean,
): readonly MountedWindow[] => {
  const openByKey = new Map(open.map((window) => [windowKey(window), window]));
  let changed = false;
  const kept: MountedWindow[] = [];
  for (const entry of mounted) {
    const window = openByKey.get(entry.key);
    if (window === undefined) {
      if (keepLeaving) {
        kept.push(entry.leaving ? entry : { ...entry, leaving: true });
      }
      changed ||= !keepLeaving || !entry.leaving;
    } else if (window === entry.window && !entry.leaving) {
      kept.push(entry);
    } else {
      kept.push({ ...entry, window, leaving: false });
      changed = true;
    }
    openByKey.delete(entry.key);
  }
  for (const [key, window] of openByKey) {
    kept.push({
      key,
      window,
      leaving: false,
      openingStep: firstFreeStep(kept),
    });
    changed = true;
  }
  return changed ? kept : mounted;
};

/** The list without the window of this key, once its way back is over. The same list when it is not there, or open again. */
export const dropWindow = (
  mounted: readonly MountedWindow[],
  key: string,
): readonly MountedWindow[] =>
  mounted.some((entry) => entry.key === key && entry.leaving)
    ? mounted.filter((entry) => entry.key !== key)
    : mounted;
