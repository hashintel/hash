import type { ExperimentCodeCheck } from "./check-experiment-code";
import type { CheckWorker, CheckWorkerRequest } from "./check-worker-protocol";
import type { AbortSignalLike } from "@hashintel/petrinaut-core";

export type CheckInWorkerOutcome =
  | { readonly kind: "checked"; readonly check: ExperimentCodeCheck }
  /** The worker didn't load within `startTimeLimitMs`. */
  | { readonly kind: "startTimedOut" }
  /** The worker loaded, but the check took longer than `timeLimitMs`. */
  | { readonly kind: "timedOut" }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly message: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Checks `request` in a worker of its own and resolves with the outcome.
 *
 * Two limits, one after the other: `startTimeLimitMs` covers loading the
 * worker, until it posts `ready`, and `timeLimitMs` covers the check, from
 * then until its answer. When either passes, or `signal` aborts, the worker
 * is terminated: a compile can't be interrupted any other way. One worker per
 * check means a termination stops only its own check, and the next check
 * starts clean. The worker is sent `request` once it posts `ready`.
 */
export const checkInWorker = ({
  createWorker,
  request,
  startTimeLimitMs,
  timeLimitMs,
  signal,
}: {
  createWorker: () => Promise<CheckWorker>;
  request: CheckWorkerRequest;
  startTimeLimitMs: number;
  timeLimitMs: number;
  signal?: AbortSignalLike;
}): Promise<CheckInWorkerOutcome> => {
  if (signal?.aborted) return Promise.resolve({ kind: "aborted" });
  const { promise, resolve } = Promise.withResolvers<CheckInWorkerOutcome>();
  let worker: CheckWorker | undefined;
  let asked = false;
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
  let timer = setTimeout(
    () => settle({ kind: "startTimedOut" }),
    startTimeLimitMs,
  );
  signal?.addEventListener("abort", onAbort, { once: true });

  const check = (started: CheckWorker) => {
    clearTimeout(timer);
    timer = setTimeout(() => settle({ kind: "timedOut" }), timeLimitMs);
    asked = true;
    try {
      started.postMessage(request);
    } catch (error) {
      settle({ kind: "failed", message: messageOf(error) });
    }
  };

  createWorker().then(
    (created) => {
      if (settled) {
        created.terminate();
        return;
      }
      const started = created;
      worker = started;
      started.onmessage = ({ data }) => {
        if (data.kind === "ready") {
          if (!asked) check(started);
          return;
        }
        if (!asked) {
          settle({
            kind: "failed",
            message: "The check's worker answered before it was asked.",
          });
          return;
        }
        settle(
          data.kind === "checked"
            ? { kind: "checked", check: data.check }
            : data,
        );
      };
      started.onerror = (event) =>
        settle({
          kind: "failed",
          message: event.message ?? "The check's worker failed to start.",
        });
    },
    (error: unknown) => settle({ kind: "failed", message: messageOf(error) }),
  );
  return promise;
};
