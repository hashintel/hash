/**
 * Runs `checkExperimentCode` off the page's main thread: `ready` once loaded,
 * then one message in, one answer out. Compiling a request's code can take as
 * long as its code makes it, so the page waits for the answer with a time
 * limit and terminates the worker when the limit passes.
 */
// First, so the globals exist before any import below evaluates.
import "./define-refresh-globals";
import { answerCheckRequest } from "./check-experiment-code";

import type { CheckWorkerRequest } from "./check-experiment-code";
import type { CheckWorkerReply } from "./check-in-worker";

const reply = (message: CheckWorkerReply) => postMessage(message);

addEventListener("message", (event: MessageEvent<CheckWorkerRequest>) => {
  reply(answerCheckRequest(event.data));
});

// The imports above, the TypeScript compiler among them, have evaluated.
reply({ kind: "ready" });
