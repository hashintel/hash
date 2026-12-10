import { useAgentFinish } from "@flue/runtime";

import { turnEndMessage, type LedgerHistory } from "@hashintel/brunch-agent";

/**
 * The end-of-turn check both agents mount: when a turn would end with net
 * changes that no reflection names and no receipt of the turn listed, the
 * model hears of them once, in the same turn.
 */
export const useTurnEndCheck = (history: () => Promise<LedgerHistory>) =>
  useAgentFinish(async ({ append }) => {
    const message = turnEndMessage(await history());
    if (message !== undefined) append(message);
  });
