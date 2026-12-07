import type {
  checkExperimentCode,
  ExperimentCodeCheck,
} from "./check-experiment-code";

/** What the page sends the check's worker: the net, imports and request as plain data. */
export type CheckWorkerRequest = Parameters<typeof checkExperimentCode>[0];

/** The worker's one reply: the check, or why it threw. */
export type CheckWorkerReply =
  | { readonly ok: true; readonly check: ExperimentCodeCheck }
  | { readonly ok: false; readonly message: string };

/** The part of a `Worker` the check uses, so tests can stand in for it. */
export type CheckWorker = {
  onmessage: ((event: { readonly data: CheckWorkerReply }) => void) | null;
  /** A worker whose script fails to load fires this, without a message. */
  onerror: ((event: { readonly message?: string }) => void) | null;
  postMessage(request: CheckWorkerRequest): void;
  terminate(): void;
};
