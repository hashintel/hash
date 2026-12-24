// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient declaration a host must see without importing it
/// <reference path="./worker-inline-import.d.ts" />

import type {
  CheckWorkerAnswer,
  CheckWorkerRequest,
  ExperimentCodeCheck,
} from "./check-experiment-code";
import type { AbortSignalLike } from "@hashintel/petrinaut-core";

/**
 * What the worker posts: `ready` once its module has loaded, so the page can
 * time loading and checking apart, then its answer to the one request.
 */
export type CheckWorkerReply = { readonly kind: "ready" } | CheckWorkerAnswer;

/** The part of a `Worker` the check uses, so tests can stand in for it. */
export type CheckWorker = {
  onmessage: ((event: { readonly data: CheckWorkerReply }) => void) | null;
  /** A worker whose script fails to load fires this, without a message. */
  onerror: ((event: { readonly message?: string }) => void) | null;
  postMessage(request: CheckWorkerRequest): void;
  terminate(): void;
};

/**
 * Starts a worker for one check. The worker's script is inlined into the chunk
 * this `import()` loads, as Petrinaut's language worker is, so a host bundling
 * this library has no separate worker file to copy; the chunk, which carries
 * Petrinaut's TypeScript lowering, loads on the first check.
 */
export const createCheckWorker = async (): Promise<CheckWorker> => {
  const { default: CheckExperimentCodeWorker } =
    await import("./check-experiment-code.worker.ts?worker&inline");
  return new CheckExperimentCodeWorker() as CheckWorker;
};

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
