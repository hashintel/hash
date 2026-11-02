/**
 * The server's state: conversations with their messages, the views drawn in
 * them and the edits proposed in them. In memory, bounded; the interface is
 * what a SQLite store would implement to survive a restart.
 */

import { randomUUID } from "node:crypto";

import type { AgentMessage } from "../model/provider";
import type { RenderedView } from "../tools";

export interface Proposal {
  id: string;
  path: string;
  before: string;
  after: string;
  reason: string;
  status: "open" | "accepted" | "rejected";
}

export interface Conversation {
  id: string;
  createdAt: string;
  messages: AgentMessage[];
  views: (RenderedView & { id: string })[];
  proposals: Proposal[];
  /** True while a turn runs; a second message waits for it to end. */
  busy: boolean;
}

export interface ConversationStore {
  create: () => Conversation;
  get: (id: string) => Conversation | undefined;
  /** Replaces a conversation with what `change` makes of it; undefined when there is none. */
  update: (
    id: string,
    change: (conversation: Conversation) => Conversation,
  ) => Conversation | undefined;
}

export const createMemoryStore = (
  options: { limit?: number } = {},
): ConversationStore => {
  const limit = options.limit ?? 200;
  const conversations = new Map<string, Conversation>();
  return {
    create: () => {
      // The oldest goes first once the limit is reached; a Map iterates in insertion order.
      if (conversations.size >= limit) {
        const oldest = conversations.keys().next().value;
        if (oldest !== undefined) {
          conversations.delete(oldest);
        }
      }
      const conversation: Conversation = {
        id: randomUUID(),
        createdAt: new Date().toISOString(),
        messages: [],
        views: [],
        proposals: [],
        busy: false,
      };
      conversations.set(conversation.id, conversation);
      return conversation;
    },
    get: (id) => conversations.get(id),
    update: (id, change) => {
      const current = conversations.get(id);
      if (current === undefined) {
        return undefined;
      }
      const next = change(current);
      conversations.set(id, next);
      return next;
    },
  };
};
