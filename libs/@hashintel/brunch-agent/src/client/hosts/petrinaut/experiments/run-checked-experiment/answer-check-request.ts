import { checkExperimentCode } from "./check-experiment-code";

import type {
  CheckWorkerAnswer,
  CheckWorkerRequest,
} from "./check-worker-protocol";

/** The check's worker's answer to `request`: the check, or why it threw. */
export const answerCheckRequest = (
  request: CheckWorkerRequest,
): CheckWorkerAnswer => {
  try {
    return { kind: "checked", check: checkExperimentCode(request) };
  } catch (error) {
    return {
      kind: "failed",
      message: error instanceof Error ? error.message : String(error),
    };
  }
};
