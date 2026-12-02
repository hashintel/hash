import { Context } from "@temporalio/activity";

import { getPreviousAttemptFailure } from "@local/hash-backend-utils/flows/signal-step-attempts";

/** The type of the failure an attempt throws when it's known not to have sent the email, so the next one can. */
export const emailNotSentFailureType = "EmailNotSent";

/**
 * Whether an earlier attempt of this step may have sent the email. `notSent`: the attempt before this one threw
 * `emailNotSentFailureType`. `unknown`: it ended any other way, e.g. it timed out, or how it ended can't be read.
 */
export type EarlierAttempt =
  | { outcome: "none" | "notSent" }
  | { outcome: "unknown"; reason: string };

/**
 * Reads how the attempt before this one ended from the run. Temporal retries after a timeout too, so the step has to
 * tell a failed send from one that may have gone through.
 */
export const getEarlierAttempt = async (): Promise<EarlierAttempt> => {
  const { info } = Context.current();

  if (info.attempt === 1) {
    return { outcome: "none" };
  }

  try {
    const failure = await getPreviousAttemptFailure(info);

    return failure?.applicationFailureType === emailNotSentFailureType
      ? { outcome: "notSent" }
      : {
          outcome: "unknown",
          reason: failure?.message ?? "the run doesn't record how it ended",
        };
  } catch (error) {
    return {
      outcome: "unknown",
      reason: `how it ended couldn't be read (${(error as Error).message})`,
    };
  }
};
