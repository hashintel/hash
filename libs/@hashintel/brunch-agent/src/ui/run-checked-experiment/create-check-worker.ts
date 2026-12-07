// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient declaration a host must see without importing it
/// <reference path="./worker-inline-import.d.ts" />

import type { CheckWorker } from "./check-worker-protocol";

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
