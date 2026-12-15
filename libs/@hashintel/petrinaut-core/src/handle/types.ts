import type { PetrinautHandleCapabilities } from "../extensions/extensions";
import type { ReadableStore } from "../store";
import type { SDCPN } from "../types/sdcpn";

/**
 * A net id: a lowercase UUID (see `isPetrinautId`). Derive one from a legacy key
 * with `toPetrinautId`.
 */
export type DocumentId = string;

export type DocHandleState = "loading" | "ready" | "deleted" | "unavailable";

export type PetrinautPatch = {
  op: "add" | "remove" | "replace";
  path: (string | number)[];
  value?: unknown;
};

export type DocChangeEvent = {
  next: SDCPN;
  /** When given, applying them to the document before the change gives `next`. */
  patches?: PetrinautPatch[];
  source?: "local" | "remote";
  /**
   * Present when the change put the document at an entry of the handle's
   * history instead of editing it: an undo, a redo or a jump. `index` is the
   * entry's place in `history.entries`.
   */
  restored?: { index: number };
};

export type HistoryEntry = {
  timestamp: string;
};

export interface PetrinautHistory {
  /** Apply the most recent inverse patches. Returns true if anything was undone. */
  undo(): boolean;
  /** Re-apply the most recently undone patches. Returns true if anything was redone. */
  redo(): boolean;
  /** Jump to an arbitrary point in history. Returns true if the index changed. */
  goToIndex(index: number): boolean;
  /** Drop the entire history. */
  clear(): void;

  readonly canUndo: ReadableStore<boolean>;
  readonly canRedo: ReadableStore<boolean>;

  /**
   * Ordered timestamps of the history checkpoints. Index 0 is the initial
   * state; index N is the state after the Nth mutation.
   */
  readonly entries: ReadableStore<readonly HistoryEntry[]>;

  /** Position of the current state within {@link entries}. */
  readonly currentIndex: ReadableStore<number>;
}

/**
 * A document the editor reads and changes, whatever stores it.
 *
 * The editor relies on the rule written on each member.
 * `docHandleContractChecks` holds the same rules as checks to run a handle
 * against.
 */
export interface PetrinautDocHandle {
  /**
   * Unique to the document, and the same for as long as the handle lives:
   * simulation and language-server state is kept per id.
   */
  readonly id: DocumentId;
  /**
   * What the handle allows. A handle with `readonly` set ignores `change`:
   * it leaves the document as it is and emits nothing.
   */
  readonly capabilities?: PetrinautHandleCapabilities;
  readonly state: ReadableStore<DocHandleState>;
  /** Resolves once `state` is `ready`; `doc()` returns the document from then on. */
  whenReady(): Promise<void>;
  /**
   * The document as it is now: the same object on every call until the
   * document changes, and a new object after each change. An object returned
   * earlier is never modified.
   *
   * The document holds nothing the handle's capabilities rule out, from the
   * first call on: it equals what `sanitizeSDCPNForExtensions` returns for it.
   * A mutation sanitizes the whole document, so anything a handle leaves in
   * is removed by the first edit, whatever that edit is about. A handle over
   * a store sanitizes a document once, when it is imported into the store.
   */
  doc(): SDCPN | undefined;
  /**
   * Runs `fn` on a draft of the document before returning, and `doc()`
   * returns the result from then on. When `fn` throws, the document stays as
   * it was, nothing is emitted, and the throw reaches the caller. When `fn`
   * changes nothing, the document object stays the same and nothing is
   * emitted.
   */
  change(fn: (draft: SDCPN) => void): void;
  /**
   * Calls `listener` once for each change to the document, before the
   * `change` that made it returns, with the object `doc()` then returns as
   * `next`. Returns the function that ends the subscription.
   */
  subscribe(listener: (event: DocChangeEvent) => void): () => void;
  /**
   * Optional. Present on handles that track local history (Immer-backed,
   * Automerge-backed, ...). Read-only mirror handles omit it.
   */
  readonly history?: PetrinautHistory;
}
