/**
 * The Monte Carlo worker protocol running on the calling thread.
 *
 * Hosts without a thread primitive — unit tests, or a runtime whose worker
 * entry file is unavailable — get the same protocol over a plain callback
 * loopback. Compute batches still yield through `setTimeout`, so the calling
 * thread is shared rather than blocked, but nothing runs in parallel: this is
 * the correctness fallback, not the fast path.
 */
import { createInProcessWorker } from "../../../environment/in-process-worker";
import {
  attachMonteCarloWorker,
  type AttachMonteCarloWorkerOptions,
} from "./attach";

import type { WorkerLike } from "../../../environment/environment";
import type {
  MonteCarloToMainMessage,
  MonteCarloToWorkerMessage,
} from "./messages";

export function createInProcessMonteCarloWorker(
  options?: AttachMonteCarloWorkerOptions,
): WorkerLike {
  return createInProcessWorker<
    MonteCarloToWorkerMessage,
    MonteCarloToMainMessage
  >((runtime) => attachMonteCarloWorker(runtime, options), {
    // The protocol's handler is synchronous and stops the compute loop.
    terminateWith: { type: "cancel" },
  });
}
