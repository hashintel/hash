import { emptySDCPN } from "../../shared/empty-sdcpn";
import { storedNetsKey } from "../read-stored-nets";

import type { SDCPN } from "@hashintel/petrinaut-core";

/**
 * Saves `nets` in `storage` the way Petrinaut saved nets before it kept them
 * in Automerge, and returns what is saved, to compare with later.
 */
export const saveNetsInLocalStorage = (
  storage: Storage,
  nets: readonly {
    id: string;
    title: string;
    /** ISO timestamp. */
    lastUpdated: string;
    /** An empty net when left out. */
    sdcpn?: SDCPN;
  }[],
): string => {
  const saved = JSON.stringify(
    Object.fromEntries(
      nets.map(({ id, title, lastUpdated, sdcpn = emptySDCPN }) => [
        id,
        { id, title, sdcpn, lastUpdated },
      ]),
    ),
  );
  storage.setItem(storedNetsKey, saved);
  return saved;
};
