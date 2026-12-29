import type { SDCPN } from "@hashintel/petrinaut-core";

/** A net this browser saved before nets were kept in Automerge. */
export type StoredNet = {
  id: string;
  title: string;
  /** When the net was last edited, as an ISO timestamp. */
  lastUpdated: string;
  definition: SDCPN;
};

/**
 * A saved entry this version of Petrinaut cannot read. The import names it
 * and leaves it where it is.
 */
export type UnreadableNet = {
  /** The key the entry is saved under. */
  key: string;
  /** The entry's own title, when it has one that can be read. */
  title: string | null;
};
