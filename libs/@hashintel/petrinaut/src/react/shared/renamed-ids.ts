import { useState } from "react";

type Identified = { readonly id: string };

const noRenames: ReadonlyMap<string, string> = new Map();

/**
 * The ids that changed in place between two versions of a list, old to new.
 * A rename keeps the order and the length of its list: the item at one index
 * has an id the list did not have, where an id that is gone stood. A list
 * that grew or shrank holds no rename that can be read this way, and neither
 * does a list in another order.
 *
 * It reads a change of the document whoever made it: the editor, an agent,
 * or an undo. Every pair of lists without a rename gives the same empty map.
 */
export const renamedIds = (
  previous: readonly Identified[] | undefined,
  next: readonly Identified[] | undefined,
): ReadonlyMap<string, string> => {
  if (
    previous === undefined ||
    next === undefined ||
    previous === next ||
    previous.length !== next.length
  ) {
    return noRenames;
  }
  const previousIds = new Set(previous.map(({ id }) => id));
  const nextIds = new Set(next.map(({ id }) => id));
  const renamed = new Map<string, string>();
  for (const [index, item] of next.entries()) {
    const inPlace = previous[index];
    if (inPlace && !nextIds.has(inPlace.id) && !previousIds.has(item.id)) {
      renamed.set(inPlace.id, item.id);
    }
  }
  return renamed.size > 0 ? renamed : noRenames;
};

/**
 * The ids of `items` that changed in place when the list last changed, old
 * to new. The map stays until the list changes again, for a reader that
 * holds an id it cannot rewrite at once, such as the location a host writes.
 */
export const useRenamedIds = (
  items: readonly Identified[] | undefined,
): ReadonlyMap<string, string> => {
  const [followed, setFollowed] = useState({ items, renamed: noRenames });
  if (followed.items !== items) {
    setFollowed({ items, renamed: renamedIds(followed.items, items) });
  }
  return followed.renamed;
};
