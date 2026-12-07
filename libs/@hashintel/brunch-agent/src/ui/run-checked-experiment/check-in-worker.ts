import type { ExperimentCodeCheck } from "./check-experiment-code";
import type { CheckWorker, CheckWorkerRequest } from "./check-worker-protocol";
import type { AbortSignalLike } from "@hashintel/petrinaut-core";

export type CheckInWorkerOutcome =
  | { readonly kind: "checked"; readonly check: ExperimentCodeCheck }
  | { readonly kind: "timedOut" }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly message: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Runs one check in a worker of its own and resolves with its outcome.
 *
 * The time limit covers the whole round trip, the worker's start included.
 * When it passes, or `signal` aborts, the worker is terminated: a compile
 * can't be interrupted any other way. One worker per check means a
 * termination stops only its own check, and the next check starts clean.
 *
 * `readRequest` is called once the worker has started, so the request reads
 * the document as late as it can.
 */
export const checkInWorker = ({
  createWorker,
  readRequest,
  timeLimitMs,
  signal,
}: {
  createWorker: () => Promise<CheckWorker>;
  readRequest: () => CheckWorkerRequest;
  timeLimitMs: number;
  signal?: AbortSignalLike;
}): Promise<CheckInWorkerOutcome> => {
  if (signal?.aborted) return Promise.resolve({ kind: "aborted" });
  const { promise, resolve } = Promise.withResolvers<CheckInWorkerOutcome>();
  let worker: CheckWorker | undefined;
  let settled = false;

  const settle = (outcome: CheckInWorkerOutcome) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    worker?.terminate();
    resolve(outcome);
  };
  const onAbort = () => settle({ kind: "aborted" });
  const timer = setTimeout(() => settle({ kind: "timedOut" }), timeLimitMs);
  signal?.addEventListener("abort", onAbort, { once: true });

  createWorker().then(
    (created) => {
      if (settled) {
        created.terminate();
        return;
      }
      const started = created;
      worker = started;
      started.onmessage = ({ data }) =>
        settle(
          data.ok
            ? { kind: "checked", check: data.check }
            : { kind: "failed", message: data.message },
        );
      started.onerror = (event) =>
        settle({
          kind: "failed",
          message: event.message ?? "The check's worker failed to start.",
        });
      try {
        started.postMessage(readRequest());
      } catch (error) {
        settle({ kind: "failed", message: messageOf(error) });
      }
    },
    (error: unknown) => settle({ kind: "failed", message: messageOf(error) }),
  );
  return promise;
};
