/**
 * How a turn that crashes ended reads to a client: Pi Durable ends a run
 * whose work a crash kept cutting off, at `settings.restartLimit` restarts
 * in a row (`restart_limit`), or once a model request the host kept dying
 * during has no retry left (`interrupted`). Its inputs settle `unanswered`
 * with that reason, which tells the ending from a user's stop (`aborted`):
 * the stream ends with an `error` chunk instead of an `abort`.
 */
import type { RunFailureReason } from "@earendil-works/pi-durable";

const crashReasons = new Set<string>([
  "restart_limit",
  "interrupted",
] satisfies RunFailureReason[]);

/** Whether a run, or an input it settled, ended because crashes kept cutting it off. */
export const endedByCrashes = (reason: string): boolean =>
  crashReasons.has(reason);

/** Why the stream of an input a crash-ended run left unanswered errors. */
export const crashEndingErrorText =
  "The turn stopped because the server failed repeatedly.";
