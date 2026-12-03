import { createEmailTransporter } from "@local/hash-backend-utils/email";

import { logger } from "../../../shared/logger.js";

import type { EmailTransporter } from "@local/hash-backend-utils/email";

/** A deployment that can't send from this address names its own in `HASH_FLOW_EMAIL_SENDER`. */
const defaultSender = "ops@hash.ai";

/** Well within the 5 minutes an attempt has, so a send that hangs fails the attempt itself, not Temporal's timeout. */
const sendTimeout = { connectionTimeoutMs: 10_000, responseTimeoutMs: 60_000 };

let emailTransporter: EmailTransporter | null | undefined;

/**
 * The worker's email transporter, created on first use so that a worker without email settings still starts. `dummy`
 * sends nothing, so a deployment ignores it rather than report emails as sent.
 *
 * @returns `null` if `HASH_EMAIL_TRANSPORTER` names no transporter the worker can use.
 */
export const getEmailTransporter = (): EmailTransporter | null => {
  if (emailTransporter === undefined) {
    emailTransporter =
      process.env.HASH_EMAIL_TRANSPORTER === "dummy" &&
      process.env.NODE_ENV === "production"
        ? null
        : createEmailTransporter({
            logger,
            from: process.env.HASH_FLOW_EMAIL_SENDER ?? defaultSender,
            dummyFilePath:
              "var/ai-worker/dummy-email-transporter/email-dumps.yml",
            singleAttempt: sendTimeout,
          });
  }

  return emailTransporter;
};
