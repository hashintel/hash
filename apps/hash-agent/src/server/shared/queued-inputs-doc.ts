/**
 * A conversation's inputs that were admitted while queued, with their client delivery keys. Pi keeps a queued input's
 * content only in its inbox item, which withdrawal deletes, and a withdrawn input has no transcript entry, so this is
 * where a queued or recently withdrawn send stays visible. Admission adds a record only for an input it leaves queued,
 * and trims records once their submission is placed (its transcript entry then holds the key and public content) or
 * withdrawn outside the newest `queuedInputTerminalRetention` terminal submissions.
 */
import { defineDoc, type SubmissionId } from "@earendil-works/pi-durable";

import type { LedgerComment } from "@hashintel/brunch-agent";

export type QueuedInput = {
  readonly submissionId: SubmissionId;
  /** The key the client sent, unchanged. */
  readonly clientDeliveryKey: string;
  /** The human text admitted, whole (present on spoken sends). */
  readonly text?: string;
  /** The Ledger comments admitted, whole (present on comment sends). */
  readonly comments?: LedgerComment[];
};

/** Newest terminal submissions whose withdrawn unplaced inputs stay retained in `QueuedInputsDoc`. */
export const queuedInputTerminalRetention = 64;

/** In admission order, so in ascending submission order. */
export const QueuedInputsDoc = defineDoc<{ inputs: QueuedInput[] }>({
  kind: "hash-agent.queued-inputs",
  version: 1,
  scope: "conversation",
  history: "latest",
  fork: "current",
  initial: () => ({ inputs: [] }),
  checkpointWhen: (value, _ops, { deltasSinceBase }) =>
    deltasSinceBase >= 16 || value.inputs.length === 0,
});
