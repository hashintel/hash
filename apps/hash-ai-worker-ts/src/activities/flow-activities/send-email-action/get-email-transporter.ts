import { createEmailTransporter } from "@local/hash-backend-utils/email";

import { logger } from "../../../shared/logger.js";

import type { EmailTransporter } from "@local/hash-backend-utils/email";

/** Who a flow's emails are from, unless the email names another sender: a HASH address for internal emails. */
const defaultSender = "ops@hash.ai";

/**
 * How long a send may take. Together they are well within the 5 minutes an attempt of the step has, so that a send
 * that hangs fails the attempt itself, with what is known about the email, rather than being timed out by Temporal.
 */
const sendTimeout = { connectionTimeoutMs: 10_000, responseTimeoutMs: 60_000 };

let emailTransporter: EmailTransporter | null | undefined;

/**
 * The worker's email transporter, created when the first email is sent, so that a worker without email settings
 * still starts and runs every other action.
 *
 * It makes one attempt per send, leaving it to the step to decide whether a failed send is tried again. The `dummy`
 * transporter, which sends nothing, is only used in development and tests: in a deployment, a step that reported an
 * email as sent would be wrong.
 *
 * @returns `null` if `HASH_EMAIL_TRANSPORTER` names no transporter the worker can use.
 * @throws if the transporter it names is missing a setting, e.g. `AWS_REGION` for `aws`.
 */
export const getEmailTransporter = (): EmailTransporter | null => {
  if (emailTransporter === undefined) {
    emailTransporter =
      process.env.HASH_EMAIL_TRANSPORTER === "dummy" &&
      process.env.NODE_ENV === "production"
        ? null
        : createEmailTransporter({
            logger,
            from: defaultSender,
            dummyFilePath:
              "var/ai-worker/dummy-email-transporter/email-dumps.yml",
            singleAttempt: sendTimeout,
          });
  }

  return emailTransporter;
};
