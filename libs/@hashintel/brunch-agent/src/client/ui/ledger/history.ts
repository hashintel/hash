import {
  foldCommits,
  projectLedger,
  type LedgerHistoryMessage,
  type LedgerProjection,
  type LedgerState,
} from "@hashintel/brunch-agent";

export type FoldedLedgerHistory = {
  /** The conversation history the Ledger was folded from. */
  readonly messages: readonly LedgerHistoryMessage[];
  /** Accepted commits, for the tab's activity badge: each is something new to read. */
  readonly activityIdentities: readonly string[];
  /** The folded Ledger; absent before the first commit. */
  readonly ledger: LedgerState | undefined;
  /** What the Ledger shows, projected from `ledger`. */
  readonly projection: LedgerProjection | undefined;
};

/** Folds only accepted commits; refused, failed, pending and unbound calls never appear. */
export const foldLedgerHistory = (
  messages: readonly LedgerHistoryMessage[],
): FoldedLedgerHistory => {
  const { commits, state } = foldCommits({ messages });
  const ledger = commits.length > 0 ? state : undefined;
  return {
    messages,
    activityIdentities: commits.map(({ commitId }) => commitId),
    ledger,
    projection: ledger && projectLedger(ledger),
  };
};

/** The history before any message has loaded. */
export const emptyLedgerHistory: FoldedLedgerHistory = {
  messages: [],
  activityIdentities: [],
  ledger: undefined,
  projection: undefined,
};
