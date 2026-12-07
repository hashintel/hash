/**
 * Runs `checkExperimentCode` off the page's main thread: one message in, one
 * reply out. Compiling a request's code can take as long as its code makes it,
 * so the page waits for the reply with a time limit and terminates the worker
 * when the limit passes.
 */
// First, so the globals exist before any import below evaluates.
import "./define-refresh-globals";
import { checkExperimentCode } from "./check-experiment-code";

import type {
  CheckWorkerReply,
  CheckWorkerRequest,
} from "./check-worker-protocol";

addEventListener("message", (event: MessageEvent<CheckWorkerRequest>) => {
  let reply: CheckWorkerReply;
  try {
    reply = { ok: true, check: checkExperimentCode(event.data) };
  } catch (error) {
    reply = {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  postMessage(reply);
});
