import { answerCheckRequest } from "../client/hosts/petrinaut/experiments/run-checked-experiment/check-experiment-code";

import type { CheckWorkerRequest } from "../client/hosts/petrinaut/experiments/run-checked-experiment/check-experiment-code";
import type { CheckWorker } from "../client/hosts/petrinaut/experiments/run-checked-experiment/check-in-worker";

/**
 * The pre-run check's worker, answered in-process: a test environment has no
 * `Worker` that runs the real script. Like a worker, it posts `ready` on a
 * later task, copies the request, answers on a later task, and never posts
 * once terminated.
 */
export class InProcessCheckWorker implements CheckWorker {
  onmessage: CheckWorker["onmessage"] = null;
  // The check always loads in-process, so this never fires.
  onerror: CheckWorker["onerror"] = null;
  private terminated = false;

  constructor() {
    setTimeout(() => {
      if (!this.terminated) this.onmessage?.({ data: { kind: "ready" } });
    }, 0);
  }

  postMessage(request: CheckWorkerRequest) {
    const copy = structuredClone(request);
    setTimeout(() => {
      if (!this.terminated)
        this.onmessage?.({ data: answerCheckRequest(copy) });
    }, 0);
  }

  terminate() {
    this.terminated = true;
  }
}
