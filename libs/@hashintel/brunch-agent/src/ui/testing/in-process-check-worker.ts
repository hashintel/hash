import { checkExperimentCode } from "../run-checked-experiment/check-experiment-code";

import type {
  CheckWorker,
  CheckWorkerReply,
  CheckWorkerRequest,
} from "../run-checked-experiment/check-worker-protocol";

/**
 * The pre-run check's worker, answered in-process: a test environment has no
 * `Worker` that runs the real script. Like a worker, it copies the request,
 * answers on a later task, and never answers once terminated.
 */
export class InProcessCheckWorker implements CheckWorker {
  onmessage: CheckWorker["onmessage"] = null;
  // The check always loads in-process, so this never fires.
  onerror: CheckWorker["onerror"] = null;
  private terminated = false;

  postMessage(request: CheckWorkerRequest) {
    const copy = structuredClone(request);
    setTimeout(() => {
      if (this.terminated) return;
      let data: CheckWorkerReply;
      try {
        data = { ok: true, check: checkExperimentCode(copy) };
      } catch (error) {
        data = {
          ok: false,
          message: error instanceof Error ? error.message : String(error),
        };
      }
      this.onmessage?.({ data });
    }, 0);
  }

  terminate() {
    this.terminated = true;
  }
}
