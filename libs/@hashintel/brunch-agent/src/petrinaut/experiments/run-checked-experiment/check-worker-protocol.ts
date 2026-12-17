import type {
  checkExperimentCode,
  ExperimentCodeCheck,
} from "./check-experiment-code";

/** What the page sends the check's worker: the net, imports and request as plain data. */
export type CheckWorkerRequest = Parameters<typeof checkExperimentCode>[0];

/** The worker's answer to a request: the check, or why it threw. */
export type CheckWorkerAnswer =
  | { readonly kind: "checked"; readonly check: ExperimentCodeCheck }
  | { readonly kind: "failed"; readonly message: string };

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
