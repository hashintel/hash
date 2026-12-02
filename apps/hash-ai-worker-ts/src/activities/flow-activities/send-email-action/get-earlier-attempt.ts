import { Context } from "@temporalio/activity";

import { getPreviousAttemptFailure } from "@local/hash-backend-utils/flows/signal-step-attempts";

/** The type of the failure an attempt throws when it's known not to have sent the email, so the next one can. */
export const emailNotSentFailureType = "EmailNotSent";

/**
 * Whether an earlier attempt of this step may have sent the email:
 * - `none`: this is the first attempt.
 * - `notSent`: the attempt before this one said it didn't send the email (`emailNotSentFailureType`). An attempt
 *   before that one said the same, or this attempt wouldn't have started.
 * - `unknown`: the attempt before this one ended without saying, e.g. it timed out or its worker stopped while SES
 *   was handling the email, or how it ended can't be read.
 */
export type EarlierAttempt =
  | { outcome: "none" | "notSent" }
  | { outcome: "unknown"; reason: string };

/**
 * Reads how the attempt before this one ended from the run, where Temporal records it when it starts another attempt.
 * Temporal starts one after any failure that isn't marked non-retryable, including a timeout, so the step itself has
 * to tell a failed send from one that may have gone through.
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
