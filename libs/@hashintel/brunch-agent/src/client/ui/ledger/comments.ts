import {
  ledgerCommentsMessage,
  type LedgerComment,
} from "@hashintel/brunch-agent";

import type { HostSend } from "../../flue/open-session";

export type PendingCommentsState = {
  /** Comments the user has written but not yet admitted to Brunch. */
  readonly comments: readonly LedgerComment[];
  readonly sending: "idle" | "pending" | "failed" | "uncertain";
};

type Attempt = {
  id: string;
  comments: readonly LedgerComment[];
  uncertain: boolean;
};

const createPendingComments = () => {
  let state: PendingCommentsState = { comments: [], sending: "idle" };
  // An ambiguous POST is retried with its original delivery key and payload.
  // `uncertain` stays set once any send of the attempt may have arrived: a
  // later failure of a retry, whatever its kind, says nothing about that send.
  let attempt: Attempt | undefined;
  const listeners = new Set<() => void>();
  const publish = (next: PendingCommentsState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const locked = () =>
    state.sending === "pending" || state.sending === "uncertain";
  return {
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: (): PendingCommentsState => state,
    add: (comment: Omit<LedgerComment, "id">): LedgerComment => {
      const added = { ...comment, id: `n-${crypto.randomUUID()}` };
      publish({ ...state, comments: [...state.comments, added] });
      return added;
    },
    edit: (id: string, text: string) => {
      if (locked()) return;
      publish({
        ...state,
        comments: state.comments.map((comment) =>
          comment.id === id ? { ...comment, text } : comment,
        ),
      });
    },
    remove: (id: string) => {
      if (locked()) return;
      publish({
        ...state,
        comments: state.comments.filter((comment) => comment.id !== id),
      });
    },
    discard: () => {
      if (locked()) return;
      attempt = undefined;
      publish({ comments: [], sending: "idle" });
    },
    /** `sendTurn` answers on admission, not once the reply has finished. */
    send: (sendTurn: HostSend) => {
      if (state.sending === "pending" || state.comments.length === 0) return;
      if (attempt === undefined) {
        if (state.comments.some(({ text }) => text.trim() === "")) return;
        attempt = {
          id: crypto.randomUUID(),
          comments: state.comments.map((comment) => ({
            ...comment,
            text: comment.text.trim(),
          })),
          uncertain: false,
        };
      }
      const sent = attempt;
      publish({ ...state, sending: "pending" });
      const sentIds = new Set(sent.comments.map(({ id }) => id));
      void sendTurn({
        messageId: sent.id,
        ledgerComments: true,
        text: ledgerCommentsMessage(sent.comments).body,
      }).then((outcome) => {
        if (outcome === "admitted") {
          attempt = undefined;
          publish({
            comments: state.comments.filter(({ id }) => !sentIds.has(id)),
            sending: "idle",
          });
          return;
        }
        const uncertain = sent.uncertain || outcome === "unconfirmed";
        sent.uncertain = uncertain;
        if (!uncertain) attempt = undefined;
        publish({ ...state, sending: uncertain ? "uncertain" : "failed" });
      });
    },
  };
};

export type PendingComments = ReturnType<typeof createPendingComments>;

// Both surfaces share a store per editor AND owner: record addresses have
// meaning only in that conversation, even when Clear chat keeps the net, and
// a pending batch belongs to the actor and endpoint it was written for. An
// editor counts by its object, so another editor of the same net starts
// afresh.
const editors = new WeakMap<object, Map<string, PendingComments>>();
/**
 * The pending comments of `owner` in this editor: `owner` names the actor,
 * the endpoint and the conversation (`hostTurnOwnerOf`).
 */
export const pendingCommentsFor = (definitionStore: object, owner: string) => {
  let owners = editors.get(definitionStore);
  if (owners === undefined) {
    owners = new Map();
    editors.set(definitionStore, owners);
  }
  let comments = owners.get(owner);
  if (comments === undefined) {
    comments = createPendingComments();
    owners.set(owner, comments);
  }
  return comments;
};
