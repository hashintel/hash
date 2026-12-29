import { readLeftNets } from "./left-nets";
import { readStoredNets } from "./read-stored-nets";

import type { StoredNet, UnreadableNet } from "./stored-net";

/** What a visitor is offered to import, and what is named to them as unreadable. */
export type ImportOffer = {
  /** The saved nets on offer. */
  readonly nets: readonly StoredNet[];
  /** The saved entries this build cannot read. */
  readonly unreadable: readonly UnreadableNet[];
};

/**
 * The saved nets of `storage` that are not in the visitor's library yet.
 * `listed` holds the ids of the library's nets: a saved net among them was
 * imported before.
 */
export const netsNotImported = (
  storage: Storage,
  listed: ReadonlySet<string>,
): ImportOffer => readStoredNets(storage, { skip: listed });

/**
 * The saved nets the visitor has not answered about: those not in their
 * library that they did not choose to leave where they are. The net `named`
 * is offered even when they chose to leave it: they opened its address.
 */
export const netsWaiting = (
  storage: Storage,
  listed: ReadonlySet<string>,
  named?: string,
): ImportOffer => {
  const answered = new Set(listed);
  for (const id of readLeftNets(storage)) {
    if (id !== named) {
      answered.add(id);
    }
  }
  return readStoredNets(storage, { skip: answered });
};
