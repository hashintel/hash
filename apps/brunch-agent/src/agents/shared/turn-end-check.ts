import { useAgentFinish } from "@flue/runtime";

import { turnEndMessage, type LedgerHistory } from "@hashintel/brunch-agent";

import { diagnostics } from "../../server/runtime-diagnostics.ts";

/**
 * The end-of-turn check both agents mount: when a turn would end with net
 * changes that no reflection names and no receipt of the turn listed, the
 * model hears of them once, in the same turn.
 */
export const useTurnEndCheck = ({
  instanceId,
  history,
}: {
  readonly instanceId: string;
  readonly history: () => Promise<LedgerHistory>;
}) =>
  useAgentFinish(async ({ append }) => {
    const recorded = await history();
    let message: ReturnType<typeof turnEndMessage>;
    try {
      message = turnEndMessage(recorded);
    } catch (error) {
      // The check is a report that requires nothing, so its failure must not
      // fail a turn that has already replied.
      diagnostics.report("ledger.turn-end-check", error, { instanceId });
      return;
    }
    if (message !== undefined) append(message);
  });
