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

/** Who made a change. */
export type ChangeAuthor =
  /** Someone using the editor. */
  | { readonly kind: "user" }
  /** A plugin, on its own account. */
  | { readonly kind: "plugin"; readonly pluginId: string }
  /**
   * An AI assistant that a plugin runs: the conversation and the tool call
   * that made the change, where the plugin gives them.
   */
  | {
      readonly kind: "assistant";
      readonly pluginId: string;
      readonly conversationId?: string;
      readonly toolCallId?: string;
    };

/** What a change was, who made it, and which changes belong with it. */
export type ChangeDetails = {
  /** The mutation or command that made the change, and its input as given. */
  readonly action?: { readonly name: string; readonly input: unknown };
  readonly author?: ChangeAuthor;
  /**
   * Changes in a row with the same group, such as the edits of one assistant
   * turn, make one history entry, undone together.
   */
  readonly group?: string;
};

export type DocChangeEvent = {
  next: SDCPN;
  patches?: PetrinautPatch[];
  source?: "local" | "remote";
  /** What the change was, as given to `change`. Absent for a restore. */
  details?: ChangeDetails;
  /**
   * Present when the change put the document at an entry of the handle's
   * history instead of editing it: an undo, a redo or a jump. `index` is the
   * entry's place in `history.entries`.
   */
  restored?: { index: number };
};

export type HistoryEntry = {
  /** When the entry's last change was made. */
  timestamp: string;
  /**
   * The details of each change the entry holds, in the order made: one, or
   * several that share a group. Absent for the initial state.
   */
  changes?: readonly ChangeDetails[];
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

export interface PetrinautDocHandle {
  readonly id: DocumentId;
  readonly capabilities?: PetrinautHandleCapabilities;
  readonly state: ReadableStore<DocHandleState>;
  whenReady(): Promise<void>;
  doc(): SDCPN | undefined;
  /** Changes the document; `details` say what the change was, for history and subscribers. */
  change(fn: (draft: SDCPN) => void, details?: ChangeDetails): void;
  subscribe(listener: (event: DocChangeEvent) => void): () => void;
  /**
   * Optional. Present on handles that track local history (Immer-backed,
   * Automerge-backed, ...). Read-only mirror handles omit it.
   */
  readonly history?: PetrinautHistory;
}
