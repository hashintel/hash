/**
 * Context the host supplies beside the user's own message, for the model to
 * read with it. Each block is a pure function of the history before that
 * message, so a message carries the same blocks in every later request and
 * appending a turn leaves earlier messages, and the provider's cached prefix,
 * unchanged.
 */

import {
  foldCommits,
  type LedgerHistory,
  type LedgerHistoryMessage,
  renderLedgerView,
} from "@hashintel/brunch-agent";

/**
 * The host's blocks for the user's message that follows `historyBefore`:
 * today the Ledger as it stood then, or nothing while it is empty.
 */
export const hostContextFor = ({
  historyBefore,
}: {
  historyBefore: LedgerHistory;
}): readonly string[] => {
  const view = renderLedgerView(foldCommits(historyBefore));
  return view === undefined ? [] : [view];
};

/** A message of the user's own words, not a signal such as a comment turn. */
const isUserWords = (message: LedgerHistoryMessage) =>
  message.role === "user" && (message.purpose ?? "user") === "user";

/**
 * Process-local, one per agent module like the net view tracker: each
 * conversation instance's blocks by message ID. It caches `hostContextFor`
 * and is never the source; a block computed after a restart is the one
 * computed at delivery. Each delivery fills every user message that lacks
 * an entry, with one fold of the history before it, so a restart heals at
 * the next delivery. A message without an entry projects without blocks.
 */
export const createHostContextTracker = () => {
  const instances = new Map<string, Map<string, readonly string[]>>();
  return {
    fill: (instanceId: string, history: LedgerHistory): void => {
      const known =
        instances.get(instanceId) ?? new Map<string, readonly string[]>();
      instances.set(instanceId, known);
      for (const [index, message] of history.messages.entries())
        if (isUserWords(message) && !known.has(message.id))
          known.set(
            message.id,
            hostContextFor({
              historyBefore: { messages: history.messages.slice(0, index) },
            }),
          );
    },
    blocks: (instanceId: string, messageId: string): readonly string[] =>
      instances.get(instanceId)?.get(messageId) ?? [],
  };
};

export type HostContextTracker = ReturnType<typeof createHostContextTracker>;
