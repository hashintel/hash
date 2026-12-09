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
 * conversation instance's blocks by message ID, and the blocks the next
 * message will get. It caches `hostContextFor` and is never the source.
 *
 * Flue builds a turn's first request before its start hooks run, so the
 * blocks for a new message must be known before it arrives. They are: the
 * Ledger a message sees is the one the previous response left. `refresh`, at
 * the end of each response, folds the history once into the next message's
 * blocks; the projection pins them to the newest message on first sight.
 * `fill`, at each delivery, folds the history before the newest message into
 * its blocks, and before any earlier message that has none, so a pin made
 * stale by a restart or by a response that ended without refreshing holds
 * only until the turn's next request. A message with nothing pinned or
 * filled projects without blocks.
 *
 * `fill` also drops the blocks of messages no longer in the history, so an
 * instance holds blocks only for the messages it still has, and the blocks
 * of those messages are kept as they were delivered. Flue gives an agent no
 * hook for an instance going away, so, as with the net view tracker, each
 * instance the process has served keeps its entry: its next blocks and those
 * of its current messages.
 */
export const createHostContextTracker = () => {
  type InstanceContext = {
    /** The blocks for the next message, from the end of the latest response. */
    next?: readonly string[];
    byMessage: Map<string, readonly string[]>;
  };
  const instances = new Map<string, InstanceContext>();
  const instance = (instanceId: string): InstanceContext => {
    const known: InstanceContext = instances.get(instanceId) ?? {
      byMessage: new Map(),
    };
    instances.set(instanceId, known);
    return known;
  };
  return {
    refresh: (instanceId: string, history: LedgerHistory): void => {
      instance(instanceId).next = hostContextFor({ historyBefore: history });
    },
    fill: (instanceId: string, history: LedgerHistory): void => {
      const { byMessage } = instance(instanceId);
      const present = new Set(history.messages.map(({ id }) => id));
      for (const messageId of byMessage.keys())
        if (!present.has(messageId)) byMessage.delete(messageId);
      const newest = history.messages.findLastIndex(isUserWords);
      for (const [index, message] of history.messages.entries())
        if (
          isUserWords(message) &&
          (index === newest || !byMessage.has(message.id))
        )
          byMessage.set(
            message.id,
            hostContextFor({
              historyBefore: { messages: history.messages.slice(0, index) },
            }),
          );
    },
    blocks: (
      instanceId: string,
      messageId: string,
      { newest }: { newest: boolean },
    ): readonly string[] => {
      const known = instances.get(instanceId);
      const blocks = known?.byMessage.get(messageId);
      if (blocks !== undefined) return blocks;
      if (!newest || known?.next === undefined) return [];
      known.byMessage.set(messageId, known.next);
      return known.next;
    },
  };
};

export type HostContextTracker = ReturnType<typeof createHostContextTracker>;
