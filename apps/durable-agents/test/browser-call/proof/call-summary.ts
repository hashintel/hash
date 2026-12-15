import type { BrowserCallRecord } from "../../../src/browser-call/browser-call";

/**
 * A browser-call record as a proof logs it: an explicit list of its state
 * fields. Never its capability or binding, which authenticate browser-call
 * operations, nor its input, output or metadata.
 */
export const callSummary = ({
  toolCallId,
  toolName,
  status,
  issuedAt,
  expiresAt,
  task,
  doorbell,
  claimed,
  claimant,
  started,
  leaseUntil,
}: BrowserCallRecord) => ({
  toolCallId,
  toolName,
  status,
  issuedAt,
  expiresAt,
  task,
  doorbell,
  claimed,
  claimant,
  started,
  leaseUntil,
});
