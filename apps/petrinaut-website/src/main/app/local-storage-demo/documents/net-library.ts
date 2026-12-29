import { emptySDCPN } from "../../shared/empty-sdcpn";

import type { WritableCapabilities } from "./automerge/create-automerge-doc-handle";
import type {
  PetrinautDocHandle,
  ReadableStore,
  SDCPN,
} from "@hashintel/petrinaut-core";

/** A net as the list of this browser profile's nets names it. */
export type NetRecord = {
  readonly id: string;
  readonly title: string;
  /** ISO timestamp of the last edit made in this browser profile. */
  readonly lastUpdated: string;
};

/** A net of the library, open for editing. */
export type OpenLibraryNet = {
  readonly handle: PetrinautDocHandle;
  /**
   * Why the editor does not show the stored net as it is now, or `null`.
   * While there is a reason, the editor shows the last version it could show.
   */
  readonly problem: ReadableStore<string | null>;
  /** The net's title as stored now. */
  readonly readTitle: () => string;
  /** Gives the net another title, in its own document and in the list. */
  readonly rename: (title: string) => void;
  readonly close: () => void;
};

/** The nets of this browser profile, and the way to add one and to edit one. */
export type NetLibrary = {
  /** Every net of the profile, in no particular order. */
  readonly nets: ReadableStore<readonly NetRecord[]>;
  /** Stores a new net and lists it. Rejects when the browser does not keep it. */
  readonly create: (net: {
    readonly title: string;
    readonly definition: SDCPN;
  }) => Promise<NetRecord>;
  /**
   * Stores a net that was saved before the library existed, under its own id,
   * and lists it with the time it was last edited. A net the library lists
   * already is left as it is. Rejects when the browser does not keep the net.
   */
  readonly importNet: (net: {
    readonly id: string;
    readonly title: string;
    readonly definition: SDCPN;
    /** ISO timestamp of the net's last edit. */
    readonly lastUpdated: string;
  }) => Promise<void>;
  /** Opens a listed net for editing. The caller closes it. */
  readonly open: (net: {
    readonly id: string;
    readonly capabilities: WritableCapabilities;
  }) => Promise<OpenLibraryNet>;
};

/**
 * This tab's library of nets. Automerge and its WebAssembly load with the
 * first call, so a page that opens no net of this browser does not load them.
 */
export const tabNetLibrary = async (): Promise<NetLibrary> => {
  const { openTabNetLibrary } = await import("./automerge/tab-net-library");
  return openTabNetLibrary();
};

/** The net edited last, when there is one. */
export const latestNet = (nets: readonly NetRecord[]): NetRecord | undefined =>
  nets.toSorted(
    (left, right) =>
      new Date(right.lastUpdated).getTime() -
      new Date(left.lastUpdated).getTime(),
  )[0];

/** Adds an empty net to `library` and returns it. */
export const startEmptyNet = (library: NetLibrary): Promise<NetRecord> =>
  library.create({ title: "New Process", definition: emptySDCPN });

/** The net edited last, or a new empty one when `library` has none. */
export const latestOrNewNet = async (library: NetLibrary): Promise<NetRecord> =>
  latestNet(library.nets.get()) ?? (await startEmptyNet(library));
