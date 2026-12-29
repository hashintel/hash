import type { PetrinautHandleCapabilities } from "../extensions/extensions";
import type { NetPatch } from "../patches";
import type { ReadableStore } from "../store";
import type { SDCPN } from "../types/sdcpn";

/**
 * A net id: a lowercase UUID (see `isPetrinautId`). Derive one from a legacy key
 * with `toPetrinautId`.
 */
export type DocumentId = string;

/** What a handle calls one change: the hash of the change in Automerge. */
export type ChangeId = string;

/**
 * A version of a net: the ids of the changes it ends on. One id, unless two
 * people changed the net at once and nobody has changed it since. Automerge
 * calls these the heads of a document.
 */
export type NetVersion = readonly ChangeId[];

/** Who made a change: a person, or an assistant that edits for one. */
export type ChangeAuthor = {
  readonly id: string;
  /** The name to show. */
  readonly name: string;
};

/** What the maker of a change says about it. Nothing checks that it is true. */
export type ChangeDetails = {
  /** Absent when the host did not say who edits the net. */
  readonly author?: ChangeAuthor;
  /**
   * What was done: the name of a mutation or of a command, `undo`, `redo` or
   * `restore`, or a name the host gives a change of its own.
   */
  readonly action?: string;
};

/** One change made to a net. */
export type NetChange = ChangeDetails & {
  readonly id: ChangeId;
  /** When it was made, in milliseconds since 1970. */
  readonly time: number;
};

/** What a handle reports each time its net changes. */
export type DocChangeEvent = {
  /** `remote` for a change that did not come through this handle. */
  readonly source: "local" | "remote";
  /** The changes that arrived: one, or as many as somebody else made meanwhile. */
  readonly changes: readonly NetChange[];
  /** How the net differs from the one reported before. */
  readonly patches: readonly NetPatch[];
  /** The net as it is now. */
  readonly next: SDCPN;
};

/** The changes a handle keeps, and the nets they made. */
export type NetLog = {
  /** Every change kept, oldest first. */
  readonly changes: ReadableStore<readonly NetChange[]>;
  /** The net as it was at `version`, or `undefined` for one that is not kept. */
  at(this: void, version: NetVersion): SDCPN | undefined;
};

/**
 * A net, wherever it is kept. The host makes one: `createJsonDocHandle` keeps
 * a net in memory, and a host with a store of its own writes a handle on it.
 *
 * A handle holds a net and applies patches to it. Undo, the rules of the
 * host and the extensions that are off are the business of the instance that
 * `createPetrinaut` builds on it.
 */
export interface PetrinautDocHandle {
  readonly id: DocumentId;
  readonly capabilities?: PetrinautHandleCapabilities;

  /**
   * The net as it is now. It never changes in place: another net is another
   * object, and the same net the same one.
   */
  doc(this: void): SDCPN;
  /** Which version of the net `doc` gives. */
  version(this: void): NetVersion;
  /**
   * Makes one change to the net out of `patches`, and reports it to every
   * subscriber before it returns. `null` when the net stays as it is: for a
   * handle that is read-only, or that can no longer keep a change. The
   * handle keeps `details` with the change.
   */
  apply(
    this: void,
    patches: readonly NetPatch[],
    details?: ChangeDetails,
  ): NetChange | null;
  /** Calls `listener` on each change until the function it returns is called. */
  subscribe(this: void, listener: (event: DocChangeEvent) => void): () => void;

  /** Absent on a handle that keeps no past change. */
  readonly log?: NetLog;
}
