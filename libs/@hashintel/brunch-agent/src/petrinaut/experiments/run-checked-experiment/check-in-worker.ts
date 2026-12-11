import type { ExperimentCodeCheck } from "./check-experiment-code";
import type { CheckWorker, CheckWorkerRequest } from "./check-worker-protocol";
import type { AbortSignalLike } from "@hashintel/petrinaut-core";

export type CheckInWorkerOutcome =
  | {
      readonly kind: "checked";
      readonly check: ExperimentCodeCheck;
      /** The request the worker checked, as `readRequest` returned it. */
      readonly request: CheckWorkerRequest;
    }
  /** The worker didn't load within `startTimeLimitMs`. */
  | { readonly kind: "startTimedOut" }
  /** The worker loaded, but the check took longer than `timeLimitMs`. */
  | { readonly kind: "timedOut" }
  | { readonly kind: "aborted" }
  | { readonly kind: "failed"; readonly message: string };

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Runs one check in a worker of its own and resolves with its outcome.
 *
 * Two limits, one after the other: `startTimeLimitMs` covers loading the
 * worker, until it posts `ready`, and `timeLimitMs` covers the check, from
 * then until its answer. When either passes, or `signal` aborts, the worker
 * is terminated: a compile can't be interrupted any other way. One worker per
 * check means a termination stops only its own check, and the next check
 * starts clean.
 *
 * `readRequest` is called once the worker is ready, so the request reads the
 * document as late as it can.
 */
export const checkInWorker = ({
  createWorker,
  readRequest,
  startTimeLimitMs,
  timeLimitMs,
  signal,
}: {
  createWorker: () => Promise<CheckWorker>;
  readRequest: () => CheckWorkerRequest;
  startTimeLimitMs: number;
  timeLimitMs: number;
  signal?: AbortSignalLike;
}): Promise<CheckInWorkerOutcome> => {
  if (signal?.aborted) return Promise.resolve({ kind: "aborted" });
  const { promise, resolve } = Promise.withResolvers<CheckInWorkerOutcome>();
  let worker: CheckWorker | undefined;
  let request: CheckWorkerRequest | undefined;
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
    try {
      request = readRequest();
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
          if (request === undefined) check(started);
          return;
        }
        if (request === undefined) {
          settle({
            kind: "failed",
            message: "The check's worker answered before it was asked.",
          });
          return;
        }
        settle(
          data.kind === "checked"
            ? { kind: "checked", check: data.check, request }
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
